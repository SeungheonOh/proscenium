// Pure HUD positioning, edge snapping, adaptive popover placement, and preference storage.

import type { TouchMode } from "./input.js";
import type { RemoteInputKind } from "./protocol.js";
import type { FitMode, QualityPreset } from "./viewport.js";

export type HudEdge = "left" | "right" | "top" | "bottom";
export type KeyboardMode = "direct" | "ime";

export interface HudAnchor {
  edge: HudEdge;
  ratio: number;
  hidden: boolean;
}

export interface RemotePrefs {
  quality?: QualityPreset;
  fit?: FitMode;
  touchMode?: TouchMode;
  swipeWheel?: boolean;
  kbdMode?: KeyboardMode;
  smartKbd?: boolean;
  hud?: HudAnchor;
}

export const DEFAULT_HUD_ANCHOR: HudAnchor = {
  edge: "bottom",
  ratio: 1,
  hidden: false,
};

const REMOTE_PREFS_STORAGE_KEY = "proscenium.remote.prefs.v1";

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function clampHudPosition(
  left: number,
  top: number,
  barW: number,
  barH: number,
  vpW: number,
  vpH: number,
  margin = 10,
): { left: number; top: number } {
  const maxX = Math.max(margin, vpW - barW - margin);
  const maxY = Math.max(margin, vpH - barH - margin);
  return {
    left: Math.round(clamp(left, margin, maxX)),
    top: Math.round(clamp(top, margin, maxY)),
  };
}

export function resolveHudRect(
  anchor: HudAnchor,
  barW: number,
  barH: number,
  vpW: number,
  vpH: number,
  margin = 10,
): { left: number; top: number } {
  const ratio = clamp(Number.isFinite(anchor.ratio) ? anchor.ratio : 1, 0, 1);
  const maxX = Math.max(margin, vpW - barW - margin);
  const maxY = Math.max(margin, vpH - barH - margin);
  switch (anchor.edge) {
    case "top":
      return { left: Math.round(margin + ratio * (maxX - margin)), top: margin };
    case "bottom":
      return { left: Math.round(margin + ratio * (maxX - margin)), top: Math.round(maxY) };
    case "left":
      return { left: margin, top: Math.round(margin + ratio * (maxY - margin)) };
    case "right":
      return { left: Math.round(maxX), top: Math.round(margin + ratio * (maxY - margin)) };
  }
}

export function snapHudToEdge(
  left: number,
  top: number,
  barW: number,
  barH: number,
  vpW: number,
  vpH: number,
  margin = 10,
): { left: number; top: number; edge: HudEdge; ratio: number } {
  const clamped = clampHudPosition(left, top, barW, barH, vpW, vpH, margin);
  const maxX = Math.max(margin, vpW - barW - margin);
  const maxY = Math.max(margin, vpH - barH - margin);

  const dLeft = Math.abs(clamped.left - margin);
  const dRight = Math.abs(maxX - clamped.left);
  const dTop = Math.abs(clamped.top - margin);
  const dBottom = Math.abs(maxY - clamped.top);

  const minDist = Math.min(dLeft, dRight, dTop, dBottom);
  let edge: HudEdge;
  if (minDist === dBottom) edge = "bottom";
  else if (minDist === dTop) edge = "top";
  else if (minDist === dRight) edge = "right";
  else edge = "left";

  const spanX = Math.max(1, maxX - margin);
  const spanY = Math.max(1, maxY - margin);
  const ratio =
    edge === "top" || edge === "bottom"
      ? clamp((clamped.left - margin) / spanX, 0, 1)
      : clamp((clamped.top - margin) / spanY, 0, 1);

  const resolved = resolveHudRect({ edge, ratio, hidden: false }, barW, barH, vpW, vpH, margin);
  return { ...resolved, edge, ratio };
}

export function computeMenuPlacement(
  barRect: { left: number; top: number; width: number; height: number },
  menuW: number,
  menuH: number,
  vpW: number,
  vpH: number,
  gap = 8,
  margin = 10,
): { left: number; top: number; placement: "above" | "below" | "left" | "right" } {
  const spaceAbove = barRect.top - margin;
  const spaceBelow = vpH - margin - (barRect.top + barRect.height);
  const spaceLeft = barRect.left - margin;
  const spaceRight = vpW - margin - (barRect.left + barRect.width);

  const barCenterX = barRect.left + barRect.width / 2;
  const barCenterY = barRect.top + barRect.height / 2;
  const preferAbove = barCenterY >= vpH / 2;

  let placement: "above" | "below" | "left" | "right";
  if (preferAbove && spaceAbove >= menuH + gap) {
    placement = "above";
  } else if (!preferAbove && spaceBelow >= menuH + gap) {
    placement = "below";
  } else if (spaceAbove >= menuH + gap) {
    placement = "above";
  } else if (spaceBelow >= menuH + gap) {
    placement = "below";
  } else if (spaceRight >= menuW + gap && spaceRight >= spaceLeft) {
    placement = "right";
  } else if (spaceLeft >= menuW + gap) {
    placement = "left";
  } else {
    placement = spaceAbove >= spaceBelow ? "above" : "below";
  }

  let rawLeft: number;
  let rawTop: number;
  if (placement === "above") {
    rawLeft = barCenterX >= vpW / 2 ? barRect.left + barRect.width - menuW : barRect.left;
    rawTop = barRect.top - gap - menuH;
  } else if (placement === "below") {
    rawLeft = barCenterX >= vpW / 2 ? barRect.left + barRect.width - menuW : barRect.left;
    rawTop = barRect.top + barRect.height + gap;
  } else if (placement === "right") {
    rawLeft = barRect.left + barRect.width + gap;
    rawTop = barRect.top + barRect.height / 2 - menuH / 2;
  } else {
    rawLeft = barRect.left - gap - menuW;
    rawTop = barRect.top + barRect.height / 2 - menuH / 2;
  }

  const maxX = Math.max(margin, vpW - menuW - margin);
  const maxY = Math.max(margin, vpH - menuH - margin);
  return {
    left: Math.round(clamp(rawLeft, margin, maxX)),
    top: Math.round(clamp(rawTop, margin, maxY)),
    placement,
  };
}

function getSafeStorage(storage?: Pick<Storage, "getItem" | "setItem"> | null): Pick<Storage, "getItem" | "setItem"> | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage access.
  }
  return null;
}

export function loadRemotePrefs(storage?: Pick<Storage, "getItem"> | null): RemotePrefs {
  try {
    const store = storage !== undefined ? storage : getSafeStorage();
    const raw = store?.getItem(REMOTE_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const prefs: RemotePrefs = {};
    if (parsed.quality === "auto" || parsed.quality === "crisp" || parsed.quality === "balanced" || parsed.quality === "cellular") {
      prefs.quality = parsed.quality;
    }
    if (parsed.fit === "match" || parsed.fit === "contain" || parsed.fit === "zoom") {
      prefs.fit = parsed.fit;
    }
    if (parsed.touchMode === "direct" || parsed.touchMode === "trackpad") {
      prefs.touchMode = parsed.touchMode;
    }
    if (typeof parsed.swipeWheel === "boolean") {
      prefs.swipeWheel = parsed.swipeWheel;
    }
    if (parsed.kbdMode === "direct" || parsed.kbdMode === "ime") {
      prefs.kbdMode = parsed.kbdMode;
    }
    if (typeof parsed.smartKbd === "boolean") {
      prefs.smartKbd = parsed.smartKbd;
    }
    if (parsed.hud && typeof parsed.hud === "object") {
      const h = parsed.hud as Record<string, unknown>;
      if (
        (h.edge === "left" || h.edge === "right" || h.edge === "top" || h.edge === "bottom") &&
        typeof h.ratio === "number" &&
        Number.isFinite(h.ratio)
      ) {
        prefs.hud = {
          edge: h.edge,
          ratio: clamp(h.ratio, 0, 1),
          hidden: Boolean(h.hidden),
        };
      }
    }
    return prefs;
  } catch {
    return {};
  }
}

export function saveRemotePrefs(prefs: RemotePrefs, storage?: Pick<Storage, "setItem"> | null): void {
  try {
    const store = storage !== undefined ? storage : getSafeStorage();
    store?.setItem(REMOTE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

export interface SoftKeyboardLayout {
  keyboardHeight: number;
  softKeyboardOpen: boolean;
  dismissedByUser: boolean;
  stripBottom: number;
}

export function computeSoftKeyboardLayout(opts: {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
  wasSoftKeyboardOpen: boolean;
  keyboardRequested: boolean;
  isResize: boolean;
}): SoftKeyboardLayout {
  const keyboardHeight = Math.max(0, opts.innerHeight - opts.vvHeight);
  const softKeyboardOpen = keyboardHeight > 120;
  // Only treat a real visualViewport resize (shrinking keyboardHeight back below 80px)
  // as a user-initiated dismissal; visualViewport scroll changes vvOffsetTop without closing the keyboard.
  const dismissedByUser =
    opts.isResize && opts.wasSoftKeyboardOpen && keyboardHeight < 80 && opts.keyboardRequested;
  const stripBottom = Math.max(0, opts.innerHeight - (opts.vvHeight + opts.vvOffsetTop));
  return { keyboardHeight, softKeyboardOpen, dismissedByUser, stripBottom };
}

/**
 * Compute upward CSS pan offset (px) to keep the focused/tapped point visible above a mobile
 * soft keyboard + accessory strip without resizing the compositor output.
 */
export function computeKeyboardPanOffset(opts: {
  viewportHeight: number;
  visibleHeight: number;
  canvasHeight: number;
  focusNormY: number;
  margin?: number;
}): number {
  const { viewportHeight, visibleHeight, canvasHeight } = opts;
  const margin = opts.margin ?? 64;
  if (viewportHeight <= 0 || visibleHeight <= 0 || canvasHeight <= 0) return 0;
  const canvasTop = Math.max(0, (viewportHeight - canvasHeight) / 2);
  const canvasBottom = canvasTop + canvasHeight;
  if (canvasBottom <= visibleHeight) return 0;
  const maxPan = Math.max(0, canvasBottom - visibleHeight);
  if (canvasHeight <= visibleHeight) {
    return Math.round(maxPan);
  }
  const focusY = canvasTop + clamp(opts.focusNormY, 0, 1) * canvasHeight;
  const targetBottom = Math.max(24, visibleHeight - margin);
  if (focusY <= targetBottom) return 0;
  return Math.round(clamp(focusY - targetBottom, 0, maxPan));
}

/**
 * Convert the portion of the unpanned stream canvas obscured by the mobile soft keyboard + strip
 * into logical output pixels for the React director.
 */
export function computeLogicalKeyboardHeight(opts: {
  viewportHeight: number;
  visibleHeight: number;
  canvasHeight: number;
  logicalHeight: number;
}): number {
  const { viewportHeight, visibleHeight, canvasHeight, logicalHeight } = opts;
  if (viewportHeight <= 0 || visibleHeight <= 0 || canvasHeight <= 0 || logicalHeight <= 0) {
    return 0;
  }
  const canvasTop = Math.max(0, (viewportHeight - canvasHeight) / 2);
  const canvasBottom = canvasTop + canvasHeight;
  const overlapCss = Math.max(0, canvasBottom - visibleHeight);
  if (overlapCss <= 0) return 0;
  return Math.min(logicalHeight, Math.round((overlapCss * logicalHeight) / canvasHeight));
}

function isTextCursorName(cursor: string): boolean {
  const c = cursor.trim().toLowerCase();
  return c === "text" || c === "vertical-text" || c === "xterm" || c === "ibeam";
}

export function shouldAutoOpenKeyboardOnTap(opts: {
  enabled: boolean;
  keyboardAlreadyOpen: boolean;
  inputKind: RemoteInputKind;
  cursor: string;
  tapCount: 1 | 2;
}): boolean {
  if (!opts.enabled || opts.keyboardAlreadyOpen) return false;
  if (opts.inputKind === "text") {
    return true;
  }
  if (opts.inputKind === "terminal") {
    // In terminals, single-tap focuses/positions cleanly; quick double-tap raises the keyboard.
    return opts.tapCount >= 2;
  }
  return isTextCursorName(opts.cursor);
}
