/**
 * Refined Hyprland & Omarchy Desktop Suite for Proscenium
 *
 * Built directly on `proscenium/ui` primitives, compositor-side `spring()` physics,
 * native `<PointerBinding>` move/resize, Canvas/Niri column + vertical-split layout
 * with live glowing drop-target highlights, and zero-idle-cost optical GPU shaders:
 *
 *   Alt+1   Caelestia Shell   — Concave picture-frame bezel + vertical MD3 rail
 *   Alt+2   Illogical Impulse — end-4 concave-fillet top bar + bottom pill dock
 *   Alt+3   HyprGlass         — Crystal Optical Liquid Glass pills, dock & flyouts
 *   Alt+4   Omarchy           — 28px Waybar + 6 global themes + Walker palette
 *
 * Window Management & Niri Choreography:
 *   - Move & Stack:    Super+Left-Drag OR Alt+Left-Drag (live glowing drop-target highlight!
 *                      In Niri: drop near column edges -> new column; drop inside column -> vertical split!)
 *   - Resize Live:     Plain-mouse drag on ANY split divider, Niri column edge (`ew-resize`),
 *                      or Niri vertical split divider (`ns-resize`) with 0ms `instant` tracking,
 *                      OR Super+Right-Drag / Alt+Right-Drag anywhere on a window!
 *   - Niri Vertical:   Workspaces 1..5 stack VERTICALLY in Niri (`Super+Up/Down` navigates tiles
 *                      then workspaces; `Super+Comma/Period` consumes/expels vertical splits;
 *                      `Super+Left/Right` scrolls columns; `Super+R` cycles column width presets!)
 */

import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Box,
  Group,
  Image,
  PointerBinding,
  Rect,
  Screen,
  Shortcut,
  Text,
  WheelBinding,
  Window,
  close,
  copyData,
  dwindle,
  encodePng,
  focus,
  instant,
  masterStack,
  moveCamera,
  scale,
  screenshot,
  tween,
  useCompositorInstance,
  useFocusedWindow,
  useOutputs,
  usePersistentState,
  useWindows,
  type Rectangle,
  type StageDragEvent,
  type StagePointerEvent,
  type StageResizeEvent,
  type WindowInfo,
} from "proscenium";
import {
  Button,
  Label,
  Menu,
  Pressable,
  Row,
  Surface,
  ThemeProvider,
  useToast,
  type MenuItem,
} from "proscenium/ui";
import { warmth } from "./lib/effects.js";
import { buildSpawnEffectUse, getSpawnEffect, type SpawnEffectId } from "./spawn_effects.js";
import { ShellChrome, changeVolume, getShellInsets } from "./omarchy/Bars.js";
import { CanvasWorldView, type CanvasWorldHandle } from "./omarchy/CanvasWorldView.js";
import {
  applyNiriDrop,
  computeNiriDropTarget,
  computeNiriHintBox,
  fitNiriScroll,
  moveNiriColumn,
  placeNiriStrip,
  reconcileNiriColumns,
  removeWindowFromNiri,
  resizeNiriVerticalSplit,
  toggleConsumeOrExpel,
  type NiriColumn,
  type NiriPlacedStrip,
} from "./omarchy/niriLayout.js";
import {
  LauncherPalette,
  LiveWorkspaceOverview,
  RiceSwitcherModal,
  ShellToast,
  SwayOsd,
  type SwayOsdState,
} from "./omarchy/Overlays.js";
import {
  AudioPopover,
  CalendarPopover,
  QuickSettingsPopover,
  SystemMonitorPopover,
  type PopoverId,
} from "./omarchy/Popovers.js";
import { spawnHtop, spawnScratchpad, spawnTerminal } from "./omarchy/system.js";
import {
  OMARCHY_THEMES,
  RICES,
  WALLPAPER_PALETTES,
  getUiTheme,
  resolvePalette,
  type LayoutMode,
  type RiceId,
} from "./omarchy/themes.js";

import closeIcon from "./agents/icons/close.svg";
import gridIcon from "./agents/icons/grid.svg";
import paletteIcon from "./agents/icons/palette.svg";
import plusIcon from "./agents/icons/plus.svg";
import searchIcon from "./agents/icons/search.svg";
import shellIcon from "./agents/icons/shell.svg";
import slidersIcon from "./agents/icons/sliders.svg";
import splitIcon from "./agents/icons/split.svg";

const NIRI_PRESETS = [0.4, 0.56, 0.72, 0.92] as const;

function computeHyprBoxes(
  ids: readonly number[],
  area: Rectangle,
  layout: "dwindle" | "master",
  gap: number,
  splitRatio: number,
): Map<number, Rectangle> {
  const out = new Map<number, Rectangle>();
  if (ids.length === 0) return out;
  if (ids.length === 1) {
    out.set(ids[0]!, { x: area.x, y: area.y, width: area.width, height: area.height });
    return out;
  }

  if (layout === "master") {
    for (const p of masterStack(ids, area, { ratio: splitRatio, gap })) {
      out.set(p.key, { x: p.x, y: p.y, width: p.width, height: p.height });
    }
    return out;
  }

  const leftW = Math.round((area.width - gap) * splitRatio);
  const rightW = Math.max(160, area.width - gap - leftW);
  out.set(ids[0]!, { x: area.x, y: area.y, width: leftW, height: area.height });
  const rightArea: Rectangle = { x: area.x + leftW + gap, y: area.y, width: rightW, height: area.height };
  for (const p of dwindle(ids.slice(1), rightArea, { gap })) {
    out.set(p.key, { x: p.x, y: p.y, width: p.width, height: p.height });
  }
  return out;
}

function boxAtPoint(boxes: Map<number, Rectangle>, px: number, py: number, skipId: number): number | null {
  for (const [id, b] of boxes) {
    if (id === skipId) continue;
    if (px >= b.x && px <= b.x + b.width && py >= b.y && py <= b.y + b.height) return id;
  }
  return null;
}

const borderTurn = tween(1.0, "ease-out");
const warmthFade = tween(0.38, "ease-in-out");

interface ContextMenuState {
  x: number;
  y: number;
  windowId: number | null;
}

export default function HyprlandSuite() {
  const outputs = useOutputs();
  const output = outputs[0];
  const windows = useWindows();
  const focusedId = useFocusedWindow();
  const compositorInstance = useCompositorInstance();
  const [toast, say] = useToast();

  // Persistent desktop state (boots straight into Infinite Canvas 60fps Showpiece Gallery!)
  const [riceId, setRiceId] = usePersistentState<RiceId>("hypr-v7-rice", "caelestia");
  const [wallpaperId, setWallpaperId] = usePersistentState<string>("hypr-v7-wall", "winter");
  const [omarchyThemeId, setOmarchyThemeId] = usePersistentState<string>("hypr-v7-omarchy-theme", "tokyo-night");
  const [workspace, setWorkspace] = usePersistentState<number>("hypr-v7-ws", 1);
  const [layout, setLayout] = usePersistentState<LayoutMode>("hypr-v7-layout", "canvas");
  const [spawnEffect, setSpawnEffect] = usePersistentState<SpawnEffectId>("hypr-v7-spawn-fx", "focus");
  const [bootInstance, setBootInstance] = usePersistentState<string>("hypr-v7-boot", "");

  const rice = RICES[riceId] ?? RICES.caelestia;
  const pal = resolvePalette(rice, wallpaperId, omarchyThemeId);
  const uiTheme = getUiTheme(rice, pal);

  const [gap, setGap] = useState(rice.gap);
  const [radius, setRadius] = useState(rice.windowRadius);
  const [splitRatio, setSplitRatio] = useState(0.56);
  const [nightLight, setNightLight] = useState(false);
  const [dimInactive, setDimInactive] = useState(true);

  // Coordinated overlays & anchored bar popovers
  const [activePopover, setActivePopover] = useState<PopoverId>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // SwayOSD floating feedback
  const [osd, setOsd] = useState<SwayOsdState | null>(null);
  const osdTimerRef = useRef<NodeJS.Timeout | undefined>(undefined);

  // Real WM window state
  const [winWorkspaces, setWinWorkspaces] = useState<Record<number, number>>({});
  const [winOrder, setWinOrder] = useState<number[]>([]);
  const [floating, setFloating] = useState<Record<number, Rectangle>>({});
  const [fullscreenId, setFullscreenId] = useState<number | null>(null);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);

  // Authentic Niri per-workspace column/vertical-stack state & scroll
  const [niriColsByWs, setNiriColsByWs] = useState<Record<number, NiriColumn[]>>({});
  const [niriScrollByWs, setNiriScrollByWs] = useState<Record<number, number>>({});

  // Imperative handle to CanvasWorldView (Fit All, Tidy, Fly To Window, Toggle Latency)
  const canvasWorldRef = useRef<CanvasWorldHandle | null>(null);

  // Live drag-target highlight & zero-lag divider/edge resize states
  const [liftedId, setLiftedId] = useState<number | null>(null);
  const [dropHintBox, setDropHintBox] = useState<Rectangle | null>(null);
  const [dropHintLabel, setDropHintLabel] = useState<string>("");
  const [resizingSplit, setResizingSplit] = useState(false);
  const [hoveredSplit, setHoveredSplit] = useState(false);
  const [hoveredNiriEdge, setHoveredNiriEdge] = useState<string | null>(null);
  const [resizingNiriKey, setResizingNiriKey] = useState<string | null>(null);
  const niriDragOriginRef = useRef<{ x: number; y: number; combinedH: number }>({ x: 0, y: 0, combinedH: 0 });

  // Optical GPU window open & close effect tracking (0% idle GPU!)
  const seenWinIdsRef = useRef<Set<number>>(new Set());
  const [openingFx, setOpeningFx] = useState<Record<number, SpawnEffectId>>({});
  const [closingFx, setClosingFx] = useState<Record<number, SpawnEffectId>>({});
  const pendingSpawnWsRef = useRef<number | null>(null);

  const isScratchpad = (w: WindowInfo) => w.appId === "omarchy.scratchpad";
  const scratchpadWin = windows.find(isScratchpad) ?? null;

  const closeAllChrome = useCallback(() => {
    setActivePopover(null);
    setSwitcherOpen(false);
    setLauncherOpen(false);
    setOverviewOpen(false);
    setContextMenu(null);
  }, []);

  const flashOsd = useCallback((next: SwayOsdState, ms = 1250) => {
    setOsd(next);
    clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => setOsd(null), ms);
  }, []);

  const togglePopover = useCallback((id: Exclude<PopoverId, null>) => {
    setSwitcherOpen(false);
    setLauncherOpen(false);
    setOverviewOpen(false);
    setContextMenu(null);
    setActivePopover((prev) => (prev === id ? null : id));
  }, []);

  // Reconcile newly opened / closed windows + trigger optical open unveil
  useEffect(() => {
    const liveIds = new Set(windows.map((w) => w.id));
    const newlyOpened: number[] = [];
    for (const w of windows) {
      if (!seenWinIdsRef.current.has(w.id)) {
        seenWinIdsRef.current.add(w.id);
        newlyOpened.push(w.id);
      }
    }
    for (const id of Array.from(seenWinIdsRef.current)) {
      if (!liveIds.has(id)) seenWinIdsRef.current.delete(id);
    }

    if (newlyOpened.length > 0) {
      const targetWs = pendingSpawnWsRef.current ?? workspace;
      pendingSpawnWsRef.current = null;
      const fx = spawnEffect;
      setOpeningFx((prev) => {
        const next = { ...prev };
        for (const id of newlyOpened) next[id] = fx;
        return next;
      });
      const durMs = Math.round((getSpawnEffect(fx).duration + 0.25) * 1000);
      setTimeout(() => {
        setOpeningFx((prev) => {
          const next = { ...prev };
          for (const id of newlyOpened) delete next[id];
          return next;
        });
      }, durMs);

      setWinWorkspaces((prev) => {
        const next = { ...prev };
        for (const w of windows) {
          if (isScratchpad(w)) continue;
          if (!(w.id in next)) next[w.id] = targetWs;
        }
        return next;
      });
    }

    setWinWorkspaces((prev) => {
      let changed = false;
      const next: Record<number, number> = {};
      for (const [k, v] of Object.entries(prev)) {
        const id = Number(k);
        if (liveIds.has(id)) next[id] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });

    setWinOrder((prev) => {
      const kept = prev.filter((id) => liveIds.has(id));
      const keptSet = new Set(kept);
      const added = windows.filter((w) => !isScratchpad(w) && !keptSet.has(w.id)).map((w) => w.id);
      if (added.length === 0 && kept.length === prev.length) return prev;
      return [...kept, ...added];
    });

    setFloating((prev) => {
      let changed = false;
      const next: Record<number, Rectangle> = {};
      for (const [k, v] of Object.entries(prev)) {
        const id = Number(k);
        if (liveIds.has(id)) next[id] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });

    setClosingFx((prev) => {
      let changed = false;
      const next: Record<number, SpawnEffectId> = {};
      for (const [k, v] of Object.entries(prev)) {
        const id = Number(k);
        if (liveIds.has(id)) next[id] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });

    if (fullscreenId !== null && !liveIds.has(fullscreenId)) setFullscreenId(null);
  }, [windows, workspace, fullscreenId, spawnEffect]);

  // Boot cleanly into a 2-pane tiled Workspace 1 (themed shell + live htop!)
  useEffect(() => {
    if (!compositorInstance || bootInstance === compositorInstance) return;
    setBootInstance(compositorInstance);
    if (windows.length === 0) {
      spawnTerminal(pal.foot, rice.name, pal.label);
      setTimeout(() => spawnHtop(pal.foot), 240);
    }
  }, [compositorInstance, bootInstance, windows.length, pal.foot, pal.label, rice.name, setBootInstance]);

  const gracefulClose = useCallback(
    (id: number) => {
      if (id in closingFx) return;
      const fx = spawnEffect;
      setClosingFx((prev) => ({ ...prev, [id]: fx }));
      const durMs = Math.round(getSpawnEffect(fx).duration * 880);
      setTimeout(() => close(id), durMs);
    },
    [closingFx, spawnEffect],
  );

  // Derived output geometry
  const width = output?.width ?? 1440;
  const height = output?.height ?? 900;
  const bounds: Rectangle = { x: 0, y: 0, width, height };
  const insets = getShellInsets(rice.id);

  const windowsByWs = useMemo(() => {
    const byId = new Map(windows.map((w) => [w.id, w]));
    const groups: Record<number, WindowInfo[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    for (const id of winOrder) {
      const w = byId.get(id);
      if (!w || isScratchpad(w)) continue;
      const ws = winWorkspaces[id] ?? 1;
      groups[ws]?.push(w);
    }
    return groups;
  }, [windows, winOrder, winWorkspaces]);

  const workspaceCounts = useMemo(
    () => [1, 2, 3, 4, 5].map((ws) => windowsByWs[ws]?.length ?? 0),
    [windowsByWs],
  );

  const activeWsWins = windowsByWs[workspace] ?? [];
  const activeTiledWins = useMemo(
    () => activeWsWins.filter((w) => !(w.id in floating)),
    [activeWsWins, floating],
  );

  // Reconciled Niri column trees per workspace
  const resolvedNiriColsByWs = useMemo(() => {
    const out: Record<number, NiriColumn[]> = {};
    for (const ws of [1, 2, 3, 4, 5]) {
      const tiledIds = (windowsByWs[ws] ?? []).filter((w) => !(w.id in floating)).map((w) => w.id);
      out[ws] = reconcileNiriColumns(niriColsByWs[ws], tiledIds);
    }
    return out;
  }, [windowsByWs, floating, niriColsByWs]);

  const showNiriBar = layout === "niri" && activeTiledWins.length >= 1 && fullscreenId === null;

  const workArea: Rectangle = useMemo(() => {
    const outerPad = rice.id === "caelestia" ? 12 : rice.id === "omarchy" ? 6 : 12;
    const niriBarReserve = showNiriBar ? 34 : 0;
    return {
      x: insets.left + outerPad,
      y: insets.top + outerPad,
      width: Math.max(320, width - insets.left - insets.right - outerPad * 2),
      height: Math.max(220, height - insets.top - insets.bottom - outerPad * 2 - niriBarReserve),
    };
  }, [rice.id, insets, width, height, showNiriBar]);

  const niriPlacedByWs = useMemo(() => {
    const out: Record<number, NiriPlacedStrip> = {};
    for (const ws of [1, 2, 3, 4, 5]) {
      out[ws] = placeNiriStrip(resolvedNiriColsByWs[ws]!, workArea, gap, niriScrollByWs[ws] ?? 0);
    }
    return out;
  }, [resolvedNiriColsByWs, workArea, gap, niriScrollByWs]);

  const boxesByWs = useMemo(() => {
    const out: Record<number, Map<number, Rectangle>> = {};
    for (const ws of [1, 2, 3, 4, 5]) {
      const wsWins = windowsByWs[ws] ?? [];
      const tiledIds = wsWins.filter((w) => !(w.id in floating)).map((w) => w.id);
      const map =
        layout === "niri"
          ? new Map(niriPlacedByWs[ws]!.boxes)
          : computeHyprBoxes(tiledIds, workArea, layout === "master" ? "master" : "dwindle", gap, splitRatio);
      for (const w of wsWins) {
        if (w.id in floating) map.set(w.id, floating[w.id]!);
      }
      out[ws] = map;
    }
    return out;
  }, [windowsByWs, floating, workArea, layout, gap, splitRatio, niriPlacedByWs]);

  const activeNiriPlaced = niriPlacedByWs[workspace]!;

  // Smoothly auto-scroll Niri strip so whichever column is focused slides cleanly into view
  const scrollNiriToWindow = useCallback(
    (ws: number, winId: number) => {
      const placed = niriPlacedByWs[ws];
      if (!placed) return;
      const nextScroll = fitNiriScroll(placed, winId, workArea);
      if (nextScroll !== placed.clampedScroll) {
        setNiriScrollByWs((prev) => ({ ...prev, [ws]: nextScroll }));
      }
    },
    [niriPlacedByWs, workArea],
  );

  useEffect(() => {
    if (layout !== "niri" || !focusedId) return;
    if ((winWorkspaces[focusedId] ?? 1) !== workspace) return;
    if (focusedId in floating) return;
    scrollNiriToWindow(workspace, focusedId);
  }, [layout, focusedId, workspace, winWorkspaces, floating, scrollNiriToWindow]);

  const scrollNiriBy = useCallback(
    (ws: number, deltaPx: number) => {
      const placed = niriPlacedByWs[ws];
      if (!placed || placed.maxScroll <= 0) return;
      setNiriScrollByWs((prev) => ({
        ...prev,
        [ws]: Math.max(0, Math.min(placed.maxScroll, Math.round((prev[ws] ?? 0) + deltaPx))),
      }));
    },
    [niriPlacedByWs],
  );

  // Switch Shell Architecture (preserve Infinite Canvas mode if active!)
  const selectRice = useCallback(
    (id: RiceId) => {
      const spec = RICES[id];
      setRiceId(id);
      setGap(spec.gap);
      setRadius(spec.windowRadius);
      if (layout !== "canvas") setLayout(spec.defaultLayout);
      setSpawnEffect(spec.defaultSpawnEffect);
      if (spec.adaptivePalette) setWallpaperId(spec.defaultWallpaper);
      say({ label: spec.name, detail: spec.tag });
    },
    [layout, setRiceId, setLayout, setSpawnEffect, setWallpaperId, say],
  );

  const selectWallpaper = useCallback(
    (id: string) => {
      setWallpaperId(id);
      const wp = WALLPAPER_PALETTES.find((w) => w.id === id);
      if (wp) say({ label: `Palette: ${wp.label}`, detail: wp.subtitle });
    },
    [setWallpaperId, say],
  );

  const selectOmarchyTheme = useCallback(
    (id: string) => {
      setOmarchyThemeId(id);
      const t = OMARCHY_THEMES.find((x) => x.id === id);
      if (t) say({ label: `Omarchy · ${t.label}`, detail: t.subtitle });
    },
    [setOmarchyThemeId, say],
  );

  const prevTiledLayoutRef = useRef<LayoutMode>("dwindle");

  const changeLayout = useCallback(
    (mode: LayoutMode) => {
      if (layout !== "canvas") prevTiledLayoutRef.current = layout;
      if (layout === "canvas" && mode !== "canvas" && output) {
        moveCamera({ x: width / 2, y: height / 2, zoom: 1 }, { output: output.name, transition: instant });
      }
      if (mode === "canvas" && layout !== "canvas") {
        setFullscreenId(null);
      }
      setLayout(mode);
      flashOsd({ kind: "layout", label: "TILING", valueText: mode.toUpperCase(), layoutMode: mode }, 1400);
    },
    [layout, output, width, height, setLayout, flashOsd],
  );

  const toggleCanvasMode = useCallback(() => {
    changeLayout(layout === "canvas" ? prevTiledLayoutRef.current : "canvas");
  }, [layout, changeLayout]);

  const cycleLayout = useCallback(() => {
    const order: LayoutMode[] = ["dwindle", "master", "niri", "canvas"];
    const next = order[(order.indexOf(layout) + 1) % order.length]!;
    changeLayout(next);
  }, [layout, changeLayout]);

  const changeGapWithOsd = useCallback(
    (nextGap: number) => {
      setGap(nextGap);
      flashOsd({ kind: "metric", label: "GAPS", valueText: `${nextGap}px`, progress: nextGap / 24 }, 900);
    },
    [flashOsd],
  );

  const changeRadiusWithOsd = useCallback(
    (nextRadius: number) => {
      setRadius(nextRadius);
      flashOsd({ kind: "metric", label: "RADIUS", valueText: `${nextRadius}px`, progress: nextRadius / 22 }, 900);
    },
    [flashOsd],
  );

  const handleVolumeScroll = useCallback(
    (delta: number) => {
      changeVolume(delta);
      flashOsd({ kind: "volume", label: "VOL", valueText: "" }, 1200);
    },
    [flashOsd],
  );

  const switchWorkspace = useCallback(
    (ws: number) => {
      const clamped = Math.max(1, Math.min(5, ws));
      setWorkspace(clamped);
      setFullscreenId(null);
      const targetWins = windowsByWs[clamped] ?? [];
      if (targetWins.length > 0) focus(targetWins[0]!.id);
    },
    [setWorkspace, windowsByWs],
  );

  const stepWorkspace = useCallback(
    (delta: number) => {
      switchWorkspace(((workspace - 1 + delta + 5) % 5) + 1);
    },
    [workspace, switchWorkspace],
  );

  const moveWindowToWorkspace = useCallback(
    (winId: number, ws: number) => {
      setWinWorkspaces((prev) => ({ ...prev, [winId]: ws }));
      setWorkspace(ws);
      focus(winId);
      say({ label: `Moved to Workspace ${ws}` });
    },
    [setWorkspace, say],
  );

  // Niri horizontal focus (prev/next column), Canvas 2D spatial focus, or Dwindle/Master prev/next window
  const focusHorizontal = useCallback(
    (delta: 1 | -1) => {
      if (layout === "niri") {
        const cols = activeNiriPlaced.columns;
        if (cols.length === 0) return;
        const curCol = focusedId ? cols.findIndex((c) => c.tiles.some((t) => t.window === focusedId)) : -1;
        const nextCol = curCol < 0 ? 0 : (curCol + delta + cols.length) % cols.length;
        const target = cols[nextCol]!.tiles[0]!.window;
        focus(target);
        scrollNiriToWindow(workspace, target);
        return;
      }
      if (activeWsWins.length === 0) return;
      const idx = focusedId ? activeWsWins.findIndex((w) => w.id === focusedId) : -1;
      const nextIdx = idx < 0 ? 0 : (idx + delta + activeWsWins.length) % activeWsWins.length;
      focus(activeWsWins[nextIdx]!.id);
    },
    [layout, activeNiriPlaced, focusedId, scrollNiriToWindow, workspace, activeWsWins],
  );

  // Niri vertical focus (tile up/down then workspace), Canvas 2D up/down, or workspace step
  const focusVertical = useCallback(
    (delta: 1 | -1) => {
      if (layout === "niri" && focusedId) {
        const cols = activeNiriPlaced.columns;
        const col = cols.find((c) => c.tiles.some((t) => t.window === focusedId));
        if (col && col.tiles.length > 1) {
          const rIdx = col.tiles.findIndex((t) => t.window === focusedId);
          const nextRow = rIdx + delta;
          if (nextRow >= 0 && nextRow < col.tiles.length) {
            focus(col.tiles[nextRow]!.window);
            return;
          }
        }
      }
      stepWorkspace(delta);
    },
    [layout, focusedId, activeNiriPlaced, stepWorkspace],
  );

  // Swap/move focused window horizontally
  const swapHorizontal = useCallback(
    (delta: 1 | -1) => {
      if (!focusedId) return;
      if (layout === "niri") {
        setNiriColsByWs((prev) => ({
          ...prev,
          [workspace]: moveNiriColumn(resolvedNiriColsByWs[workspace]!, focusedId, delta),
        }));
        return;
      }
      if (activeTiledWins.length < 2) return;
      const idx = activeTiledWins.findIndex((w) => w.id === focusedId);
      if (idx < 0) return;
      const targetIdx = (idx + delta + activeTiledWins.length) % activeTiledWins.length;
      const targetId = activeTiledWins[targetIdx]!.id;
      setWinOrder((prev) => {
        const next = [...prev];
        const a = next.indexOf(focusedId);
        const b = next.indexOf(targetId);
        if (a >= 0 && b >= 0) [next[a], next[b]] = [next[b]!, next[a]!];
        return next;
      });
    },
    [focusedId, layout, workspace, resolvedNiriColsByWs, activeTiledWins],
  );

  // Consume adjacent window into a vertical split, OR expel focused stacked tile into its own column!
  const handleConsumeOrExpel = useCallback(() => {
    if (!focusedId) return;
    if (layout !== "niri") {
      setLayout("niri");
    }
    const cols = resolvedNiriColsByWs[workspace]!;
    const res = toggleConsumeOrExpel(cols, focusedId);
    if (res.action === "noop") {
      say({ label: "Need 2+ tiled windows to stack" });
      return;
    }
    setNiriColsByWs((prev) => ({ ...prev, [workspace]: res.columns }));
    say({
      label: res.action === "consumed" ? "Vertical Split Created" : "Expelled to New Column",
      detail: res.action === "consumed" ? "Drag middle divider to resize height" : "Niri horizontal strip",
    });
  }, [focusedId, layout, setLayout, resolvedNiriColsByWs, workspace, say]);

  // Update a specific Niri column's width
  const setNiriColumnWidth = useCallback(
    (ws: number, colIndex: number, nextW: number) => {
      setNiriColsByWs((prev) => {
        const base = reconcileNiriColumns(
          prev[ws],
          (windowsByWs[ws] ?? []).filter((w) => !(w.id in floating)).map((w) => w.id),
        );
        const next = base.map((c, idx) => (idx === colIndex ? { ...c, width: nextW } : c));
        return { ...prev, [ws]: next };
      });
    },
    [windowsByWs, floating],
  );

  // Keyboard resize: adjusts Niri column width, floating width, or tiled split ratio
  const resizeFocusedBy = useCallback(
    (deltaFrac: number) => {
      if (!focusedId) return;
      if (focusedId in floating) {
        setFloating((prev) => {
          const cur = prev[focusedId];
          if (!cur) return prev;
          const dw = Math.round(workArea.width * deltaFrac);
          const dh = Math.round(workArea.height * deltaFrac * 0.8);
          const nw = Math.max(320, Math.min(workArea.width, cur.width + dw));
          const nh = Math.max(220, Math.min(workArea.height, cur.height + dh));
          flashOsd({ kind: "metric", label: "FLOAT", valueText: `${nw}px`, progress: nw / workArea.width }, 900);
          return { ...prev, [focusedId]: { ...cur, width: nw, height: nh } };
        });
        return;
      }

      if (layout === "niri") {
        const placedTile = activeNiriPlaced.tiles.find((t) => t.window === focusedId);
        if (!placedTile) return;
        const curW = placedTile.box.width;
        const nextW = Math.max(280, Math.min(workArea.width, Math.round(curW + workArea.width * deltaFrac)));
        setNiriColumnWidth(workspace, placedTile.colIndex, nextW);
        const pct = Math.round((nextW / workArea.width) * 100);
        flashOsd({ kind: "metric", label: "WIDTH", valueText: `${pct}%`, progress: nextW / workArea.width }, 900);
        return;
      }

      setSplitRatio((prev) => {
        const next = Math.max(0.22, Math.min(0.78, Number((prev + deltaFrac).toFixed(2))));
        flashOsd({ kind: "metric", label: "SPLIT", valueText: `${Math.round(next * 100)}%`, progress: (next - 0.22) / 0.56 }, 900);
        return next;
      });
    },
    [focusedId, floating, layout, workArea.width, workArea.height, activeNiriPlaced, setNiriColumnWidth, workspace, flashOsd],
  );

  const cycleColumnPreset = useCallback(() => {
    if (!focusedId) return;
    if (layout === "niri" && !(focusedId in floating)) {
      const placedTile = activeNiriPlaced.tiles.find((t) => t.window === focusedId);
      if (!placedTile) return;
      const curFrac = placedTile.box.width / Math.max(workArea.width, 1);
      const nextFrac = NIRI_PRESETS.find((p) => p > curFrac + 0.04) ?? NIRI_PRESETS[0]!;
      const nextW = Math.round(workArea.width * nextFrac);
      setNiriColumnWidth(workspace, placedTile.colIndex, nextW);
      flashOsd({ kind: "metric", label: "WIDTH", valueText: `${Math.round(nextFrac * 100)}%`, progress: nextFrac }, 900);
      return;
    }
    setSplitRatio(0.5);
    flashOsd({ kind: "metric", label: "SPLIT", valueText: "50%", progress: 0.5 }, 900);
  }, [focusedId, layout, floating, activeNiriPlaced, workArea.width, setNiriColumnWidth, workspace, flashOsd]);

  const toggleScratchpad = useCallback(() => {
    if (!scratchpadWin) {
      spawnScratchpad(pal.foot);
      setScratchpadOpen(true);
      return;
    }
    setScratchpadOpen((open) => {
      const next = !open;
      if (next) focus(scratchpadWin.id);
      return next;
    });
  }, [scratchpadWin, pal.foot]);

  const takeScreenshot = useCallback(async () => {
    try {
      const shot = await screenshot();
      const png = await encodePng(shot);
      const dir = join(homedir(), "Pictures", "Screenshots");
      await mkdir(dir, { recursive: true });
      const file = join(dir, `hypr-${Date.now()}.png`);
      await writeFile(file, png);
      copyData("image/png", png);
      say({ label: "Screenshot Saved", detail: "PNG copied to clipboard" });
    } catch {
      say({ label: "Screenshot Failed" });
    }
  }, [say]);

  const focusedWin = windows.find((w) => w.id === focusedId) ?? null;
  const focusedTitle = focusedWin
    ? focusedWin.title || focusedWin.appId || `Window ${focusedWin.id}`
    : `${rice.name} · Workspace ${workspace}`;

  const focusedNiriTile = useMemo(
    () => (focusedId ? activeNiriPlaced.tiles.find((t) => t.window === focusedId) ?? null : null),
    [focusedId, activeNiriPlaced],
  );

  // Show interactive split divider handle when 2+ tiled windows share a primary vertical split
  const splitDividerX = useMemo(() => {
    if (fullscreenId !== null || layout === "niri" || activeTiledWins.length < 2) return null;
    const primaryBox = boxesByWs[workspace]?.get(activeTiledWins[0]!.id);
    if (!primaryBox) return null;
    return Math.round(primaryBox.x + primaryBox.width + gap / 2);
  }, [fullscreenId, layout, activeTiledWins, boxesByWs, workspace, gap]);

  const toggleFloat = useCallback(
    (winId?: number | null) => {
      const id = winId ?? focusedId;
      if (!id) return;
      setFloating((prev) => {
        if (id in prev) {
          const next = { ...prev };
          delete next[id];
          say({ label: "Window Tiled" });
          return next;
        }
        const w = Math.min(760, Math.round(workArea.width * 0.6));
        const h = Math.min(500, Math.round(workArea.height * 0.66));
        say({ label: "Window Floating", detail: "Alt+Drag to move · Alt+Right-Drag to resize" });
        return {
          ...prev,
          [id]: {
            x: Math.round(workArea.x + (workArea.width - w) / 2),
            y: Math.round(workArea.y + (workArea.height - h) / 2),
            width: w,
            height: h,
          },
        };
      });
    },
    [focusedId, workArea, say],
  );

  const toggleFullscreen = useCallback(
    (winId?: number | null) => {
      const id = winId ?? focusedId;
      if (!id) return;
      setFullscreenId((cur) => (cur === id ? null : id));
    },
    [focusedId],
  );

  const focusWindow = useCallback(
    (id: number, ws: number) => {
      if (layout === "canvas") {
        canvasWorldRef.current?.flyToWindow(id);
        return;
      }
      switchWorkspace(ws);
      focus(id);
    },
    [layout, switchWorkspace],
  );

  const spawnOnWorkspace = useCallback(
    (ws: number) => {
      pendingSpawnWsRef.current = ws;
      setWorkspace(ws);
      spawnTerminal(pal.foot, rice.name, pal.label);
    },
    [pal.foot, pal.label, rice.name, setWorkspace],
  );

  // Build native `proscenium/ui` Context Menu items
  const contextMenuItems = useMemo<(MenuItem | "separator")[]>(() => {
    const winId = contextMenu?.windowId ?? null;
    const isFloat = winId !== null && winId in floating;
    const isFull = winId !== null && fullscreenId === winId;

    if (winId !== null) {
      const inStack = (focusedNiriTile?.rowCount ?? 1) > 1;
      return [
        {
          label: isFloat ? "Tile Window" : "Float Window",
          keys: "Super+V",
          checked: isFloat,
          onSelect: () => toggleFloat(winId),
        },
        {
          label: isFull ? "Exit Fullscreen" : "Fullscreen",
          keys: "Super+F",
          checked: isFull,
          onSelect: () => toggleFullscreen(winId),
        },
        {
          label: inStack ? "Expel from Vertical Stack" : "Stack Vertically (Niri Split)",
          keys: "Super+,",
          onSelect: handleConsumeOrExpel,
        },
        {
          label: layout === "niri" ? "Cycle Column Width" : "Reset Split 50/50",
          keys: "Super+R",
          onSelect: cycleColumnPreset,
        },
        "separator",
        ...[1, 2, 3, 4, 5].map((ws): MenuItem => ({
          label: `Move to Workspace ${ws}`,
          checked: (winWorkspaces[winId] ?? 1) === ws,
          onSelect: () => moveWindowToWorkspace(winId, ws),
        })),
        "separator",
        {
          label: "Close Window",
          keys: "Super+Q",
          icon: closeIcon,
          danger: true,
          confirm: "Confirm Close",
          onSelect: () => gracefulClose(winId),
        },
      ];
    }

    return [
      {
        label: "New Terminal",
        icon: shellIcon,
        keys: "Super+Return",
        onSelect: () => spawnTerminal(pal.foot, rice.name, pal.label),
      },
      {
        label: "System Monitor (htop)",
        icon: splitIcon,
        onSelect: () => spawnHtop(pal.foot),
      },
      {
        label: "Apps & Math Launcher",
        icon: searchIcon,
        keys: "Super+Space",
        onSelect: () => {
          closeAllChrome();
          setLauncherOpen(true);
        },
      },
      "separator",
      {
        label: "Workspaces Overview",
        icon: gridIcon,
        keys: "Super+O",
        onSelect: () => {
          closeAllChrome();
          setOverviewOpen(true);
        },
      },
      {
        label: "Shell & Theme Studio",
        icon: paletteIcon,
        keys: "Alt+M",
        onSelect: () => {
          closeAllChrome();
          setSwitcherOpen(true);
        },
      },
      {
        label: "Control Center",
        icon: slidersIcon,
        keys: "Super+N",
        onSelect: () => togglePopover("control"),
      },
      "separator",
      {
        label: `Cycle Layout (${layout.toUpperCase()})`,
        keys: "Super+L",
        onSelect: cycleLayout,
      },
      {
        label: "Save Screenshot",
        keys: "Print",
        onSelect: () => void takeScreenshot(),
      },
    ];
  }, [
    contextMenu,
    floating,
    fullscreenId,
    focusedNiriTile,
    winWorkspaces,
    pal.foot,
    pal.label,
    rice.name,
    layout,
    toggleFloat,
    toggleFullscreen,
    handleConsumeOrExpel,
    cycleColumnPreset,
    moveWindowToWorkspace,
    gracefulClose,
    closeAllChrome,
    togglePopover,
    cycleLayout,
    takeScreenshot,
  ]);

  if (!output) return null;

  const isNiri = layout === "niri";
  const isCanvas = layout === "canvas";
  const strideX = width + 48;
  const strideY = height + 48;
  const sharp = rice.windowRadius === 0;
  const anyResizing = resizingSplit || resizingNiriKey !== null;

  return (
    <ThemeProvider theme={uiTheme}>
      {/* Tiled-Mode Native Compositor Bindings (CanvasWorldView owns pointer/wheel/gestures in Canvas mode!) */}
      {!isCanvas && (
        <>
          <PointerBinding button="left" modifiers="super" action="move" />
          <PointerBinding button="right" modifiers="super" action="resize" />
          <PointerBinding button="left" modifiers="alt" action="move" />
          <PointerBinding button="right" modifiers="alt" action="resize" />
          <WheelBinding
            modifiers="super"
            onWheel={({ delta, discrete }) => {
              const dir = discrete || Math.sign(delta);
              if (dir) stepWorkspace(dir > 0 ? 1 : -1);
            }}
          />
          <WheelBinding
            modifiers={["super", "shift"]}
            onWheel={({ delta, discrete }) => {
              const dir = discrete || Math.sign(delta);
              if (!dir) return;
              if (isNiri) scrollNiriBy(workspace, dir * 180);
              else stepWorkspace(dir > 0 ? 1 : -1);
            }}
          />
          <WheelBinding
            modifiers="alt"
            onWheel={({ delta, discrete }) => {
              const dir = discrete || Math.sign(delta);
              if (dir && isNiri) scrollNiriBy(workspace, dir * 180);
            }}
          />
        </>
      )}

      {/* Global Shell & Mode Shortcuts */}
      <Shortcut keys="Alt+m" onPress={() => { closeAllChrome(); setSwitcherOpen((v) => !v); }} />
      <Shortcut keys="Super+Alt+space" onPress={() => { closeAllChrome(); setSwitcherOpen((v) => !v); }} />
      <Shortcut keys="Alt+1" onPress={() => selectRice("caelestia")} />
      <Shortcut keys="Alt+2" onPress={() => selectRice("illogical")} />
      <Shortcut keys="Alt+3" onPress={() => selectRice("hyprglass")} />
      <Shortcut keys="Alt+4" onPress={() => selectRice("omarchy")} />

      <Shortcut keys="Super+o" onPress={() => { closeAllChrome(); setOverviewOpen((v) => !v); }} />
      <Shortcut keys="Super+d" onPress={() => { closeAllChrome(); setLauncherOpen((v) => !v); }} />
      <Shortcut keys="Super+space" onPress={() => { closeAllChrome(); setLauncherOpen((v) => !v); }} />
      <Shortcut keys="Super+n" onPress={() => togglePopover("control")} />
      <Shortcut keys="Super+Return" onPress={() => spawnTerminal(pal.foot, rice.name, pal.label)} />
      <Shortcut keys="Super+q" onPress={() => focusedId && gracefulClose(focusedId)} />
      <Shortcut keys="Super+l" onPress={cycleLayout} />
      <Shortcut keys="Super+i" onPress={toggleCanvasMode} />
      <Shortcut keys="Alt+i" onPress={toggleCanvasMode} />
      <Shortcut keys="Print" onPress={() => void takeScreenshot()} />

      {/* Tiled-Mode Window & Workspace Shortcuts (CanvasWorldView owns Super+S/M/E/F/T/Arrows/Zoom in Canvas mode!) */}
      {!isCanvas && (
        <>
          <Shortcut keys="Super+m" onPress={() => { closeAllChrome(); setSwitcherOpen((v) => !v); }} />
          <Shortcut keys="Super+v" onPress={() => toggleFloat()} />
          <Shortcut keys="Super+f" onPress={() => toggleFullscreen()} />
          <Shortcut keys="Super+s" onPress={toggleScratchpad} />
          <Shortcut keys="Super+r" onPress={cycleColumnPreset} />
          <Shortcut keys="Alt+r" onPress={cycleColumnPreset} />
          <Shortcut keys="Super+comma" onPress={handleConsumeOrExpel} />
          <Shortcut keys="Super+period" onPress={handleConsumeOrExpel} />
          <Shortcut keys="Super+minus" onPress={() => resizeFocusedBy(-0.07)} />
          <Shortcut keys="Super+equal" onPress={() => resizeFocusedBy(0.07)} />
          <Shortcut keys="Super+Left" onPress={() => focusHorizontal(-1)} />
          <Shortcut keys="Super+Right" onPress={() => focusHorizontal(1)} />
          <Shortcut keys="Super+Up" onPress={() => focusVertical(-1)} />
          <Shortcut keys="Super+Down" onPress={() => focusVertical(1)} />
          <Shortcut keys="Super+Shift+Left" onPress={() => swapHorizontal(-1)} />
          <Shortcut keys="Super+Shift+Right" onPress={() => swapHorizontal(1)} />
          <Shortcut keys="Super+Shift+Up" onPress={() => focusedId && moveWindowToWorkspace(focusedId, Math.max(1, workspace - 1))} />
          <Shortcut keys="Super+Shift+Down" onPress={() => focusedId && moveWindowToWorkspace(focusedId, Math.min(5, workspace + 1))} />
          {[1, 2, 3, 4, 5].map((ws) => (
            <Group key={`ws-keys-${ws}`}>
              <Shortcut keys={`Super+${ws}`} onPress={() => switchWorkspace(ws)} />
              <Shortcut keys={`Super+Shift+${ws}`} onPress={() => focusedId && moveWindowToWorkspace(focusedId, ws)} />
            </Group>
          ))}
          <Shortcut keys="Super+bracketleft" onPress={() => stepWorkspace(-1)} />
          <Shortcut keys="Super+bracketright" onPress={() => stepWorkspace(1)} />
          <Shortcut keys="Super+Page_Up" onPress={() => stepWorkspace(-1)} />
          <Shortcut keys="Super+Page_Down" onPress={() => stepWorkspace(1)} />
          <Shortcut keys="Super+Ctrl+Left" onPress={() => stepWorkspace(-1)} />
          <Shortcut keys="Super+Ctrl+Right" onPress={() => stepWorkspace(1)} />
        </>
      )}

      {/* Screen-wide Night Light filter (gated at 0 -> 0 GPU cost when off) */}
      <Group
        shaders={[
          {
            id: "night-light",
            shader: warmth,
            area: "output",
            uniforms: { amount: nightLight ? 0.42 : 0 },
            transition: warmthFade,
          },
        ]}
      >
        {/* LAYER 0 & 1: Full Proscenium Canvas World (Rooms, Grouping/Stacks, Selection, Enter/Leave World, Latency Ridgeline) */}
        {isCanvas && (
          <CanvasWorldView
            worldRef={canvasWorldRef}
            output={output}
            insets={insets}
            rice={rice}
            pal={pal}
            radius={radius}
            dimInactive={dimInactive}
            spawnEffect={spawnEffect}
            closingFx={closingFx}
            overviewOpen={overviewOpen}
            onSay={say}
            onFlashOsd={flashOsd}
            onSpawnTerminal={() => spawnTerminal(pal.foot, rice.name, pal.label)}
            onContextMenu={(mx, my) => {
              setActivePopover(null);
              setContextMenu({ x: mx, y: my, windowId: null });
            }}
            onDismissMenu={() => setContextMenu(null)}
          />
        )}

        {/* LAYER 2: Screen-Pinned Desktop (Tiled Workspaces when !isCanvas + All Shell Chrome) */}
        <Screen output={output.name}>
          {/* 1. Zero-Idle-Cost Wallpaper (4K Photography or Omarchy Dot Grid) — Tiled modes only */}
          {!isCanvas && (pal.src ? (
            <Rect
              x={0}
              y={0}
              width={width}
              height={height}
              clip
              onPointerDown={(e: StagePointerEvent) => {
                if (e.button === 273) {
                  setActivePopover(null);
                  setContextMenu({ x: Math.round(e.screenX), y: Math.round(e.screenY), windowId: null });
                } else {
                  setContextMenu(null);
                }
              }}
              onWheel={({ delta }) => {
                if (isNiri) scrollNiriBy(workspace, delta * 2.4);
              }}
            >
              <Image src={pal.src} width={width} height={height} fit="cover" />
              <Rect x={0} y={0} width={width} height={height} fill={pal.scrim} interactive={false} />
            </Rect>
          ) : (
            <Group>
              <Background
                fill={pal.surface}
                grid={{ kind: "dots", color: `${pal.outline}2a`, spacing: 24, size: 1 }}
              />
              <Rect
                x={0}
                y={0}
                width={width}
                height={height}
                fill="#00000000"
                onPointerDown={(e: StagePointerEvent) => {
                  if (e.button === 273) {
                    setActivePopover(null);
                    setContextMenu({ x: Math.round(e.screenX), y: Math.round(e.screenY), windowId: null });
                  } else {
                    setContextMenu(null);
                  }
                }}
                onWheel={({ delta }) => {
                  if (isNiri) scrollNiriBy(workspace, delta * 2.4);
                }}
              />
            </Group>
          ))}

          {/* 2. Per-Workspace Clipped Stack (VERTICAL in Niri mode, HORIZONTAL in Dwindle/Master!) */}
          {!isCanvas && (
          <Group
            x={isNiri ? 0 : -(workspace - 1) * strideX}
            y={isNiri ? -(workspace - 1) * strideY : 0}
            transition={rice.motion.workspace}
          >
            {[1, 2, 3, 4, 5].map((ws) => {
              const wsWins = windowsByWs[ws] ?? [];
              const boxes = boxesByWs[ws]!;
              const tiledWins = wsWins.filter((w) => !(w.id in floating));
              const floatWins = wsWins.filter((w) => w.id in floating);
              const ordered = [
                ...tiledWins.sort(
                  (a, b) =>
                    Number(a.id === liftedId) - Number(b.id === liftedId) ||
                    Number(a.id === focusedId) - Number(b.id === focusedId),
                ),
                ...floatWins.sort(
                  (a, b) =>
                    Number(a.id === liftedId) - Number(b.id === liftedId) ||
                    Number(a.id === focusedId) - Number(b.id === focusedId),
                ),
              ];

              return (
                <Group
                  key={`ws-${ws}`}
                  x={isNiri ? 0 : (ws - 1) * strideX}
                  y={isNiri ? (ws - 1) * strideY : 0}
                  width={width}
                  height={height}
                  clip
                >
                  {ordered.length === 0 ? (
                    <Surface
                      variant="glass"
                      x={Math.round(workArea.x + workArea.width / 2 - 246)}
                      y={Math.round(workArea.y + workArea.height / 2 - 64)}
                      width={492}
                      height={128}
                      paddingX={24}
                      radius={sharp ? 0 : 18}
                      flexDirection="column"
                      alignItems="center"
                      justifyContent="center"
                      gap={14}
                    >
                      <Row alignItems="center" gap={8}>
                        <Rect width={7} height={7} radius={sharp ? 0 : 3.5} fill={pal.primary} />
                        <Label variant="strong">{`${rice.name} · Workspace ${ws}`}</Label>
                        <Label variant="caption" tone="muted">{isNiri ? `${pal.label} · Vertical WS` : pal.label}</Label>
                      </Row>
                      <Row gap={8} alignItems="center">
                        <Button
                          label="Terminal"
                          icon={plusIcon}
                          size="small"
                          variant="filled"
                          onPress={() => spawnTerminal(pal.foot, rice.name, pal.label)}
                        />
                        <Button
                          label="htop"
                          icon={splitIcon}
                          size="small"
                          variant="secondary"
                          onPress={() => spawnHtop(pal.foot)}
                        />
                        <Button
                          label="Apps & Math"
                          icon={searchIcon}
                          size="small"
                          variant="secondary"
                          onPress={() => { closeAllChrome(); setLauncherOpen(true); }}
                        />
                        <Button
                          label="Switch Shell"
                          icon={paletteIcon}
                          size="small"
                          variant="tinted"
                          onPress={() => { closeAllChrome(); setSwitcherOpen(true); }}
                        />
                      </Row>
                    </Surface>
                  ) : (
                    ordered.map((win) => {
                      const isFloat = win.id in floating;
                      const box = boxes.get(win.id) ?? workArea;
                      const isFocused = win.id === focusedId;
                      const isFull = fullscreenId === win.id;
                      const isClosing = win.id in closingFx;
                      const isOpening = win.id in openingFx;
                      const activeFxId: SpawnEffectId = closingFx[win.id] ?? openingFx[win.id] ?? spawnEffect;
                      const spawnFx = buildSpawnEffectUse(activeFxId, isClosing ? 1 : 0, 96, isOpening && !isClosing);

                      const targetX = isFull ? insets.left : box.x;
                      const targetY = isFull ? insets.top : box.y;
                      const targetW = isFull ? width - insets.left - insets.right : box.width;
                      const targetH = isFull ? height - insets.top - insets.bottom : box.height;

                      // Live drop-target highlight during Super+Left-Drag / Alt+Left-Drag!
                      const handleDrag = ({ x, y }: StageDragEvent) => {
                        if (isFloat) return;
                        const cx = x + box.width / 2;
                        const cy = y + box.height / 2;

                        if (isNiri) {
                          const remaining = removeWindowFromNiri(resolvedNiriColsByWs[ws]!, win.id);
                          const placedRem = placeNiriStrip(remaining, workArea, gap, niriScrollByWs[ws] ?? 0);
                          const target = computeNiriDropTarget(placedRem, cx, cy, workArea, gap);
                          const hint = computeNiriHintBox(placedRem, target, workArea, gap);
                          setDropHintBox(hint);
                          setDropHintLabel(target.kind === "tile" ? "VERTICAL SPLIT" : "NEW COLUMN");
                          return;
                        }

                        const target = boxAtPoint(boxes, cx, cy, win.id);
                        if (target !== null) {
                          setDropHintBox(boxes.get(target) ?? null);
                          setDropHintLabel("SWAP TILE");
                        } else {
                          setDropHintBox(null);
                          setDropHintLabel("");
                        }
                      };

                      // Drop handler: commits Niri column/vertical-split insert OR Hyprland swap OR float move
                      const handleDragEnd = ({ x, y }: StageDragEvent) => {
                        setLiftedId(null);
                        setDropHintBox(null);
                        setDropHintLabel("");
                        if (isFloat) {
                          setFloating((prev) => ({
                            ...prev,
                            [win.id]: { ...box, x: Math.round(x), y: Math.round(y) },
                          }));
                          return;
                        }
                        const cx = x + box.width / 2;
                        const cy = y + box.height / 2;

                        if (isNiri) {
                          const curCols = resolvedNiriColsByWs[ws]!;
                          const origCol = curCols.find((c) => c.tiles.some((t) => t.window === win.id));
                          const preservedW = origCol && origCol.tiles.length === 1 ? origCol.width : null;
                          const remaining = removeWindowFromNiri(curCols, win.id);
                          const placedRem = placeNiriStrip(remaining, workArea, gap, niriScrollByWs[ws] ?? 0);
                          const target = computeNiriDropTarget(placedRem, cx, cy, workArea, gap);
                          const updated = applyNiriDrop(remaining, win.id, target, preservedW);
                          setNiriColsByWs((prev) => ({ ...prev, [ws]: updated }));
                          if (target.kind === "tile") {
                            say({ label: "Stacked into Vertical Split", detail: "Drag middle divider to adjust height" });
                          }
                          return;
                        }

                        const target = boxAtPoint(boxes, cx, cy, win.id);
                        if (target !== null) {
                          setWinOrder((prev) => {
                            const next = [...prev];
                            const a = next.indexOf(win.id);
                            const b = next.indexOf(target);
                            if (a >= 0 && b >= 0) [next[a], next[b]] = [next[b]!, next[a]!];
                            return next;
                          });
                        }
                      };

                      // Native Super+Right-Drag / Alt+Right-Drag LIVE resize handler
                      const applyWindowResize = ({ x, y, width: rw, height: rh }: StageResizeEvent, final: boolean) => {
                        const nw = Math.max(280, Math.round(rw));
                        const nh = Math.max(180, Math.round(rh));
                        if (isFloat) {
                          setFloating((prev) => ({
                            ...prev,
                            [win.id]: { x: Math.round(x), y: Math.round(y), width: nw, height: nh },
                          }));
                          if (final) {
                            flashOsd({ kind: "metric", label: "FLOAT", valueText: `${nw}px`, progress: nw / workArea.width }, 900);
                          }
                          return;
                        }
                        if (isNiri) {
                          const placedTile = niriPlacedByWs[ws]?.tiles.find((t) => t.window === win.id);
                          if (!placedTile) return;
                          const clampedW = Math.min(workArea.width, nw);
                          setNiriColumnWidth(ws, placedTile.colIndex, clampedW);
                          const pct = Math.round((clampedW / workArea.width) * 100);
                          flashOsd({ kind: "metric", label: "WIDTH", valueText: `${pct}%`, progress: clampedW / workArea.width }, 900);
                          return;
                        }
                        const isPrimary = tiledWins[0]?.id === win.id;
                        const nextRatio = isPrimary
                          ? nw / Math.max(workArea.width - gap, 1)
                          : 1 - nw / Math.max(workArea.width - gap, 1);
                        const clamped = Math.max(0.22, Math.min(0.78, nextRatio));
                        setSplitRatio(clamped);
                        flashOsd(
                          { kind: "metric", label: "SPLIT", valueText: `${Math.round(clamped * 100)}%`, progress: (clamped - 0.22) / 0.56 },
                          900,
                        );
                      };

                      return (
                        <Window
                          key={`win-${win.id}`}
                          window={win.id}
                          x={targetX}
                          y={targetY}
                          width={targetW}
                          height={targetH}
                          radius={isFull ? 0 : radius}
                          tiled={!isFloat}
                          movable={!isFull}
                          resizable={!isFull}
                          dim={dimInactive && !isFocused && !isFull && ordered.length > 1 ? 0.14 : 0}
                          border={{
                            width: isFull ? 0 : rice.borderWidth,
                            color: isFocused ? pal.activeBorder : pal.inactiveBorder,
                          }}
                          shadow={
                            isFull
                              ? undefined
                              : isFloat
                                ? { color: "#00000088", blur: sharp ? 16 : 36, y: sharp ? 6 : 14 }
                                : isFocused
                                  ? { color: "#00000064", blur: sharp ? 10 : 28, y: sharp ? 4 : 11 }
                                  : { color: "#00000034", blur: sharp ? 6 : 14, y: sharp ? 2 : 5 }
                          }
                          shaders={[spawnFx.use]}
                          initial={spawnFx.hidden}
                          transition={
                            anyResizing
                              ? instant
                              : { default: rice.motion.window, borderAngle: borderTurn }
                          }
                          onDragStart={() => {
                            setLiftedId(win.id);
                            focus(win.id);
                          }}
                          onDrag={handleDrag}
                          onDragEnd={handleDragEnd}
                          onResizeStart={() => setResizingSplit(true)}
                          onResize={(ev) => applyWindowResize(ev, false)}
                          onResizeEnd={(ev) => {
                            setResizingSplit(false);
                            applyWindowResize(ev, true);
                          }}
                          onFullscreenRequest={({ value }) => setFullscreenId(value ? win.id : null)}
                          onActivateRequest={() => focusWindow(win.id, ws)}
                        />
                      );
                    })
                  )}
                </Group>
              );
            })}
          </Group>
          )}

          {/* 2B. Canvas/Niri Live Glowing Drop-Target Highlight (shows New Column / Vertical Split / Swap Tile!) */}
          {!isCanvas && dropHintBox && (
            <Box
              x={dropHintBox.x}
              y={dropHintBox.y}
              width={dropHintBox.width}
              height={dropHintBox.height}
              radius={sharp ? 0 : Math.max(8, radius)}
              fill={`${pal.primary}2c`}
              border={{ width: 2.5, color: pal.primary }}
              alignItems="center"
              justifyContent="center"
              interactive={false}
              initial={{ opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={rice.motion.snappy}
            >
              {dropHintLabel && (
                <Row
                  height={24}
                  paddingX={10}
                  radius={sharp ? 0 : 12}
                  fill={`${pal.bezel}e8`}
                  border={{ width: 1, color: pal.primary }}
                  alignItems="center"
                  justifyContent="center"
                >
                  <Text font="monospace" size={9.5} weight="bold" lineHeight={1.1} maxLines={1} color={pal.primary}>
                    {dropHintLabel}
                  </Text>
                </Row>
              )}
            </Box>
          )}

          {/* 3. Live Zero-Lag Draggable Split Divider (Dwindle & Master-Stack) */}
          {!isCanvas && splitDividerX !== null && !overviewOpen && (
            <Group>
              <Rect
                x={splitDividerX - (hoveredSplit || resizingSplit ? 2 : 1)}
                y={Math.round(workArea.y + workArea.height / 2 - (hoveredSplit || resizingSplit ? 38 : 20))}
                width={hoveredSplit || resizingSplit ? 4 : 2}
                height={hoveredSplit || resizingSplit ? 76 : 40}
                radius={sharp ? 0 : 2}
                fill={hoveredSplit || resizingSplit ? pal.primary : `${pal.outline}88`}
                opacity={hoveredSplit || resizingSplit ? 1 : 0.65}
                interactive={false}
                transition={resizingSplit ? instant : { default: rice.motion.snappy, x: instant }}
              />
              <Rect
                x={splitDividerX - 8}
                y={workArea.y + 8}
                width={16}
                height={Math.max(48, workArea.height - 16)}
                fill="#ffffff01"
                cursor="ew-resize"
                draggable
                onPointerEnter={() => setHoveredSplit(true)}
                onPointerLeave={() => {
                  if (!resizingSplit) setHoveredSplit(false);
                }}
                onDragStart={() => setResizingSplit(true)}
                onDrag={({ x }: StageDragEvent) => {
                  const rel = (x + 8 - workArea.x) / Math.max(workArea.width - gap, 1);
                  const clamped = Math.max(0.22, Math.min(0.78, rel));
                  setSplitRatio(clamped);
                  flashOsd(
                    { kind: "metric", label: "SPLIT", valueText: `${Math.round(clamped * 100)}%`, progress: (clamped - 0.22) / 0.56 },
                    900,
                  );
                }}
                onDragEnd={({ x }: StageDragEvent) => {
                  const rel = (x + 8 - workArea.x) / Math.max(workArea.width - gap, 1);
                  const clamped = Math.max(0.22, Math.min(0.78, rel));
                  setSplitRatio(clamped);
                  setResizingSplit(false);
                  setHoveredSplit(false);
                }}
              />
            </Group>
          )}

          {/* 3B. Live Zero-Lag Draggable Niri Column-Width (ew-resize) & Vertical-Split (ns-resize) Handles! */}
          {isNiri && fullscreenId === null && !overviewOpen && (
            <Group>
              {/* Horizontal Column-Width Handles */}
              {activeNiriPlaced.columns.map((col, colIdx) => {
                const colX = activeNiriPlaced.colXs[colIdx]!;
                const colW = activeNiriPlaced.colWidths[colIdx]!;
                const edgeX = Math.round(colX + colW + Math.min(gap, 12) / 2);
                if (edgeX < workArea.x + 40 || edgeX > workArea.x + workArea.width + 12) return null;
                const key = `col-${colIdx}`;
                const active = hoveredNiriEdge === key || resizingNiriKey === key;
                return (
                  <Group key={`niri-col-handle-${colIdx}`}>
                    <Rect
                      x={edgeX - (active ? 2 : 1)}
                      y={Math.round(workArea.y + workArea.height / 2 - (active ? 40 : 20))}
                      width={active ? 4 : 2}
                      height={active ? 80 : 40}
                      radius={sharp ? 0 : 2}
                      fill={active ? pal.primary : `${pal.outline}88`}
                      opacity={active ? 1 : 0.65}
                      interactive={false}
                      transition={resizingNiriKey !== null ? instant : { default: rice.motion.snappy, x: instant }}
                    />
                    <Rect
                      x={edgeX - 8}
                      y={workArea.y + 8}
                      width={16}
                      height={Math.max(48, workArea.height - 16)}
                      fill="#ffffff01"
                      cursor="ew-resize"
                      draggable
                      onPointerEnter={() => setHoveredNiriEdge(key)}
                      onPointerLeave={() => {
                        if (resizingNiriKey !== key) setHoveredNiriEdge((cur) => (cur === key ? null : cur));
                      }}
                      onDragStart={() => {
                        niriDragOriginRef.current = { x: colX, y: 0, combinedH: 0 };
                        setResizingNiriKey(key);
                        if (col.tiles[0]) focus(col.tiles[0].window);
                      }}
                      onDrag={({ x }: StageDragEvent) => {
                        const nextW = Math.max(
                          280,
                          Math.min(workArea.width, Math.round(x + 8 - niriDragOriginRef.current.x)),
                        );
                        setNiriColumnWidth(workspace, colIdx, nextW);
                        const pct = Math.round((nextW / workArea.width) * 100);
                        flashOsd({ kind: "metric", label: "WIDTH", valueText: `${pct}%`, progress: nextW / workArea.width }, 900);
                      }}
                      onDragEnd={({ x }: StageDragEvent) => {
                        const nextW = Math.max(
                          280,
                          Math.min(workArea.width, Math.round(x + 8 - niriDragOriginRef.current.x)),
                        );
                        setNiriColumnWidth(workspace, colIdx, nextW);
                        setResizingNiriKey(null);
                        setHoveredNiriEdge(null);
                      }}
                    />
                  </Group>
                );
              })}

              {/* Vertical Tile-Height Handles inside Multi-Tile Columns */}
              {activeNiriPlaced.tiles.map((tile) => {
                if (tile.rowIndex >= tile.rowCount - 1) return null;
                const nextTile = activeNiriPlaced.tiles.find(
                  (t) => t.colIndex === tile.colIndex && t.rowIndex === tile.rowIndex + 1,
                );
                if (!nextTile) return null;
                const divY = Math.round(tile.box.y + tile.box.height + gap / 2);
                const visLeft = Math.max(workArea.x, tile.box.x);
                const visRight = Math.min(workArea.x + workArea.width, tile.box.x + tile.box.width);
                const visW = visRight - visLeft;
                if (visW < 40) return null;
                const key = `row-${tile.colIndex}-${tile.rowIndex}`;
                const active = hoveredNiriEdge === key || resizingNiriKey === key;
                const combinedH = tile.box.height + nextTile.box.height;

                return (
                  <Group key={`niri-row-handle-${key}`}>
                    <Rect
                      x={Math.round(visLeft + visW / 2 - (active ? 40 : 22))}
                      y={divY - (active ? 2 : 1)}
                      width={active ? 80 : 44}
                      height={active ? 4 : 2}
                      radius={sharp ? 0 : 2}
                      fill={active ? pal.primary : `${pal.outline}99`}
                      opacity={active ? 1 : 0.7}
                      interactive={false}
                      transition={resizingNiriKey !== null ? instant : { default: rice.motion.snappy, y: instant }}
                    />
                    <Rect
                      x={visLeft + 8}
                      y={divY - 8}
                      width={Math.max(24, visW - 16)}
                      height={16}
                      fill="#ffffff01"
                      cursor="ns-resize"
                      draggable
                      onPointerEnter={() => setHoveredNiriEdge(key)}
                      onPointerLeave={() => {
                        if (resizingNiriKey !== key) setHoveredNiriEdge((cur) => (cur === key ? null : cur));
                      }}
                      onDragStart={() => {
                        niriDragOriginRef.current = { x: 0, y: tile.box.y, combinedH };
                        setResizingNiriKey(key);
                      }}
                      onDrag={({ y }: StageDragEvent) => {
                        const topH = Math.round(y + 8 - niriDragOriginRef.current.y);
                        const ch = niriDragOriginRef.current.combinedH;
                        setNiriColsByWs((prev) => ({
                          ...prev,
                          [workspace]: resizeNiriVerticalSplit(
                            resolvedNiriColsByWs[workspace]!,
                            tile.colIndex,
                            tile.rowIndex,
                            topH,
                            ch,
                          ),
                        }));
                        const frac = Math.max(0.2, Math.min(0.8, topH / Math.max(ch, 1)));
                        flashOsd({ kind: "metric", label: "HEIGHT", valueText: `${Math.round(frac * 100)}%`, progress: frac }, 900);
                      }}
                      onDragEnd={({ y }: StageDragEvent) => {
                        const topH = Math.round(y + 8 - niriDragOriginRef.current.y);
                        const ch = niriDragOriginRef.current.combinedH;
                        setNiriColsByWs((prev) => ({
                          ...prev,
                          [workspace]: resizeNiriVerticalSplit(
                            resolvedNiriColsByWs[workspace]!,
                            tile.colIndex,
                            tile.rowIndex,
                            topH,
                            ch,
                          ),
                        }));
                        setResizingNiriKey(null);
                        setHoveredNiriEdge(null);
                      }}
                    />
                  </Group>
                );
              })}
            </Group>
          )}

          {/* 4. Interactive Niri Strip Controls Pill (Column Jump, Reorder, Vertical Stack/Expel, Width) */}
          {showNiriBar && !overviewOpen && (
            <Row
              x={workArea.x}
              y={workArea.y + workArea.height + 6}
              width={workArea.width}
              height={26}
              alignItems="center"
              justifyContent="center"
              interactive={false}
            >
              <Surface
                variant="glass"
                height={26}
                paddingX={8}
                gap={6}
                radius={sharp ? 0 : 13}
                flexDirection="row"
                alignItems="center"
              >
                <Text font="monospace" size={9} weight="bold" lineHeight={1.1} color={pal.outline} maxLines={1} style={{ flexShrink: 0 }}>
                  {`NIRI · WS${workspace}`}
                </Text>
                {activeNiriPlaced.columns.map((col, idx) => {
                  const active = col.tiles.some((t) => t.window === focusedId);
                  const stacked = col.tiles.length > 1;
                  return (
                    <Pressable
                      key={`niri-col-${idx}`}
                      onPress={() => {
                        const target = col.tiles[0]!.window;
                        focus(target);
                        scrollNiriToWindow(workspace, target);
                      }}
                      style={({ hovered }) => ({
                        height: 18,
                        paddingX: 8,
                        radius: sharp ? 0 : 9,
                        alignItems: "center",
                        justifyContent: "center",
                        fill: active ? pal.primary : hovered ? pal.containerHighest : pal.container,
                      })}
                    >
                      <Text
                        font="monospace"
                        size={9}
                        weight="bold"
                        lineHeight={1.1}
                        maxLines={1}
                        color={active ? pal.onPrimary : pal.onSurfaceVariant}
                      >
                        {stacked ? `${idx + 1}·${col.tiles.length}` : `${idx + 1}`}
                      </Text>
                    </Pressable>
                  );
                })}
                <Rect width={1} height={12} fill={pal.outlineVariant} />
                <Pressable
                  onPress={() => swapHorizontal(-1)}
                  style={({ hovered }) => ({
                    height: 18,
                    paddingX: 6,
                    radius: sharp ? 0 : 9,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? pal.containerHighest : pal.container,
                  })}
                >
                  <Text font="monospace" size={9} weight="bold" lineHeight={1.1} maxLines={1} color={pal.onSurfaceVariant}>
                    ←
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => swapHorizontal(1)}
                  style={({ hovered }) => ({
                    height: 18,
                    paddingX: 6,
                    radius: sharp ? 0 : 9,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? pal.containerHighest : pal.container,
                  })}
                >
                  <Text font="monospace" size={9} weight="bold" lineHeight={1.1} maxLines={1} color={pal.onSurfaceVariant}>
                    →
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleConsumeOrExpel}
                  style={({ hovered }) => ({
                    height: 18,
                    paddingX: 8,
                    radius: sharp ? 0 : 9,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? pal.primaryContainer : pal.container,
                  })}
                >
                  <Text font="monospace" size={9} weight="bold" lineHeight={1.1} maxLines={1} color={pal.secondary}>
                    {(focusedNiriTile?.rowCount ?? 1) > 1 ? "EXPEL" : "V-SPLIT"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={cycleColumnPreset}
                  style={({ hovered }) => ({
                    height: 18,
                    paddingX: 8,
                    radius: sharp ? 0 : 9,
                    alignItems: "center",
                    justifyContent: "center",
                    fill: hovered ? pal.primaryContainer : pal.container,
                  })}
                >
                  <Text font="monospace" size={9} weight="bold" lineHeight={1.1} maxLines={1} color={pal.primary}>
                    WIDTH
                  </Text>
                </Pressable>
              </Surface>
            </Row>
          )}

          {/* 5. Drop-Down Scratchpad Terminal (Super+S) */}
          {scratchpadWin && scratchpadOpen && (
            <Window
              window={scratchpadWin.id}
              x={Math.round(workArea.x + workArea.width * 0.14)}
              y={Math.round(workArea.y + 12)}
              width={Math.round(workArea.width * 0.72)}
              height={Math.round(workArea.height * 0.56)}
              radius={radius}
              movable
              resizable
              border={{ width: 1.5, color: pal.activeBorder }}
              shadow={{ color: "#00000078", blur: 32, y: 14 }}
              initial={{ opacity: 0, transform: scale(0.95) }}
              exit={{ opacity: 0, transform: scale(0.96) }}
              transition={rice.motion.drawer}
            />
          )}

          {/* 6. Active Shell Architecture Chrome */}
          <ShellChrome
            rice={rice}
            pal={pal}
            width={width}
            height={height}
            workspace={workspace}
            workspaceCounts={workspaceCounts}
            layout={layout}
            focusedTitle={focusedTitle}
            activePopover={activePopover}
            overviewOpen={overviewOpen}
            onSelectWorkspace={switchWorkspace}
            onStepWorkspace={stepWorkspace}
            onCycleLayout={cycleLayout}
            onTogglePopover={togglePopover}
            onOpenWindowMenu={(mx, my) => {
              if (!focusedId) return;
              setActivePopover(null);
              setContextMenu({ x: mx, y: my, windowId: focusedId });
            }}
            onToggleOverview={() => { closeAllChrome(); setOverviewOpen((v) => !v); }}
            onOpenLauncher={() => { closeAllChrome(); setLauncherOpen(true); }}
            onOpenRiceSwitcher={() => { closeAllChrome(); setSwitcherOpen(true); }}
            onSpawnTerminal={() => spawnTerminal(pal.foot, rice.name, pal.label)}
            onSpawnHtop={() => spawnHtop(pal.foot)}
            onToggleScratchpad={toggleScratchpad}
            onVolumeScroll={handleVolumeScroll}
          />

          {/* 7. Anchored Bar Popovers */}
          <CalendarPopover
            open={activePopover === "calendar"}
            rice={rice}
            pal={pal}
            bounds={bounds}
            nightLight={nightLight}
            dimInactive={dimInactive}
            onToggleNightLight={() => setNightLight((v) => !v)}
            onToggleDimInactive={() => setDimInactive((v) => !v)}
            onClose={() => setActivePopover(null)}
          />

          <SystemMonitorPopover
            open={activePopover === "system"}
            rice={rice}
            pal={pal}
            bounds={bounds}
            onSpawnHtop={() => spawnHtop(pal.foot)}
            onClose={() => setActivePopover(null)}
          />

          <AudioPopover
            open={activePopover === "audio"}
            rice={rice}
            pal={pal}
            bounds={bounds}
            onClose={() => setActivePopover(null)}
          />

          <QuickSettingsPopover
            open={activePopover === "control"}
            rice={rice}
            pal={pal}
            bounds={bounds}
            wallpaperId={wallpaperId}
            omarchyThemeId={omarchyThemeId}
            layout={layout}
            spawnEffect={spawnEffect}
            gap={gap}
            radius={radius}
            nightLight={nightLight}
            dimInactive={dimInactive}
            windows={windows.filter((w) => !isScratchpad(w))}
            winWorkspaces={winWorkspaces}
            onSelectWallpaper={selectWallpaper}
            onSelectOmarchyTheme={selectOmarchyTheme}
            onChangeLayout={changeLayout}
            onChangeSpawnEffect={(fx) => {
              setSpawnEffect(fx);
              say({ label: `Spawn Shader: ${getSpawnEffect(fx).label}` });
            }}
            onChangeGap={changeGapWithOsd}
            onChangeRadius={changeRadiusWithOsd}
            onToggleNightLight={() => setNightLight((v) => !v)}
            onToggleDimInactive={() => setDimInactive((v) => !v)}
            onOpenRiceSwitcher={() => setSwitcherOpen(true)}
            onScreenshot={() => void takeScreenshot()}
            onFocusWindow={focusWindow}
            onCloseWindow={gracefulClose}
            onClose={() => setActivePopover(null)}
          />

          {/* 8. Full-Screen Overlays */}
          <LiveWorkspaceOverview
            open={overviewOpen}
            rice={rice}
            pal={pal}
            bounds={bounds}
            workspace={workspace}
            windowsByWs={windowsByWs}
            boxesByWs={boxesByWs}
            workArea={workArea}
            onSelectWorkspace={switchWorkspace}
            onSpawnOnWorkspace={spawnOnWorkspace}
            onClose={() => setOverviewOpen(false)}
          />

          <LauncherPalette
            open={launcherOpen}
            rice={rice}
            pal={pal}
            bounds={bounds}
            onSelectRice={selectRice}
            onSelectWallpaper={selectWallpaper}
            onSelectOmarchyTheme={selectOmarchyTheme}
            onChangeLayout={changeLayout}
            onFitCanvas={() => canvasWorldRef.current?.fitAll()}
            onTidyCanvas={() => canvasWorldRef.current?.tidy()}
            onToggleLatency={() => canvasWorldRef.current?.toggleLatency()}
            onChangeSpawnEffect={(fx) => {
              setSpawnEffect(fx);
              say({ label: `Spawn Shader: ${getSpawnEffect(fx).label}` });
            }}
            onSpawnTerminal={() => spawnTerminal(pal.foot, rice.name, pal.label)}
            onSpawnHtop={() => spawnHtop(pal.foot)}
            onToggleOverview={() => setOverviewOpen(true)}
            onNotify={(label, detail) => say({ label, detail })}
            onClose={() => setLauncherOpen(false)}
          />

          <RiceSwitcherModal
            open={switcherOpen}
            rice={rice}
            pal={pal}
            bounds={bounds}
            layout={layout}
            wallpaperId={wallpaperId}
            omarchyThemeId={omarchyThemeId}
            spawnEffect={spawnEffect}
            onSelectRice={selectRice}
            onSelectWallpaper={selectWallpaper}
            onSelectOmarchyTheme={selectOmarchyTheme}
            onChangeLayout={changeLayout}
            onChangeSpawnEffect={(fx) => {
              setSpawnEffect(fx);
              say({ label: `Spawn Shader: ${getSpawnEffect(fx).label}` });
            }}
            onToggleOverview={() => setOverviewOpen(true)}
            onToggleScratchpad={toggleScratchpad}
            onSpawnTerminal={() => spawnTerminal(pal.foot, rice.name, pal.label)}
            onOpenLauncher={() => setLauncherOpen(true)}
            onClose={() => setSwitcherOpen(false)}
          />

          {/* 9. SwayOSD & Top-Anchored Shell Toast */}
          <SwayOsd osd={osd} rice={rice} pal={pal} bounds={bounds} liftUp={showNiriBar || isCanvas ? 44 : 0} />

          {toast && !contextMenu && (
            <ShellToast
              title={toast.label}
              body={toast.detail}
              rice={rice}
              pal={pal}
              bounds={bounds}
            />
          )}

          {/* 10. Native Right-Click / Title-Pill Context Menu */}
          <Menu
            open={contextMenu !== null}
            x={contextMenu?.x ?? 0}
            y={contextMenu?.y ?? 0}
            bounds={bounds}
            title={contextMenu?.windowId ? "Window Actions" : `${rice.name} · ${pal.label}`}
            items={contextMenuItems}
            onClose={() => setContextMenu(null)}
          />
        </Screen>
      </Group>
    </ThemeProvider>
  );
}
