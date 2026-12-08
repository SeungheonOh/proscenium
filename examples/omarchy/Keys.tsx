/**
 * Omarchy's keys. Every shortcut is defined once in `ShortcutSpec[]`:
 * compositor <Shortcut> registration, active guard wrapping, AND Super+K's live
 * binding list all derive from that single table.
 */

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { close, focus, GestureBinding, launch, PointerBinding, Shortcut, useShares, WheelBinding, type Rectangle } from "proscenium";
import type { HyprAction } from "../hypr/state.js";
import { directions, neighbour, type Direction } from "../lib/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import type { NiriAction } from "../niri/state.js";
import { usableAppKeys } from "./Apps.js";
import { nextBackground, pickBackground } from "./backgrounds.js";
import { toggleBar } from "./Bar.js";
import { useCanvas } from "./Canvas.js";
import { captureText, pickColor, shoot, toggleCapture } from "./Capture.js";
import { config } from "./config.js";
import { lowerWindow, peekForMinimize, putDownLift, liftingWindow, useWorkspaces } from "./Desk.js";
import { inset } from "./desk/Tile.js";
import { cancelGrouping, useMarking } from "./Grouping.js";
import { toggleStayAwake } from "./Idle.js";
import { installed } from "./launcher/actions.js";
import { overlayEscape } from "./launcher/Overlay.js";
import { layoutGlyphs, layoutInfo, nextLayout, stripOf, useSetLayout } from "./layouts.js";
import { lockSession, useLocked } from "./Lock.js";
import { OsdKeys } from "./Osd.js";
import { usePaperBoxes, usePaperEscape } from "./Paper.js";
import { togglePanel, togglePanelAt } from "./popups/Popups.js";
import { windowAlpha } from "./rules.js";
import { currentSurface, useSession, useSurfaceIs, type Surface } from "./session.js";
import { launchDefaultAgent } from "./system/agents.js";
import { notify } from "./system/notifications.js";
import { usePolkitActive } from "./system/polkit.js";
import { createStore } from "./system/store.js";
import { closeVoice, toggleVoice, toggleVoiceMute, useVoiceKeyCardOpen, useVoiceOpen } from "./system/voice.js";
import { directoryOf, openTerminal } from "./terminal.js";

export type BindingGroup = "Launch" | "Windows" | "Workspaces" | "Canvas" | "Shell";
type BindingGuard = "always" | "window" | "workspace";
type Action = (...args: any[]) => void;
type Press = (name: string) => Action;

export interface Binding {
  keys: string;
  label: string;
  group: BindingGroup;
  run?: () => void;
}

interface ShortcutSpec {
  /** Primary compositor key chord (e.g. "Super+Return"). */
  keys: string;
  /** Additional chords invoking the exact same action. */
  aliases?: readonly string[];
  /** Custom key text shown in Super+K (defaults to `keys`). */
  helpKeys?: string;
  /** Human description shown in Super+K; omit for auxiliary internal chords. */
  label?: string;
  group?: BindingGroup;
  guard?: BindingGuard;
  /** Whether pressing Enter on this row in Super+K executes `run` (defaults to true). */
  runnable?: boolean;
  /** Whether this chord is registered with the compositor right now (defaults to true). */
  enabled?: boolean;
  run: () => void;
}

/** Reactive live bindings exposed to Hotkeys.tsx. */
const bindingsStore = createStore<readonly Binding[]>([]);

/** Live list of all active keybindings shown in Super+K. */
export function useBindings(): readonly Binding[] {
  return bindingsStore.useStore();
}

const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const numberKey = (number: number) => String(number % 10);
const resizeSteps = [
  { modifier: "", px: 100 },
  { modifier: "Alt+", px: 25 },
  { modifier: "Ctrl+", px: 300 },
] as const;
const popSize = { width: 1300, height: 900 };
const widthsDirectory = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "omarchy/windows");
let layoutNotice: number | null = null;
const arrows = ["Left", "Right", "Up", "Down"] as const;
const pinchOut = 0.8;
const swipeThreshold = 100;
const canvasStep = 80;

/** Help-only descriptions for pointer bindings and shortcuts registered by peer components (Apps, Idle, Clipboard, Notifications, Osd). */
function supplementalBindings(): readonly Binding[] {
  return [
    ...usableAppKeys.map((app) => ({ keys: app.keys, label: app.label, group: "Launch" as const })),
    { keys: "Super+Drag", label: "Move; right button resizes", group: "Windows" },
    { keys: "Super+Scroll", label: "Next or previous workspace", group: "Workspaces" },
    { keys: "Drag / Super+Scroll", label: "Pan and zoom the canvas", group: "Canvas" },
    { keys: "Super+Drag", label: "From the ground: select, to copy, send to Claude or group", group: "Canvas" },
    { keys: "Super+Ctrl+I", label: "Toggle locking on idle", group: "Shell", run: toggleStayAwake },
    { keys: "Super+C / V / X", label: "Copy, paste, cut in any window; Super+A selects all", group: "Shell" },
    { keys: "Super+Comma", label: "Act on the newest notification, or dismiss it", group: "Shell" },
    { keys: "Super+Alt+Comma", label: "Dismiss the newest notification", group: "Shell" },
    { keys: "Super+Shift+Comma", label: "Dismiss all notifications", group: "Shell" },
    { keys: "Super+Ctrl+Comma", label: "Notifications by keyboard", group: "Shell" },
    { keys: "Super+Shift+Alt+Comma", label: "The last notifications again", group: "Shell" },
    { keys: "Super+Ctrl+Alt+Comma", label: "Silence notifications", group: "Shell" },
    { keys: "XF86AudioPlay / Next / Prev", label: "Play or pause, next track, previous track; Stop stops", group: "Shell" },
    { keys: "Escape", label: "Close what is open", group: "Shell" },
  ];
}

function centered(area: Rectangle, size: { width: number; height: number }): Rectangle {
  const width = Math.round(Math.min(size.width, area.width));
  const height = Math.round(Math.min(size.height, area.height));
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}

export function Keys() {
  const meta = useMeta();
  const session = useSession();
  const workspaces = useWorkspaces();
  const { state, dispatch, boxes, focused, activeRoom, keyRoom, rectOf, enter, bump, act, worldOf, windows } = meta;
  const { theme, toggle } = session;
  const paperEscape = usePaperEscape();
  const paperBoxes = usePaperBoxes();
  const swipe = useRef({ dx: 0, dy: 0 });
  const canvas = useCanvas();
  const marking = useMarking();
  const inRoom = activeRoom !== null && !canvas.on;
  const locked = useLocked();
  const polkitActive = usePolkitActive();
  const sharePrompt = useShares().some((share) => share.source === null);
  const voiceOpen = useVoiceOpen();
  const setLayout = useSetLayout();

  const onFocused = (action: (window: number) => void) => () => {
    if (focused !== null) action(focused);
  };
  const hypr = (room: number, action: HyprAction) => act(room, { kind: "hypr", action });
  const niri = (room: number, action: NiriAction) => act(room, { kind: "niri", action });
  const columnOf = (room: number) => {
    const strip = stripOf(worldOf(room));
    if (!strip || (strip.floatingActive && strip.floating.length > 0)) return null;
    const column = strip.columns[strip.active];
    return column ? { strip, column } : null;
  };
  const hyprState = (room: number) => {
    const world = worldOf(room);
    return world.kind === "hypr" ? world.state : null;
  };
  const roomRects = () => new Map(canvas.rooms.map((room) => [room.id, rectOf(room.id)]));
  const roomBoxes = (room: number) => new Map([...boxes].filter(([id]) => state.roomOf[id] === room));
  const roomToward = (room: number, direction: Direction) => neighbour(roomRects(), room, direction, true);

  function focusToward(direction: Direction) {
    if (!inRoom) {
      const next = focused === null ? canvas.boxes.keys().next().value : neighbour(canvas.boxes, focused, direction, true);
      if (next == null) return;
      focus(next);
      canvas.bringIntoView(next);
      return;
    }
    const lane = columnOf(activeRoom);
    if (lane) {
      const [dx, dy] = direction;
      const { strip, column } = lane;
      if (dx !== 0 && strip.active + dx >= 0 && strip.active + dx < strip.columns.length) {
        niri(activeRoom, { type: "focusColumn", to: dx < 0 ? "left" : "right" });
        return;
      }
      if (dy !== 0 && column.active + dy >= 0 && column.active + dy < column.tiles.length) {
        niri(activeRoom, { type: "focusWindow", direction: dy < 0 ? -1 : 1 });
        return;
      }
      if (focused !== null) bump(focused, direction);
      return;
    }
    const { pages } = workspaces;
    if (meta.area.width < 720 && direction[0] !== 0 && pages.length > 1) {
      const at = focused === null ? -1 : pages.indexOf(focused);
      const next = pages[at + direction[0]];
      if (at >= 0 && next !== undefined) focus(next);
      else if (focused !== null) bump(focused, direction);
      return;
    }
    const here = roomBoxes(activeRoom);
    const start = focused !== null && here.has(focused) ? focused : null;
    const next = start === null ? here.keys().next().value : neighbour(here, start, direction);
    if (next != null) focus(next);
    else if (focused !== null) bump(focused, direction);
  }

  function moveToward(window: number, direction: Direction) {
    const room = state.roomOf[window];
    if (room === undefined) return;
    if (room === canvas.room) {
      const box = canvas.boxes.get(window);
      if (box) canvas.place([[window, { ...box, x: box.x + direction[0] * canvasStep, y: box.y + direction[1] * canvasStep }]]);
      return;
    }
    const strip = inRoom ? stripOf(worldOf(room)) : null;
    if (strip?.floating.some((floater) => floater.window === window)) {
      const [dx, dy] = direction;
      if (dx !== 0) niri(room, { type: "moveColumn", to: dx < 0 ? "left" : "right" });
      else niri(room, { type: "moveWindow", direction: dy < 0 ? -1 : 1 });
      return;
    }
    const lane = inRoom ? columnOf(room) : null;
    if (lane) {
      const [dx, dy] = direction;
      const { strip, column } = lane;
      if (dx !== 0 && strip.active + dx >= 0 && strip.active + dx < strip.columns.length) {
        niri(room, { type: "moveColumn", to: dx < 0 ? "left" : "right" });
        return;
      }
      if (dy !== 0 && column.active + dy >= 0 && column.active + dy < column.tiles.length) {
        niri(room, { type: "moveWindow", direction: dy < 0 ? -1 : 1 });
        return;
      }
    }
    const next = inRoom && !lane && worldOf(room).kind === "hypr" ? neighbour(roomBoxes(room), window, direction) : null;
    if (next !== null) {
      hypr(room, { type: "swap", first: window, second: next });
      return;
    }
    const target = roomToward(room, direction);
    if (target === null) {
      bump(window, direction);
      return;
    }
    dispatch({ type: "move", window, room: target });
    if (inRoom) {
      enter(target);
      focus(window);
    }
  }

  function toggleFloating(window: number) {
    const room = state.roomOf[window];
    if (room === canvas.room) return;
    if (room !== undefined && worldOf(room).kind === "niri") {
      niri(room, { type: "toggleFloating", window });
      return;
    }
    const current = room !== undefined ? hyprState(room) : null;
    if (room === undefined || !current) return;
    if (current.floating[window]) {
      hypr(room, { type: "float", window, box: null });
      return;
    }
    const box = current.lastFloating[window] ?? (boxes.has(window) ? inset(boxes.get(window)!, config.border) : null);
    if (box) hypr(room, { type: "float", window, box });
  }

  const tilingOf = (window: number) => {
    const room = state.roomOf[window];
    const current = room !== undefined && room !== canvas.room ? hyprState(room) : null;
    return room !== undefined && current ? { room, current } : null;
  };

  function toggleMaximized(window: number) {
    const room = state.roomOf[window];
    if (room !== undefined && room !== canvas.room && worldOf(room).kind === "niri") {
      niri(room, { type: "maximizeColumn", window });
      return;
    }
    const tiling = tilingOf(window);
    if (tiling) hypr(tiling.room, { type: "maximize", window: tiling.current.maximized === window ? null : window });
  }

  function toggleTiledFullscreen(window: number) {
    const tiling = tilingOf(window);
    if (tiling) hypr(tiling.room, { type: "clientFullscreen", window, value: !tiling.current.clientFullscreen.includes(window) });
  }

  function minimize(window: number) {
    if (session.dock.visibility === "off") return;
    peekForMinimize();
    dispatch({ type: "minimize", window });
    focus(null);
  }

  function togglePop(window: number) {
    const tiling = tilingOf(window);
    if (!tiling) return;
    const { room, current } = tiling;
    if (current.pinned.includes(window)) {
      hypr(room, { type: "pin", window, box: null });
      dispatch({ type: "tag", window, tag: "pop", on: false });
      return;
    }
    hypr(room, { type: "pin", window, box: centered(meta.area, popSize) });
    dispatch({ type: "tag", window, tag: "pop", on: true });
  }

  function resizeBy(window: number, dx: number, dy: number) {
    const room = state.roomOf[window];
    if (room === undefined || room === canvas.room) return;
    if (worldOf(room).kind === "niri") {
      const box = boxes.get(window);
      if (dx !== 0 && box) niri(room, { type: "resizeColumn", window, width: Math.max(120, box.width + dx) });
      if (dy !== 0 && box) niri(room, { type: "resizeTile", window, height: Math.max(80, box.height + dy) });
      return;
    }
    const current = hyprState(room);
    const floating = current?.floating[window];
    if (floating) {
      hypr(room, { type: "float", window, box: { ...floating, width: Math.max(80, floating.width + dx), height: Math.max(60, floating.height + dy) } });
      return;
    }
    hypr(room, { type: "resize", window, dx, dy });
  }

  function widthFile(window: number): { file: string; key: string; workspace: number } | null {
    const info = windows.get(window);
    const room = state.roomOf[window];
    const workspace = room !== undefined ? workspaces.list.find((each) => each.id === room)?.number : undefined;
    const key = info?.appId || info?.title;
    if (!key || workspace === undefined) return null;
    return { file: join(widthsDirectory, `workspace-${workspace}-${key}`.replaceAll("/", "_").replaceAll("\n", "_") + ".width"), key, workspace };
  }

  const clientWidth = (window: number) => {
    const box = boxes.get(window);
    if (!box) return null;
    return hyprState(state.roomOf[window]!)?.floating[window] ? box.width : box.width - 2 * config.border;
  };

  function saveWidth(window: number) {
    const place = widthFile(window);
    const width = clientWidth(window);
    if (!place || width === null) return;
    mkdirSync(widthsDirectory, { recursive: true });
    writeFileSync(place.file, `${Math.round(width)}\n`);
    session.notify({ icon: "layoutDwindle", title: `Saved width for ${place.key} on workspace ${place.workspace}`, body: "Restore using Super + Home on this workspace." });
  }

  function restoreWidth(window: number) {
    const place = widthFile(window);
    const width = clientWidth(window);
    if (!place || width === null) return;
    let saved: number;
    try {
      saved = Number(readFileSync(place.file, "utf8").trim());
    } catch {
      saved = NaN;
    }
    if (!Number.isFinite(saved) || saved <= 0) {
      session.notify({ icon: "layoutDwindle", title: `No saved width found for ${place.key} on workspace ${place.workspace}`, body: "Use Super + Alt + Home to save one for this workspace." });
      return;
    }
    const room = state.roomOf[window]!;
    const current = hyprState(room);
    const box = boxes.get(window)!;
    const delta = saved - width;
    if (!current || current.floating[window]) {
      resizeBy(window, delta, 0);
      return;
    }
    const atLeft = box.x <= meta.area.x + config.gapsOut + 1;
    hypr(room, atLeft ? { type: "resize", window, dx: delta, dy: 0, edges: { right: true } } : { type: "resize", window, dx: -delta, dy: 0, edges: { left: true } });
  }

  function toggleTransparency(window: number) {
    const info = windows.get(window);
    if (!info) return;
    const tags = state.tags?.[window] ?? [];
    if (windowAlpha(info, tags, true) === 1 && !tags.includes("opaque")) {
      dispatch({ type: "tag", window, tag: "transparent", on: true });
      dispatch({ type: "tag", window, tag: "opaque", on: false });
    } else dispatch({ type: "tag", window, tag: "opaque" });
  }

  function cycleWindows(by: number) {
    const room = inRoom ? activeRoom : keyRoom;
    if (room === null) return;
    const list = meta.windowsOf(room);
    if (list.length === 0) return;
    const at = focused !== null ? list.indexOf(focused) : -1;
    const next = list[(((at + by) % list.length) + list.length) % list.length]!;
    if (next === focused) return;
    if (worldOf(room).kind === "niri") niri(room, { type: "activate", window: next });
    focus(next);
  }

  function cycleBack() {
    if (focused !== null) lowerWindow(focused);
    cycleWindows(-1);
  }

  function closeAll() {
    for (const id of windows.keys()) close(id);
    workspaces.go(1);
  }

  function cycleLayout(step: number) {
    const room = keyRoom;
    if (room === null || room === canvas.room) return;
    const from = workspaces.layout;
    if (!from) return;
    const to = nextLayout(from, step);
    setLayout(room, to);
    layoutNotice = notify({ icon: layoutGlyphs[to], title: `Workspace layout set to ${layoutInfo[to].message}` }, { replaces: layoutNotice ?? undefined });
  }

  function toggleFullscreen(window: number) {
    const room = state.roomOf[window];
    if (room === canvas.room) {
      canvas.flyTo(window);
      return;
    }
    if (room !== undefined && worldOf(room).kind === "niri") {
      niri(room, { type: "fullscreen", window });
      return;
    }
    const current = room !== undefined ? hyprState(room) : null;
    if (room === undefined || !current) return;
    hypr(room, { type: "fullscreen", window: current.fullscreen === window ? null : window });
  }

  const openTerminalHere = () => openTerminal(theme, { directory: directoryOf(focused !== null ? windows.get(focused)?.pid : undefined) });
  const open = (next: Surface) => () => toggle(next);
  const applyGuard = (fn: () => void, guard: BindingGuard): (() => void) =>
    guard === "window"
      ? () => { if (!currentSurface()) fn(); }
      : guard === "workspace"
        ? () => { if (currentSurface()) session.close(); fn(); }
        : fn;

  function send(window: number, number: number, silently = false) {
    const room = workspaces.ensure(number);
    if (room === null || state.roomOf[window] === room) return;
    dispatch({ type: "move", window, room });
    if (silently) return;
    enter(room);
    focus(window);
  }

  const onStrip = (action: NiriAction) => () => {
    if (keyRoom !== null && worldOf(keyRoom).kind === "niri") niri(keyRoom, action);
  };
  const stepNumber = (by: number) => {
    const at = workspaces.list.find((each) => each.active)?.number;
    if (at !== undefined && at + by >= 1 && at + by <= 10) workspaces.go(at + by);
  };
  const paper = () => {
    if (currentSurface()?.kind !== "paper" && !workspaces.canvas) workspaces.toggleCanvas();
    toggle({ kind: "paper" });
  };

  // Single source of truth for every keyboard binding: compositor shortcuts, guards, and Super+K help.
  const specs: ShortcutSpec[] = [
    // Launch
    { keys: "Super+Return", label: "Terminal", group: "Launch", run: openTerminalHere },
    { keys: "Super+Space", label: "Omarchy menu", group: "Launch", run: open({ kind: "menu" }) },
    { keys: "Super+Alt+Space", label: "Apps", group: "Launch", run: open({ kind: "apps" }) },
    { keys: "Super+Ctrl+V", label: "Clipboard history", group: "Launch", run: open({ kind: "launcher", mode: "clipboard" }) },
    { keys: "Super+Shift+Return", aliases: ["Super+Shift+B"], label: "Browser; Super+Shift+B too", group: "Launch", run: () => launch([installed(config.browser)]) },
    { keys: "Super+Shift+F", label: "Files", group: "Launch", run: () => launch([installed(config.files)]) },
    { keys: "Super+Shift+Ctrl+A", label: "Launch agent", group: "Launch", run: () => launchDefaultAgent(theme) },

    // Windows
    { keys: "Super+W", aliases: ["Super+Q"], label: "Close window; Super+Q too", group: "Windows", guard: "window", run: onFocused(close) },
    { keys: "Ctrl+Alt+Delete", label: "Close all windows", group: "Windows", guard: "workspace", run: closeAll },
    { keys: "Alt+Tab", label: "Next window; Shift for the previous", group: "Windows", guard: "window", run: () => cycleWindows(1) },
    { keys: "Alt+Shift+Tab", guard: "window", run: cycleBack },
    { keys: "Super+J", label: "Toggle window split", group: "Windows", guard: "window", run: onFocused((w) => tilingOf(w) && hypr(tilingOf(w)!.room, { type: "toggleSplit", window: w })) },
    { keys: "Super+T", label: "Float or tile", group: "Windows", guard: "window", run: onFocused(toggleFloating) },
    { keys: "Super+F", label: "Fullscreen; on the canvas, fly to the window", group: "Windows", guard: "window", run: onFocused(toggleFullscreen) },
    { keys: "Super+Ctrl+F", label: "Tiled fullscreen", group: "Windows", guard: "window", run: onFocused(toggleTiledFullscreen) },
    { keys: "Super+Alt+F", label: "Full width", group: "Windows", guard: "window", run: onFocused(toggleMaximized) },
    { keys: "Super+O", label: "Pop window out (float & pin)", group: "Windows", guard: "window", run: onFocused(togglePop) },
    { keys: "Super+M", label: "Minimize window to the dock", group: "Windows", guard: "window", run: onFocused(minimize) },
    { keys: "Super+Alt+Home", label: "Save window width; Super+Home restores it", group: "Windows", guard: "window", run: onFocused(saveWidth) },
    { keys: "Super+Home", guard: "window", run: onFocused(restoreWidth) },
    { keys: "Super+Backspace", label: "Window transparency", group: "Windows", guard: "window", run: onFocused(toggleTransparency) },
    { keys: "Super+L", aliases: ["XF86Display"], label: "Workspace layout: tiling, floating, scrolling; Alt back", group: "Windows", guard: "window", run: () => cycleLayout(1) },
    { keys: "Super+Alt+L", guard: "window", run: () => cycleLayout(-1) },
    { keys: "Super+R", label: "Scroll: next column width", group: "Windows", guard: "window", run: onStrip({ type: "presetWidth", direction: 1 }) },
    { keys: "Super+bracketleft", helpKeys: "Super+[ / ]", label: "Scroll: take the next window in / push the last out", group: "Windows", guard: "window", runnable: false, run: onStrip({ type: "consume" }) },
    { keys: "Super+bracketright", guard: "window", run: onStrip({ type: "expel" }) },

    // Workspaces
    { keys: "Super+Tab", label: "Next workspace; Shift for the previous", group: "Workspaces", guard: "workspace", run: () => workspaces.step(1) },
    { keys: "Super+Shift+Tab", guard: "workspace", run: () => workspaces.step(-1) },
    { keys: "Super+Ctrl+Tab", label: "Former workspace", group: "Workspaces", guard: "workspace", run: workspaces.former },

    // Canvas
    { keys: "Super+S", label: "Out to the canvas, and back", group: "Canvas", guard: "workspace", run: workspaces.toggleCanvas },
    { keys: "Super+Alt+S", label: "Send window to the canvas, or back from it", group: "Canvas", guard: "window", run: onFocused(canvas.send) },
    { keys: "Super+P", label: "Draw on the canvas, and put the paper away", group: "Canvas", run: paper },

    // Shell
    { keys: "Super+Ctrl+T", aliases: ["Super+Ctrl+Shift+Space"], label: "Themes; Super+Ctrl+Shift+Space too", group: "Shell", run: open({ kind: "launcher", mode: "themes" }) },
    { keys: "Super+Ctrl+Space", label: "Background picker; Super+Ctrl+W the next background", group: "Shell", run: () => pickBackground(session) },
    { keys: "Super+Ctrl+W", run: () => nextBackground(session) },
    { keys: "Super+K", label: "This list", group: "Shell", runnable: false, run: open({ kind: "hotkeys" }) },
    { keys: "Super+Escape", label: "System menu", group: "Shell", run: () => (liftingWindow() ? putDownLift() : open({ kind: "menu", route: "system" })()) },
    { keys: "Super+Ctrl+E", label: "Emoji picker", group: "Shell", run: open({ kind: "emoji" }) },
    { keys: "Super+Ctrl+L", label: "Lock", group: "Shell", run: lockSession },
    { keys: "Super+Ctrl+X", label: "Agents panel", group: "Shell", run: () => togglePanel(session, "agents") },
    { keys: "Super+Ctrl+Alt+D", label: "Calendar", group: "Shell", run: () => togglePanel(session, "clock") },
    { keys: "Super+Ctrl+A", run: () => togglePanel(session, "audio") },
    { keys: "Super+Ctrl+B", run: () => togglePanel(session, "bluetooth") },
    { keys: "Super+Ctrl+N", run: () => togglePanel(session, "network") },
    { keys: "Super+Ctrl+P", helpKeys: "Super+Ctrl+A / B / N / P", label: "Audio, Bluetooth, network, power panels; Super+Ctrl+1…9 by place", group: "Shell", runnable: false, run: () => togglePanel(session, "power") },
    { keys: "Super+Shift+Space", label: "Hide or show the bar", group: "Shell", run: toggleBar },
    { keys: "Super+Shift+V", aliases: ["Super+Alt+V"], label: "Voice assistant", group: "Shell", run: toggleVoice },
    { keys: "Super+Shift+M", label: "Mute voice assistant", group: "Shell", enabled: voiceOpen, run: toggleVoiceMute },
    { keys: "Super+Shift+D", label: "Displays: arrange monitors, mirror, resolution & scale", group: "Shell", run: open({ kind: "displays" }) },
    { keys: "Super+N", label: "Control center", group: "Shell", run: open({ kind: "center" }) },
    { keys: "Print", label: "Picture of an area or a window; Shift+Print the screen", group: "Shell", run: () => toggleCapture(session, "picture") },
    { keys: "Shift+Print", run: () => void shoot(session, null) },
    { keys: "Alt+Print", label: "Record the screen, and stop", group: "Shell", run: () => toggleCapture(session, "recording") },
    { keys: "Super+Print", label: "Color picker", group: "Shell", run: () => pickColor(session) },
    { keys: "Super+Ctrl+Print", label: "Extract text (OCR) from an area", group: "Shell", run: () => captureText(session) },
  ];

  // Programmatic shortcut groups
  for (const { modifier, px } of resizeSteps) {
    specs.push(
      { keys: `Super+${modifier}code:20`, helpKeys: modifier === "" ? "Super+Minus / Equal" : undefined, label: modifier === "" ? "Resize: Shift up and down, Alt a little, Ctrl a lot" : undefined, group: "Windows", guard: "window", runnable: false, run: onFocused((w) => resizeBy(w, -px, 0)) },
      { keys: `Super+${modifier}code:21`, guard: "window", run: onFocused((w) => resizeBy(w, px, 0)) },
      { keys: `Super+Shift+${modifier}code:20`, guard: "window", run: onFocused((w) => resizeBy(w, 0, -px)) },
      { keys: `Super+Shift+${modifier}code:21`, guard: "window", run: onFocused((w) => resizeBy(w, 0, px)) },
    );
  }
  for (let place = 1; place <= 9; place++) {
    specs.push({ keys: `Super+Ctrl+${place}`, run: () => togglePanelAt(session, place) });
  }
  for (const number of numbers) {
    const k = numberKey(number);
    const first = number === 1;
    specs.push(
      { keys: `Super+${k}`, helpKeys: first ? "Super+1…9, 0" : undefined, label: first ? "Go to workspace; Super+0 is the tenth, and on the canvas shows everything" : undefined, group: "Workspaces", guard: "workspace", runnable: false, enabled: !(number === 10 && canvas.on), run: () => workspaces.go(number) },
      { keys: `Super+Shift+${k}`, helpKeys: first ? "Super+Shift+1…0" : undefined, label: first ? "Move window to workspace" : undefined, group: "Workspaces", guard: "window", runnable: false, run: onFocused((w) => send(w, number)) },
      { keys: `Super+Shift+Alt+${k}`, helpKeys: first ? "Super+Shift+Alt+1…0" : undefined, label: first ? "Move window to workspace silently, staying where you are" : undefined, group: "Workspaces", guard: "window", runnable: false, run: onFocused((w) => send(w, number, true)) },
    );
  }
  for (const key of arrows) {
    const direction = directions[key]!;
    const first = key === "Left";
    specs.push(
      { keys: `Super+${key}`, helpKeys: first ? "Super+Arrows" : undefined, label: first ? "Focus the window that way" : undefined, group: "Windows", guard: "window", runnable: false, run: () => focusToward(direction) },
      { keys: `Super+Shift+${key}`, helpKeys: first ? "Super+Shift+Arrows" : undefined, label: first ? "Swap, or carry to the next workspace" : undefined, group: "Windows", guard: "window", runnable: false, run: onFocused((w) => moveToward(w, direction)) },
    );
  }
  if (canvas.on) {
    specs.push({ keys: "Super+0", label: "Everything on the canvas in view", group: "Canvas", guard: "window", run: () => canvas.showAll(paperBoxes()) });
  }

  // Non-shortcut interactions & gestures (shared dispatch table)
  const gestures: Record<string, Action> = {
    "pinch:end": ({ scale, cancelled }: { scale: number; cancelled: boolean }) => !cancelled && scale < pinchOut && workspaces.toggleCanvas(),
    "wheel:step": ({ delta }: { delta: number }) => workspaces.step(Math.sign(delta)),
    "swipe:begin": () => (swipe.current = { dx: 0, dy: 0 }),
    "swipe:update": ({ dx, dy }: { dx: number; dy: number }) => {
      swipe.current.dx += dx;
      swipe.current.dy += dy;
    },
    "swipe3:end": ({ cancelled }: { cancelled: boolean }) => {
      const { dx, dy } = swipe.current;
      if (cancelled || Math.max(Math.abs(dx), Math.abs(dy)) < swipeThreshold) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        const here = roomBoxes(activeRoom!);
        const next = focused !== null && here.has(focused) ? neighbour(here, focused, [-Math.sign(dx), 0]) : null;
        if (meta.area.width < 720 && next !== null) focus(next);
        else stepNumber(-Math.sign(dx));
        return;
      }
      if (dy > 0) toggle({ kind: "menu" });
    },
    "swipe4:end": ({ cancelled }: { cancelled: boolean }) => {
      const { dx, dy } = swipe.current;
      if (cancelled || Math.max(Math.abs(dx), Math.abs(dy)) < swipeThreshold || focused === null) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        const at = workspaces.list.find((each) => each.active)?.number;
        const next = at !== undefined ? at - Math.sign(dx) : 0;
        if (next >= 1) send(focused, next);
      } else if (dy > 0) toggleFullscreen(focused);
    },
    "escape:paper": paperEscape,
    "escape:overlay": () => overlayEscape() || session.close(),
    "escape:voice": closeVoice,
  };

  // Build guarded compositor handlers, raw Super+K handlers, active key list, and help rows from the one specs list.
  const guarded = new Map<string, Action>(Object.entries(gestures));
  const raw = new Map<string, () => void>();
  const enabledKeys: string[] = [];
  const seenKeys = new Set<string>();
  const helpList: Binding[] = [];

  for (const spec of specs) {
    raw.set(spec.keys, spec.run);
    if (spec.enabled !== false) {
      const handler = applyGuard(spec.run, spec.guard ?? "always");
      for (const chord of [spec.keys, ...(spec.aliases ?? [])]) {
        guarded.set(chord, handler);
        if (!seenKeys.has(chord)) {
          seenKeys.add(chord);
          enabledKeys.push(chord);
        }
      }
    }
    if (spec.label) {
      const id = spec.keys;
      helpList.push({
        keys: spec.helpKeys ?? spec.keys,
        label: spec.label,
        group: spec.group ?? "Shell",
        run: spec.runnable === false ? undefined : () => latestRaw.current.get(id)?.(),
      });
    }
  }

  for (const extra of supplementalBindings()) helpList.push(extra);
  const groupOrder: Record<BindingGroup, number> = { Launch: 0, Windows: 1, Workspaces: 2, Canvas: 3, Shell: 4 };
  helpList.sort((a, b) => groupOrder[a.group] - groupOrder[b.group]);

  const latestGuarded = useRef(guarded);
  latestGuarded.current = guarded;
  const latestRaw = useRef(raw);
  latestRaw.current = raw;

  const keysSig = enabledKeys.join("\0");
  const stableKeys = useMemo(() => enabledKeys, [keysSig]);
  const helpSig = helpList.map((b) => `${b.keys}:${b.label}:${b.group}:${Boolean(b.run)}`).join("\0");
  useLayoutEffect(() => {
    bindingsStore.set(helpList);
  }, [helpSig]);

  const press = useMemo(() => {
    const made = new Map<string, Action>();
    return (name: string) => {
      let handler = made.get(name);
      if (!handler) {
        handler = (...args) => latestGuarded.current.get(name)?.(...args);
        made.set(name, handler);
      }
      return handler;
    };
  }, []);

  if (locked || polkitActive || sharePrompt) return <OsdKeys />;
  return <KeyTable keys={stableKeys} press={press} inRoom={inRoom} marking={marking} />;
}

const KeyTable = memo(function KeyTable({
  keys,
  press,
  inRoom,
  marking,
}: {
  keys: readonly string[];
  press: Press;
  inRoom: boolean;
  marking: boolean;
}) {
  return (
    <>
      <OsdKeys />
      <PointerBinding button="right" modifiers="super" action="resize" />
      {inRoom ? (
        <>
          <PointerBinding button="left" modifiers="super" action="move" />
          <GestureBinding gesture="pinch" fingers={2} onEnd={press("pinch:end")} />
          <WheelBinding modifiers="super" onWheel={press("wheel:step")} />
          <GestureBinding gesture="swipe" fingers={3} onBegin={press("swipe:begin")} onUpdate={press("swipe:update")} onEnd={press("swipe3:end")} />
          <GestureBinding gesture="swipe" fingers={4} onBegin={press("swipe:begin")} onUpdate={press("swipe:update")} onEnd={press("swipe4:end")} />
        </>
      ) : (
        <>
          <WheelBinding modifiers="super" action="zoom" />
          <GestureBinding gesture="pinch" fingers={2} action="zoom" />
          <GestureBinding gesture="swipe" fingers={3} action="pan" />
          <PointerBinding button="middle" action="pan" />
        </>
      )}
      {keys.map((chord) => (
        <Shortcut key={chord} keys={chord} onPress={press(chord)} />
      ))}
      <EscapeKey press={press} marking={marking} />
    </>
  );
});

function EscapeKey({ press, marking }: { press: Press; marking: boolean }) {
  const over = useSurfaceIs((surface) => (surface === null ? null : surface.kind === "paper" ? "paper" : "other"));
  const voiceOpen = useVoiceOpen();
  const voiceKeyCard = useVoiceKeyCardOpen();
  if (marking) return <Shortcut keys="Escape" onPress={cancelGrouping} />;
  if (over) return <Shortcut keys="Escape" onPress={press(over === "paper" ? "escape:paper" : "escape:overlay")} />;
  if (voiceOpen && !voiceKeyCard) return <Shortcut keys="Escape" onPress={press("escape:voice")} />;
  return null;
}
