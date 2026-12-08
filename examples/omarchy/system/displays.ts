/**
 * Display arrangement, mode/scale/transform presets, hotplug state, and saved
 * per-topology monitor profiles (~/.config/proscenium/displays.json).
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { configureOutputs, type OutputConfig, type OutputInfo, type OutputTransform } from "proscenium";
import { createProcessStore } from "./store.js";

export type DisplayLayoutMode = "extend" | "mirror" | "external-only" | "builtin-only";
export type ArrangementPreset = "right" | "left" | "above" | "below" | "mirror" | "external-only" | "builtin-only";

export const DISPLAY_MODE_LABELS: Record<DisplayLayoutMode, string> = {
  extend: "Extend",
  mirror: "Mirror",
  "external-only": "External only",
  "builtin-only": "Built-in only",
};

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Computes bounding box and uniform fit scale/dimensions for a set of layout rectangles. */
export function fitRectsInBox(
  rects: readonly LayoutRect[],
  maxW: number,
  maxH: number,
): { minX: number; minY: number; width: number; height: number; scaleF: number; layoutW: number; layoutH: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  const hasRects = Number.isFinite(minX);
  const width = hasRects ? Math.max(1, maxX - minX) : 1920;
  const height = hasRects ? Math.max(1, maxY - minY) : 1080;
  const scaleF = Math.min(maxW / width, maxH / height);
  return {
    minX: hasRects ? minX : 0,
    minY: hasRects ? minY : 0,
    width,
    height,
    scaleF,
    layoutW: Math.round(width * scaleF),
    layoutH: Math.round(height * scaleF),
  };
}

export interface SavedOutputEntry {
  x: number;
  y: number;
  width: number;
  height: number;
  refresh: number;
  scale: number;
  transform: OutputTransform;
  enabled: boolean;
}

export interface SavedTopologyProfile {
  mode: DisplayLayoutMode;
  primaryKey?: string;
  outputs: Record<string, SavedOutputEntry>;
  updatedAt: string;
}

interface DisplaysFile {
  version: 1;
  profiles: Record<string, SavedTopologyProfile>;
}

export interface HotplugPrompt {
  outputName: string;
  label: string;
  openedAt: number;
}

export interface RevertState {
  previous: OutputConfig[];
  previousMode: DisplayLayoutMode;
  previousPrimary: string | null;
  deadline: number;
}

export interface DisplayStoreState {
  mode: DisplayLayoutMode;
  primaryName: string | null;
  identifyUntil: number;
  hotplugPrompt: HotplugPrompt | null;
  revertState: RevertState | null;
}

const PROFILES_DIR = join(homedir(), ".config", "proscenium");
const PROFILES_PATH = join(PROFILES_DIR, "displays.json");

const displayStore = createProcessStore<DisplayStoreState>("omarchyDisplays", {
  mode: "extend",
  primaryName: null,
  identifyUntil: 0,
  hotplugPrompt: null,
  revertState: null,
});

export function useDisplayState(): DisplayStoreState {
  return displayStore.useStore();
}

export function getDisplayState(): DisplayStoreState {
  return displayStore.get();
}

export function isBuiltinOutput(output: OutputInfo): boolean {
  return /^(eDP|LVDS|DSI)/i.test(output.name);
}

export function displayLabel(output: OutputInfo): string {
  if (isBuiltinOutput(output)) return "Built-in Display";
  const makeModel = [output.make, output.model]
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.toLowerCase() !== "unknown")
    .join(" ");
  if (makeModel) return makeModel;
  const desc = output.description.trim();
  if (desc && desc !== output.name) return desc;
  return output.name;
}

export function displayHardwareKey(output: OutputInfo): string {
  const parts = [output.make, output.model, output.serial].map((p) => p.trim());
  if (parts.some((p) => p.length > 0)) return `${parts.join("|")}@${output.name}`;
  return output.name;
}

export function topologyKey(outputs: readonly OutputInfo[]): string {
  return outputs.map(displayHardwareKey).sort().join("::");
}

/** Picks an appropriate integer/fractional default scale from physical EDID dimensions. */
export function computeSmartScale(output: OutputInfo): number {
  if (output.physicalWidth <= 0 || output.physicalHeight <= 0) return output.scale || 1;
  const pref = output.modes.find((m) => m.preferred) ?? output.modes[0] ?? output.currentMode;
  const diagonalInches = Math.hypot(output.physicalWidth, output.physicalHeight) / 25.4;
  const diagonalPixels = Math.hypot(pref.width, pref.height);
  if (diagonalInches <= 0) return output.scale || 1;
  const ppi = diagonalPixels / diagonalInches;
  if (ppi >= 185) return 1.5;
  if (ppi >= 140) return 1.25;
  return 1;
}

export function logicalSizeFor(
  output: OutputInfo,
  opts?: { scale?: number; transform?: OutputTransform; mode?: { width: number; height: number } },
): { width: number; height: number } {
  const scale = opts?.scale ?? output.scale;
  const transform = opts?.transform ?? output.transform;
  const mode = opts?.mode ?? output.currentMode;
  const rotated = transform.includes("90") || transform.includes("270");
  const pw = rotated ? mode.height : mode.width;
  const ph = rotated ? mode.width : mode.height;
  return {
    width: Math.max(1, Math.round(pw / Math.max(0.5, scale))),
    height: Math.max(1, Math.round(ph / Math.max(0.5, scale))),
  };
}

export function resolvePrimaryOutput(outputs: readonly OutputInfo[], primaryName: string | null): OutputInfo | undefined {
  const enabled = outputs.filter((o) => o.enabled);
  if (primaryName) {
    const match = enabled.find((o) => o.name === primaryName);
    if (match) return match;
  }
  return enabled[0] ?? outputs[0];
}

export function inferMode(outputs: readonly OutputInfo[], stored: DisplayLayoutMode): DisplayLayoutMode {
  if (outputs.length <= 1) return "extend";
  const enabled = outputs.filter((o) => o.enabled);
  if (enabled.length === 1) {
    return isBuiltinOutput(enabled[0]!) ? "builtin-only" : "external-only";
  }
  return stored === "mirror" ? "mirror" : "extend";
}

function loadProfiles(): DisplaysFile {
  try {
    const raw = readFileSync(PROFILES_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<DisplaysFile>;
    if (parsed && parsed.version === 1 && parsed.profiles && typeof parsed.profiles === "object") {
      return { version: 1, profiles: parsed.profiles };
    }
  } catch {
    // Missing or invalid config starts empty.
  }
  return { version: 1, profiles: {} };
}

function saveProfiles(data: DisplaysFile): void {
  try {
    mkdirSync(PROFILES_DIR, { recursive: true });
    const tmp = `${PROFILES_PATH}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    renameSync(tmp, PROFILES_PATH);
  } catch {
    // Ignore read-only filesystem errors.
  }
}

export function findSavedProfile(outputs: readonly OutputInfo[]): SavedTopologyProfile | null {
  if (outputs.length === 0) return null;
  const file = loadProfiles();
  return file.profiles[topologyKey(outputs)] ?? null;
}

export function saveTopologyProfile(
  outputs: readonly OutputInfo[],
  mode: DisplayLayoutMode,
  primaryName: string | null,
  overrides?: readonly OutputConfig[],
): void {
  if (outputs.length === 0) return;
  const byName = new Map(overrides?.map((o) => [o.output, o]));
  const effectiveEnabled = outputs.filter((o) => byName.get(o.name)?.enabled ?? o.enabled);
  const primary =
    (primaryName ? effectiveEnabled.find((o) => o.name === primaryName) : undefined) ??
    effectiveEnabled[0] ??
    outputs[0];
  const profileOutputs: Record<string, SavedOutputEntry> = {};
  for (const out of outputs) {
    const ov = byName.get(out.name);
    profileOutputs[displayHardwareKey(out)] = {
      x: ov?.x ?? out.x,
      y: ov?.y ?? out.y,
      width: ov?.mode?.width ?? out.currentMode.width,
      height: ov?.mode?.height ?? out.currentMode.height,
      refresh: ov?.mode?.refresh ?? out.refresh,
      scale: ov?.scale ?? out.scale,
      transform: ov?.transform ?? out.transform,
      enabled: ov?.enabled ?? out.enabled,
    };
  }
  const file = loadProfiles();
  file.profiles[topologyKey(outputs)] = {
    mode,
    primaryKey: primary ? displayHardwareKey(primary) : undefined,
    outputs: profileOutputs,
    updatedAt: new Date().toISOString(),
  };
  saveProfiles(file);
}

export function profileToConfigs(outputs: readonly OutputInfo[], profile: SavedTopologyProfile): {
  configs: OutputConfig[];
  primaryName: string | null;
} {
  let primaryName: string | null = null;
  const configs: OutputConfig[] = [];
  for (const out of outputs) {
    const key = displayHardwareKey(out);
    if (profile.primaryKey && profile.primaryKey === key) primaryName = out.name;
    const saved = profile.outputs[key];
    if (!saved) continue;
    configs.push({
      output: out.name,
      enabled: saved.enabled,
      x: saved.x,
      y: saved.y,
      mode: { width: saved.width, height: saved.height, refresh: saved.refresh },
      scale: saved.scale,
      transform: saved.transform,
    });
  }
  return { configs, primaryName };
}

export function snapshotConfigs(outputs: readonly OutputInfo[]): OutputConfig[] {
  return outputs.map((out) => ({
    output: out.name,
    enabled: out.enabled,
    x: out.x,
    y: out.y,
    mode: { width: out.currentMode.width, height: out.currentMode.height, refresh: out.refresh },
    scale: out.scale,
    transform: out.transform,
  }));
}

export function computeArrangement(
  outputs: readonly OutputInfo[],
  primaryName: string | null,
  preset: ArrangementPreset,
  scales?: ReadonlyMap<string, number>,
): { configs: OutputConfig[]; mode: DisplayLayoutMode; primaryName: string | null } {
  const builtin = outputs.find(isBuiltinOutput) ?? outputs[0];
  const external = outputs.find((o) => o !== builtin) ?? outputs[1] ?? outputs[0];
  const anchor = resolvePrimaryOutput(outputs, primaryName) ?? builtin ?? outputs[0];
  const sizeOf = (out: OutputInfo) => {
    const scale = scales?.get(out.name);
    return logicalSizeFor(out, scale !== undefined ? { scale } : undefined);
  };

  if (!anchor || outputs.length < 2) {
    return {
      configs: anchor ? [{ output: anchor.name, enabled: true, x: 0, y: 0 }] : [],
      mode: "extend",
      primaryName: anchor?.name ?? null,
    };
  }

  const exclusive = (target: OutputInfo, mode: DisplayLayoutMode) => {
    const targetW = sizeOf(target).width;
    return {
      configs: outputs.map((out) => ({
        output: out.name,
        enabled: out.name === target.name,
        x: out.name === target.name ? 0 : targetW,
        y: 0,
      })),
      mode,
      primaryName: target.name,
    };
  };

  if (preset === "external-only" && external) return exclusive(external, "external-only");
  if (preset === "builtin-only" && builtin) return exclusive(builtin, "builtin-only");

  // Extend / Mirror keep outputs arranged cleanly without overlap in the compositor layout;
  // mirror synchronizes all secondary cameras in DeskCamera.
  const ordered = [anchor, ...outputs.filter((o) => o.name !== anchor.name)];
  const configs: OutputConfig[] = [];

  if (preset === "right" || preset === "mirror") {
    let curX = 0;
    for (const out of ordered) {
      configs.push({ output: out.name, enabled: true, x: curX, y: 0 });
      curX += sizeOf(out).width;
    }
  } else if (preset === "left") {
    const rest = ordered.slice(1);
    const totalRestW = rest.reduce((sum, out) => sum + sizeOf(out).width, 0);
    let curX = 0;
    for (const out of rest) {
      configs.push({ output: out.name, enabled: true, x: curX, y: 0 });
      curX += sizeOf(out).width;
    }
    configs.push({ output: anchor.name, enabled: true, x: totalRestW, y: 0 });
  } else if (preset === "above") {
    const rest = ordered.slice(1);
    const totalRestH = rest.reduce((sum, out) => sum + sizeOf(out).height, 0);
    const anchorW = sizeOf(anchor).width;
    let curY = 0;
    for (const out of rest) {
      const size = sizeOf(out);
      configs.push({
        output: out.name,
        enabled: true,
        x: Math.round((anchorW - size.width) / 2),
        y: curY,
      });
      curY += size.height;
    }
    configs.push({ output: anchor.name, enabled: true, x: 0, y: totalRestH });
  } else if (preset === "below") {
    const anchorSize = sizeOf(anchor);
    configs.push({ output: anchor.name, enabled: true, x: 0, y: 0 });
    let curY = anchorSize.height;
    for (const out of ordered.slice(1)) {
      const size = sizeOf(out);
      configs.push({
        output: out.name,
        enabled: true,
        x: Math.round((anchorSize.width - size.width) / 2),
        y: curY,
      });
      curY += size.height;
    }
  }

  return {
    configs,
    mode: preset === "mirror" ? "mirror" : "extend",
    primaryName: anchor.name,
  };
}

const timerRoot = globalThis as typeof globalThis & { __omarchyDisplayRevertTimer?: ReturnType<typeof setTimeout> | null };

function clearRevertTimer(): void {
  if (timerRoot.__omarchyDisplayRevertTimer) {
    clearTimeout(timerRoot.__omarchyDisplayRevertTimer);
    timerRoot.__omarchyDisplayRevertTimer = null;
  }
}

export function applyDisplayConfig(
  outputs: readonly OutputInfo[],
  configs: readonly OutputConfig[],
  opts: {
    mode?: DisplayLayoutMode;
    primaryName?: string | null;
    save?: boolean;
    withRevert?: boolean;
  } = {},
): boolean {
  const prevState = displayStore.get();
  const prevSnapshot = snapshotConfigs(outputs);
  const nextMode = opts.mode ?? prevState.mode;
  const nextPrimary = opts.primaryName !== undefined ? opts.primaryName : prevState.primaryName;

  const sent = configureOutputs(configs);
  if (!sent) return false;

  clearRevertTimer();
  const revertState: RevertState | null = opts.withRevert
    ? {
        previous: prevSnapshot,
        previousMode: prevState.mode,
        previousPrimary: prevState.primaryName,
        deadline: Date.now() + 12_000,
      }
    : null;

  displayStore.update({
    mode: nextMode,
    primaryName: nextPrimary,
    hotplugPrompt: null,
    revertState,
  });

  if (revertState) {
    timerRoot.__omarchyDisplayRevertTimer = setTimeout(() => {
      timerRoot.__omarchyDisplayRevertTimer = null;
      if (displayStore.get().revertState !== revertState) return;
      revertDisplayChanges();
    }, 12_000);
  }

  if (opts.save !== false && !opts.withRevert) {
    saveTopologyProfile(outputs, nextMode, nextPrimary, configs);
  }
  return true;
}

export function keepDisplayChanges(outputs: readonly OutputInfo[]): void {
  clearRevertTimer();
  const state = displayStore.get();
  displayStore.update({ revertState: null });
  saveTopologyProfile(outputs, state.mode, state.primaryName);
}

export function revertDisplayChanges(): void {
  clearRevertTimer();
  const state = displayStore.get();
  const rev = state.revertState;
  if (!rev) return;
  configureOutputs(rev.previous);
  displayStore.update({
    mode: rev.previousMode,
    primaryName: rev.previousPrimary,
    revertState: null,
  });
}

export function setPrimaryDisplay(outputs: readonly OutputInfo[], name: string): void {
  const target = outputs.find((o) => o.name === name);
  if (!target) return;
  const state = displayStore.get();
  if (!target.enabled) {
    const configs = snapshotConfigs(outputs).map((c) => (c.output === name ? { ...c, enabled: true } : c));
    applyDisplayConfig(outputs, configs, { mode: state.mode, primaryName: name, save: true });
    return;
  }
  displayStore.update({ primaryName: name });
  saveTopologyProfile(outputs, state.mode, name);
}

export function showDisplayIdentify(durationMs = 2500): void {
  displayStore.update({ identifyUntil: Date.now() + durationMs });
}

export function setHotplugPrompt(prompt: HotplugPrompt | null): void {
  displayStore.update({ hotplugPrompt: prompt });
}

export function syncInferredDisplayState(outputs: readonly OutputInfo[]): void {
  const cur = displayStore.get();
  const inferred = inferMode(outputs, cur.mode);
  const validPrimary =
    cur.primaryName && outputs.some((o) => o.name === cur.primaryName && o.enabled)
      ? cur.primaryName
      : (resolvePrimaryOutput(outputs, null)?.name ?? null);
  if (inferred !== cur.mode || validPrimary !== cur.primaryName) {
    displayStore.update({ mode: inferred, primaryName: validPrimary });
  }
}

const awakeState = globalThis as typeof globalThis & {
  __omarchyDisplayAwake?: boolean;
  __omarchyWakeListeners?: Set<() => void>;
};

export function isDisplayAwake(): boolean {
  return awakeState.__omarchyDisplayAwake ?? true;
}

export function setDisplayAwake(awake: boolean): void {
  const was = awakeState.__omarchyDisplayAwake ?? true;
  awakeState.__omarchyDisplayAwake = awake;
  if (!was && awake && awakeState.__omarchyWakeListeners) {
    for (const listener of awakeState.__omarchyWakeListeners) listener();
  }
}

export function onDisplayWake(listener: () => void): () => void {
  const listeners = (awakeState.__omarchyWakeListeners ??= new Set());
  listeners.add(listener);
  return () => listeners.delete(listener);
}
