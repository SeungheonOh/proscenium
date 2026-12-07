/**
 * Omarchy's keys. `bindings` is the one list of them: the shortcuts are made
 * from it and the hotkeys list (Super+K) shows it, so the list cannot lie.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { close, crossfade, focus, GestureBinding, launch, PointerBinding, Shortcut, WheelBinding, type Rectangle } from "proscenium";
import type { HyprAction } from "../hypr/state.js";
import { directions, neighbour, type Direction } from "../lib/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import type { NiriAction } from "../niri/state.js";
import { config } from "./config.js";
import { toggleBar } from "./Bar.js";
import { useCanvas } from "./Canvas.js";
import { captureText, pickColor, shoot, toggleCapture } from "./Capture.js";
import { liftingWindow, lowerWindow, peekForMinimize, putDownLift, useWorkspaces } from "./Desk.js";
import { cancelGrouping, useMarking } from "./Grouping.js";
import { layoutGlyphs, nextLayout, stripOf, useSetLayout, type Layout } from "./layouts.js";
import { nextBackground, pickBackground } from "./backgrounds.js";
import { resolveRules, windowAlpha } from "./rules.js";
import { notify } from "./system/notifications.js";
import { installed } from "./launcher/actions.js";
import { overlayEscape } from "./launcher/Overlay.js";
import { toggleStayAwake } from "./Idle.js";
import { lockSession, useLocked } from "./Lock.js";
import { OsdKeys } from "./Osd.js";
import { togglePanel, togglePanelAt } from "./popups/Popups.js";
import { usePaperBoxes, usePaperEscape } from "./Paper.js";
import { currentSurface, useSession, useSurfaceIs, type Surface } from "./session.js";
import { themeFade } from "./style.js";
import { directoryOf, isTerminal, openTerminal, recolorTerminals } from "./terminal.js";

export interface Binding {
  keys: string;
  label: string;
  group: "Launch" | "Windows" | "Workspaces" | "Canvas" | "Shell";
  /** What the binding does, where it is one plain thing: the hotkeys list runs it on Enter. */
  run?: () => void;
}

/** The plain actions of the bindings, by their keys, as the Keys component last made them. */
const runners = new Map<string, () => void>();
/** The binding's action, once Keys has given it. */
const runs = (keys: string) => () => runners.get(keys)?.();

/** Every key the shell binds, as the hotkeys list shows them. */
export const bindings: readonly Binding[] = [
  { keys: "Super+Return", label: "Terminal", group: "Launch", run: runs("Super+Return") },
  { keys: "Super+Space", label: "Omarchy menu", group: "Launch", run: runs("Super+Space") },
  { keys: "Super+Alt+Space", label: "Apps", group: "Launch", run: runs("Super+Alt+Space") },
  { keys: "Super+Ctrl+V", label: "Clipboard history", group: "Launch", run: runs("Super+Ctrl+V") },
  { keys: "Super+Shift+Return", label: "Browser; Super+Shift+B too", group: "Launch", run: runs("Super+Shift+Return") },
  { keys: "Super+Shift+F", label: "Files", group: "Launch", run: runs("Super+Shift+F") },
  { keys: "Super+Shift+O / P / S", label: "Obsidian, Google Photos, Maps; brought forward if open", group: "Launch" },
  { keys: "Super+Shift+Alt+M", label: "cliamp, the music player; brought forward if open", group: "Launch" },
  { keys: "Super+Shift+Alt+G", label: "WhatsApp; brought forward if open", group: "Launch" },
  { keys: "Super+Shift+Ctrl+G", label: "Google Messages; brought forward if open", group: "Launch" },

  { keys: "Super+W", label: "Close window; Super+Q too", group: "Windows", run: runs("Super+W") },
  { keys: "Ctrl+Alt+Delete", label: "Close all windows", group: "Windows", run: runs("Ctrl+Alt+Delete") },
  { keys: "Super+Arrows", label: "Focus the window that way", group: "Windows" },
  { keys: "Super+Shift+Arrows", label: "Swap, or carry to the next workspace", group: "Windows" },
  { keys: "Alt+Tab", label: "Next window; Shift for the previous", group: "Windows", run: runs("Alt+Tab") },
  { keys: "Super+J", label: "Toggle window split", group: "Windows", run: runs("Super+J") },
  { keys: "Super+T", label: "Float or tile", group: "Windows", run: runs("Super+T") },
  { keys: "Super+F", label: "Fullscreen; on the canvas, fly to the window", group: "Windows", run: runs("Super+F") },
  { keys: "Super+Ctrl+F", label: "Tiled fullscreen", group: "Windows", run: runs("Super+Ctrl+F") },
  { keys: "Super+Alt+F", label: "Full width", group: "Windows", run: runs("Super+Alt+F") },
  { keys: "Super+O", label: "Pop window out (float & pin)", group: "Windows", run: runs("Super+O") },
  { keys: "Super+M", label: "Minimize window to the dock", group: "Windows", run: runs("Super+M") },
  { keys: "Super+Minus / Equal", label: "Resize: Shift up and down, Alt a little, Ctrl a lot", group: "Windows" },
  { keys: "Super+Alt+Home", label: "Save window width; Super+Home restores it", group: "Windows", run: runs("Super+Alt+Home") },
  { keys: "Super+Backspace", label: "Window transparency", group: "Windows", run: runs("Super+Backspace") },
  { keys: "Super+L", label: "Workspace layout: tiling, floating, scrolling; Alt back", group: "Windows", run: runs("Super+L") },
  { keys: "XF86Display", label: "Workspace layout, as Super+L", group: "Windows" },
  { keys: "Super+R", label: "Scroll: next column width", group: "Windows", run: runs("Super+R") },
  { keys: "Super+[ / ]", label: "Scroll: take the next window in / push the last out", group: "Windows" },
  { keys: "Super+Drag", label: "Move; right button resizes", group: "Windows" },

  { keys: "Super+1…9, 0", label: "Go to workspace; Super+0 is the tenth, and on the canvas shows everything", group: "Workspaces" },
  { keys: "Super+Shift+1…0", label: "Move window to workspace", group: "Workspaces" },
  { keys: "Super+Shift+Alt+1…0", label: "Move window to workspace silently, staying where you are", group: "Workspaces" },
  { keys: "Super+Tab", label: "Next workspace; Shift for the previous", group: "Workspaces", run: runs("Super+Tab") },
  { keys: "Super+Ctrl+Tab", label: "Former workspace", group: "Workspaces", run: runs("Super+Ctrl+Tab") },
  { keys: "Super+Scroll", label: "Next or previous workspace", group: "Workspaces" },

  { keys: "Super+S", label: "Out to the canvas, and back", group: "Canvas", run: runs("Super+S") },
  { keys: "Super+Alt+S", label: "Send window to the canvas, or back from it", group: "Canvas", run: runs("Super+Alt+S") },
  { keys: "Drag / Super+Scroll", label: "Pan and zoom the canvas", group: "Canvas" },
  { keys: "Super+0", label: "Everything on the canvas in view", group: "Canvas" },
  { keys: "Super+Drag", label: "From the ground: select, to copy, send to Claude or group", group: "Canvas" },
  { keys: "Super+P", label: "Draw on the canvas, and put the paper away", group: "Canvas", run: runs("Super+P") },

  { keys: "Super+Ctrl+T", label: "Themes; Super+Ctrl+Shift+Space too", group: "Shell", run: runs("Super+Ctrl+T") },
  { keys: "Super+Ctrl+Space", label: "Background picker; Super+Ctrl+W the next background", group: "Shell", run: runs("Super+Ctrl+Space") },
  { keys: "Super+K", label: "This list", group: "Shell" },
  { keys: "Super+Escape", label: "System menu", group: "Shell", run: runs("Super+Escape") },
  { keys: "Super+Ctrl+E", label: "Emoji picker", group: "Shell", run: runs("Super+Ctrl+E") },
  { keys: "Super+Ctrl+L", label: "Lock", group: "Shell", run: runs("Super+Ctrl+L") },
  { keys: "Super+Ctrl+I", label: "Toggle locking on idle", group: "Shell", run: toggleStayAwake },
  { keys: "Super+C / V / X", label: "Copy, paste, cut in any window; Super+A selects all", group: "Shell" },
  { keys: "Super+Ctrl+A / B / N / P", label: "Audio, Bluetooth, network, power panels; Super+Ctrl+1…9 by place", group: "Shell" },
  { keys: "Super+Ctrl+Alt+D", label: "Calendar", group: "Shell", run: runs("Super+Ctrl+Alt+D") },
  { keys: "Super+Shift+Space", label: "Hide or show the bar", group: "Shell", run: runs("Super+Shift+Space") },
  { keys: "Super+N", label: "Control center", group: "Shell", run: runs("Super+N") },
  { keys: "Super+Comma", label: "Act on the newest notification, or dismiss it", group: "Shell" },
  { keys: "Super+Alt+Comma", label: "Dismiss the newest notification", group: "Shell" },
  { keys: "Super+Shift+Comma", label: "Dismiss all notifications", group: "Shell" },
  { keys: "Super+Ctrl+Comma", label: "Notifications by keyboard", group: "Shell" },
  { keys: "Super+Shift+Alt+Comma", label: "The last notifications again", group: "Shell" },
  { keys: "Super+Ctrl+Alt+Comma", label: "Silence notifications", group: "Shell" },
  { keys: "Print", label: "Picture of an area or a window; Shift+Print the screen", group: "Shell", run: runs("Print") },
  { keys: "Alt+Print", label: "Record the screen, and stop", group: "Shell", run: runs("Alt+Print") },
  { keys: "Super+Print", label: "Color picker", group: "Shell", run: runs("Super+Print") },
  { keys: "Super+Ctrl+Print", label: "Extract text (OCR) from an area", group: "Shell", run: runs("Super+Ctrl+Print") },
  { keys: "XF86AudioPlay / Next / Prev", label: "Play or pause, next track, previous track; Stop stops", group: "Shell" },
  { keys: "Escape", label: "Close what is open", group: "Shell" },
];

/** Super+1 to Super+9, and Super+0 for workspace 10, by their keys. */
const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const numberKey = (number: number) => String(number % 10);
/**
 * Omarchy's keyboard resize: Super+minus and Super+equal move an edge 100 px, with Alt 25 and with Ctrl 300; Shift is vertical.
 * Bound by key position (code:20 and code:21), as Omarchy binds them, so they stay put on any layout.
 */
const resizeSteps = [
  { modifier: "", px: 100 },
  { modifier: "Alt+", px: 25 },
  { modifier: "Ctrl+", px: 300 },
] as const;
/** Omarchy's pop-out (omarchy-hyprland-window-pop): 1300 by 900, centered. */
const popSize = { width: 1300, height: 900 };
/** Where Omarchy keeps saved window widths (omarchy-hyprland-window-width). */
const widthsDirectory = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "omarchy/windows");
const layoutMessages: Record<Layout, string> = { dwindle: "tiling", master: "master", floating: "floating", scroll: "scrolling" };
/** The layout notification on screen, which the next press replaces. */
let layoutNotice: number | null = null;
/** Omarchy moves by the arrow keys; H, J, K and L are bound to other things. */
const arrows = ["Left", "Right", "Up", "Down"];
/** A pinch that ends below this scale goes out to the canvas. */
const pinchOut = 0.8;
/** How far a three-finger swipe must travel to change workspace. */
const swipeThreshold = 100;
/** How far Super+Shift+arrow steps a window on the canvas. */
const canvasStep = 80;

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
  // On a numbered workspace; the canvas has keys and gestures of its own.
  const inRoom = activeRoom !== null && !canvas.on;
  const locked = useLocked();
  const setLayout = useSetLayout();

  // A new theme recolors the terminals already open. A terminal changes color in one frame,
  // so the compositor is asked to fade each from the frame it shows now, along with the desk.
  const themed = useRef(theme.id);
  const terminals = useRef<number[]>([]);
  terminals.current = [...windows.values()].filter((info) => isTerminal(info.appId)).map((info) => info.id);
  useEffect(() => {
    if (themed.current === theme.id) return;
    themed.current = theme.id;
    for (const id of terminals.current) crossfade(id, themeFade);
    recolorTerminals(theme);
  }, [theme]);

  // Windows Omarchy's rules float (rules.ts) open centered at their size on a strip too; a tiling workspace
  // floats them as they come (MetaProvider's rules).
  const floated = useRef(new Set<number>());
  useEffect(() => {
    for (const id of floated.current) if (!windows.has(id)) floated.current.delete(id);
    for (const [id, info] of windows) {
      const room = state.roomOf[id];
      if (floated.current.has(id) || room === undefined) continue;
      floated.current.add(id);
      const rule = resolveRules(info);
      if (worldOf(room).kind !== "niri" || !rule.float || rule.tile) continue;
      const size = rule.size?.(meta.size) ?? { width: info.width, height: info.height };
      const box = centered(meta.area, size);
      act(room, { kind: "niri", action: { type: "toggleFloating", window: id } });
      act(room, { kind: "niri", action: { type: "placeFloating", window: id, ...box } });
    }
  }, [windows, state.roomOf]);

  // A pinned window (popped out with Super+O, or picture-in-picture) is on every workspace: it comes along to the
  // one on screen, where it was, and keeps the keyboard if it had it.
  const pinned = canvas.rooms.flatMap(({ id }) => {
    const world = worldOf(id);
    return world.kind === "hypr" ? world.state.pinned.map((window) => [window, id] as const) : [];
  });
  const focusBefore = useRef<{ room: number | null; window: number | null }>({ room: activeRoom, window: focused });
  useEffect(() => {
    const before = focusBefore.current;
    if (before.room === activeRoom) before.window = focused;
  }, [focused]);
  useEffect(() => {
    const had = focusBefore.current.window;
    focusBefore.current = { room: activeRoom, window: focused };
    if (!inRoom || worldOf(activeRoom).kind !== "hypr") return;
    for (const [window, room] of pinned) {
      const box = hyprState(room)?.floating[window];
      if (room === activeRoom || !box) continue;
      dispatch({ type: "move", window, room: activeRoom });
      hypr(activeRoom, { type: "pin", window, box });
      if (window === had) focus(window);
    }
  }, [activeRoom, inRoom, pinned.join()]);

  const onFocused = (action: (window: number) => void) => () => {
    if (focused !== null) action(focused);
  };
  const hypr = (room: number, action: HyprAction) => act(room, { kind: "hypr", action });
  const niri = (room: number, action: NiriAction) => act(room, { kind: "niri", action });
  /** The strip of ROOM, if it scrolls, with its active column, unless a floating window has its focus. */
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

  /** The neighbour that way; past the workspace's edge, the workspace that way. */
  function focusToward(direction: Direction) {
    if (!inRoom) {
      // On the canvas: the nearest window that way, wherever it lies, and the view goes far enough to show it.
      const next = focused === null ? canvas.boxes.keys().next().value : neighbour(canvas.boxes, focused, direction, true);
      if (next == null) return;
      focus(next);
      canvas.bringIntoView(next);
      return;
    }
    const lane = columnOf(activeRoom);
    if (lane) {
      // Along a strip: the next column, or the next window in the column; past its ends, the workspace that way.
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
      // Past the strip's ends nothing happens but the bump: workspaces are crossed with Super+1..9 or scroll.
      if (focused !== null) bump(focused, direction);
      return;
    }
    // On a phone the windows page side by side: left and right step through the pages.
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
    // At the workspace's edge, as in Hyprland, nothing but the bump.
    else if (focused !== null) bump(focused, direction);
  }

  /** Swaps with the neighbour that way; past the edge, carries the window to the workspace that way. */
  function moveToward(window: number, direction: Direction) {
    const room = state.roomOf[window];
    if (room === undefined) return;
    if (room === canvas.room) {
      // On the canvas a window steps that way.
      const box = canvas.boxes.get(window);
      if (box) canvas.place([[window, { ...box, x: box.x + direction[0] * canvasStep, y: box.y + direction[1] * canvasStep }]]);
      return;
    }
    const strip = inRoom ? stripOf(worldOf(room)) : null;
    if (strip?.floating.some((floater) => floater.window === window)) {
      // A floating window on a strip steps that way, as niri moves it.
      const [dx, dy] = direction;
      if (dx !== 0) niri(room, { type: "moveColumn", to: dx < 0 ? "left" : "right" });
      else niri(room, { type: "moveWindow", direction: dy < 0 ? -1 : 1 });
      return;
    }
    const lane = inRoom ? columnOf(room) : null;
    if (lane) {
      // Along a strip: the column moves, or the window within its column; past the ends it is carried.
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
    // Everything on the canvas floats.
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
    // Floating again it takes the place it last floated in; first time, it floats where its tile was.
    const box = current.lastFloating[window] ?? (boxes.has(window) ? inset(boxes.get(window)!, config.border) : null);
    if (box) hypr(room, { type: "float", window, box });
  }

  /** The hypr world of WINDOW's room, on a workspace (not the canvas), and the room. */
  const tilingOf = (window: number) => {
    const room = state.roomOf[window];
    const current = room !== undefined && room !== canvas.room ? hyprState(room) : null;
    return room !== undefined && current ? { room, current } : null;
  };

  /** Omarchy's full width (Hyprland's maximized): the work area inside the outer gap, the bar kept. */
  function toggleMaximized(window: number) {
    const room = state.roomOf[window];
    if (room !== undefined && room !== canvas.room && worldOf(room).kind === "niri") {
      niri(room, { type: "maximizeColumn", window });
      return;
    }
    const tiling = tilingOf(window);
    if (tiling) hypr(tiling.room, { type: "maximize", window: tiling.current.maximized === window ? null : window });
  }

  /** Omarchy's tiled fullscreen: the window is told it is fullscreen, and keeps its tile. */
  function toggleTiledFullscreen(window: number) {
    const tiling = tilingOf(window);
    if (tiling) hypr(tiling.room, { type: "clientFullscreen", window, value: !tiling.current.clientFullscreen.includes(window) });
  }

  /**
   * Super+M, as omarchy-hyprland-window-minimize: down into the dock, to wait there until it brings the window
   * back; the keyboard goes to the next window. Without a dock there is no way back, so nothing happens.
   */
  function minimize(window: number) {
    if (session.dock.visibility === "off") return;
    // A tucked dock comes out to take it, and tucks again once it has landed.
    peekForMinimize();
    dispatch({ type: "minimize", window });
    focus(null);
  }

  /** Omarchy's pop-out: floating at 1300 by 900, centered, above the rest and on every workspace; again, back in its tile. */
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

  /** Omarchy's keyboard resize: the window's edge moves DX right and DY down, as Hyprland's resizeactive. */
  function resizeBy(window: number, dx: number, dy: number) {
    const room = state.roomOf[window];
    if (room === undefined || room === canvas.room) return;
    if (worldOf(room).kind === "niri") {
      // On a strip the column's width changes, as Hyprland's scrolling layout does it.
      const box = boxes.get(window);
      if (dx !== 0 && box) niri(room, { type: "resizeColumn", window, width: Math.max(120, box.width + dx) });
      if (dy !== 0 && box) niri(room, { type: "resizeTile", window, height: Math.max(80, box.height + dy) });
      return;
    }
    const current = hyprState(room);
    const floating = current?.floating[window];
    if (floating) {
      // A floating window keeps its top left.
      hypr(room, { type: "float", window, box: { ...floating, width: Math.max(80, floating.width + dx), height: Math.max(60, floating.height + dy) } });
      return;
    }
    hypr(room, { type: "resize", window, dx, dy });
  }

  /** The file Omarchy keeps WINDOW's width in, for the workspace it is on. */
  function widthFile(window: number): { file: string; key: string; workspace: number } | null {
    const info = windows.get(window);
    const room = state.roomOf[window];
    const workspace = room !== undefined ? workspaces.list.find((each) => each.id === room)?.number : undefined;
    const key = info?.appId || info?.title;
    if (!key || workspace === undefined) return null;
    return { file: join(widthsDirectory, `workspace-${workspace}-${key}`.replaceAll("/", "_").replaceAll("\n", "_") + ".width"), key, workspace };
  }

  /** A window's width as Hyprland reports it: a tile's, inside its border. */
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
    // The edge that can move: a tile at the work area's left edge grows to the right, any other to the left.
    const atLeft = box.x <= meta.area.x + config.gapsOut + 1;
    hypr(room, atLeft ? { type: "resize", window, dx: delta, dy: 0, edges: { right: true } } : { type: "resize", window, dx: -delta, dy: 0, edges: { left: true } });
  }

  /** Omarchy's transparency toggle: a whole window turns see-through (0.985, 0.96 unfocused); a see-through one, whole, and back. */
  function toggleTransparency(window: number) {
    const info = windows.get(window);
    if (!info) return;
    const tags = state.tags?.[window] ?? [];
    if (windowAlpha(info, tags, true) === 1 && !tags.includes("opaque")) {
      dispatch({ type: "tag", window, tag: "transparent", on: true });
      dispatch({ type: "tag", window, tag: "opaque", on: false });
    } else dispatch({ type: "tag", window, tag: "opaque" });
  }

  /** Alt+Tab: the next window of the workspace on screen, tiled or floating, in the order they came, round again. */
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

  /** Alt+Shift+Tab as Omarchy binds it: the window left goes to the bottom (alter_zorder bottom), then the previous one. */
  function cycleBack() {
    if (focused !== null) lowerWindow(focused);
    cycleWindows(-1);
  }

  /** Ctrl+Alt+Delete: every window asked to close, and back to workspace 1. */
  function closeAll() {
    for (const id of windows.keys()) close(id);
    workspaces.go(1);
  }

  /** The workspace's layout, the next one along (Alt: the one before), said in a notification as Omarchy does. */
  function cycleLayout(step: number) {
    const room = keyRoom;
    if (room === null || room === canvas.room) return;
    const from = workspaces.layout;
    if (!from) return;
    const to = nextLayout(from, step);
    setLayout(room, to);
    // One notification, replaced on every press, so cycling leaves the current one.
    layoutNotice = notify({ icon: layoutGlyphs[to], title: `Workspace layout set to ${layoutMessages[to]}` }, { replaces: layoutNotice ?? undefined });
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

  /** Omarchy's Super+Return: a terminal in the focused terminal's directory (omarchy-cmd-terminal-cwd). */
  const openTerminalHere = () => openTerminal(theme, { directory: directoryOf(focused !== null ? windows.get(focused)?.pid : undefined) });
  const open = (next: Surface) => () => toggle(next);
  // With something open over the desktop, keys for windows wait; keys for workspaces put it away and go.
  const windowKey = (action: () => void) => () => {
    if (!currentSurface()) action();
  };
  const workspaceKey = (action: () => void) => () => {
    if (currentSurface()) session.close();
    action();
  };
  /** Sends WINDOW to workspace NUMBER, making it if there are fewer, and follows it there, as Omarchy does; or not, SILENTLY. */
  function send(window: number, number: number, silently = false) {
    const room = workspaces.ensure(number);
    if (room === null || state.roomOf[window] === room) return;
    dispatch({ type: "move", window, room });
    if (silently) return;
    enter(room);
    focus(window);
  }
  /** An action of the strip with the keyboard, if its workspace scrolls. */
  const onStrip = (action: NiriAction) => () => {
    if (keyRoom !== null && worldOf(keyRoom).kind === "niri") niri(keyRoom, action);
  };
  /** To the workspace numbered BY on from the one on screen, empty or not, as Omarchy's swipes go: not past 1 or 10. */
  const stepNumber = (by: number) => {
    const at = workspaces.list.find((each) => each.active)?.number;
    if (at !== undefined && at + by >= 1 && at + by <= 10) workspaces.go(at + by);
  };

  /** Super+P: the paper lies on the canvas, so from a workspace it goes out to it first. */
  const paper = () => {
    if (currentSurface()?.kind !== "paper" && !workspaces.canvas) workspaces.toggleCanvas();
    toggle({ kind: "paper" });
  };

  // What the hotkeys list runs on Enter. It closes itself first, so the window keys run without waiting for it.
  const plainActions: Record<string, () => void> = {
    "Super+Return": () => openTerminalHere(),
    "Super+Space": open({ kind: "menu" }),
    "Super+Alt+Space": open({ kind: "apps" }),
    "Super+Ctrl+V": open({ kind: "launcher", mode: "clipboard" }),
    "Super+Shift+Return": () => launch([installed(config.browser)]),
    "Super+Shift+F": () => launch([installed(config.files)]),
    "Super+W": onFocused(close),
    "Ctrl+Alt+Delete": closeAll,
    "Alt+Tab": () => cycleWindows(1),
    "Super+J": onFocused((window) => tilingOf(window) && hypr(tilingOf(window)!.room, { type: "toggleSplit", window })),
    "Super+T": onFocused(toggleFloating),
    "Super+F": onFocused(toggleFullscreen),
    "Super+Ctrl+F": onFocused(toggleTiledFullscreen),
    "Super+Alt+F": onFocused(toggleMaximized),
    "Super+O": onFocused(togglePop),
    "Super+M": onFocused(minimize),
    "Super+Alt+Home": onFocused(saveWidth),
    "Super+Backspace": onFocused(toggleTransparency),
    "Super+L": () => cycleLayout(1),
    "Super+R": onStrip({ type: "presetWidth", direction: 1 }),
    "Super+Tab": () => workspaces.step(1),
    "Super+Ctrl+Tab": workspaces.former,
    "Super+S": workspaces.toggleCanvas,
    "Super+Alt+S": onFocused(canvas.send),
    "Super+P": paper,
    "Super+Ctrl+T": open({ kind: "launcher", mode: "themes" }),
    "Super+Ctrl+Space": () => pickBackground(session),
    "Super+Escape": open({ kind: "menu", route: "system" }),
    "Super+Ctrl+E": open({ kind: "emoji" }),
    "Super+Ctrl+L": lockSession,
    "Super+Ctrl+Alt+D": () => togglePanel(session, "clock"),
    "Super+Shift+Space": toggleBar,
    "Super+N": open({ kind: "center" }),
    Print: () => toggleCapture(session, "picture"),
    "Alt+Print": () => toggleCapture(session, "recording"),
    "Super+Print": () => pickColor(session),
    "Super+Ctrl+Print": () => captureText(session),
  };
  useLayoutEffect(() => {
    runners.clear();
    for (const [keys, action] of Object.entries(plainActions)) runners.set(keys, action);
  });
  useEffect(() => () => runners.clear(), []);

  // What each binding does, by its keys (and the gestures' by their names), as of this render. The bindings
  // themselves (KeyTable) are drawn again only when which of them exist changes: their handlers stay the same
  // functions and call the latest of these, so a change on the desk does not go through some hundred and fifty.
  const actions: Record<string, Action> = {
    Print: () => toggleCapture(session, "picture"),
    "Shift+Print": () => void shoot(session, null),
    "Alt+Print": () => toggleCapture(session, "recording"),
    "Super+Print": () => pickColor(session),
    "Super+Ctrl+Print": () => captureText(session),
    "Super+N": open({ kind: "center" }),
    "pinch:end": ({ scale, cancelled }: { scale: number; cancelled: boolean }) => !cancelled && scale < pinchOut && workspaces.toggleCanvas(),
    // As Omarchy's Super+wheel: the next workspace that exists down, the one before up, round again.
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
        // On a phone windows page side by side, so a swipe goes to the next window first, content following
        // the fingers.
        const here = roomBoxes(activeRoom!);
        const next = focused !== null && here.has(focused) ? neighbour(here, focused, [-Math.sign(dx), 0]) : null;
        if (meta.area.width < 720 && next !== null) focus(next);
        // As Omarchy's: left goes to the workspace numbered one before, right to the one after, empty or not.
        else stepNumber(Math.sign(dx));
        return;
      }
      // Down opens the Omarchy menu. Up is Omarchy's console, which this desktop has yet to have.
      if (dy > 0) toggle({ kind: "menu" });
    },
    "swipe4:end": ({ cancelled }: { cancelled: boolean }) => {
      const { dx, dy } = swipe.current;
      if (cancelled || Math.max(Math.abs(dx), Math.abs(dy)) < swipeThreshold || focused === null) return;
      // Four fingers take the window along to the workspace before or after; down makes it fullscreen.
      if (Math.abs(dx) > Math.abs(dy)) {
        const at = workspaces.list.find((each) => each.active)?.number;
        if (at !== undefined && at + Math.sign(dx) >= 1) send(focused, at + Math.sign(dx));
      } else if (dy > 0) toggleFullscreen(focused);
    },
    "Super+Return": openTerminalHere,
    "Super+Shift+B": () => launch([installed(config.browser)]),
    "Super+Shift+Return": () => launch([installed(config.browser)]),
    "Super+Shift+F": () => launch([installed(config.files)]),
    "Super+Space": open({ kind: "menu" }),
    "Super+Alt+Space": open({ kind: "apps" }),
    "Super+Ctrl+V": open({ kind: "launcher", mode: "clipboard" }),
    "Super+Ctrl+Shift+Space": open({ kind: "launcher", mode: "themes" }),
    "Super+Ctrl+T": open({ kind: "launcher", mode: "themes" }),
    "Super+Ctrl+Space": () => pickBackground(session),
    "Super+Ctrl+W": () => nextBackground(session),
    "Super+Escape": () => (liftingWindow() ? putDownLift() : open({ kind: "menu", route: "system" })()),
    "Super+K": open({ kind: "hotkeys" }),
    "Super+Ctrl+E": open({ kind: "emoji" }),
    "Super+Ctrl+L": lockSession,
    "Super+Ctrl+Alt+D": () => togglePanel(session, "clock"),
    "Super+Ctrl+A": () => togglePanel(session, "audio"),
    "Super+Ctrl+B": () => togglePanel(session, "bluetooth"),
    "Super+Ctrl+N": () => togglePanel(session, "network"),
    "Super+Ctrl+P": () => togglePanel(session, "power"),
    "Super+Shift+Space": toggleBar,
    "escape:paper": paperEscape,
    "escape:overlay": () => overlayEscape() || session.close(),
    "Super+W": windowKey(onFocused(close)),
    "Super+Q": windowKey(onFocused(close)),
    "Ctrl+Alt+Delete": workspaceKey(closeAll),
    "Super+F": windowKey(onFocused(toggleFullscreen)),
    "Super+Ctrl+F": windowKey(onFocused(toggleTiledFullscreen)),
    "Super+Alt+F": windowKey(onFocused(toggleMaximized)),
    "Super+T": windowKey(onFocused(toggleFloating)),
    "Super+O": windowKey(onFocused(togglePop)),
    "Super+M": windowKey(onFocused(minimize)),
    "Super+J": windowKey(onFocused((window) => tilingOf(window) && hypr(tilingOf(window)!.room, { type: "toggleSplit", window }))),
    "Super+L": windowKey(() => cycleLayout(1)),
    XF86Display: windowKey(() => cycleLayout(1)),
    "Super+Alt+L": windowKey(() => cycleLayout(-1)),
    "Super+Backspace": windowKey(onFocused(toggleTransparency)),
    "Super+Alt+Home": windowKey(onFocused(saveWidth)),
    "Super+Home": windowKey(onFocused(restoreWidth)),
    "Alt+Tab": windowKey(() => cycleWindows(1)),
    "Alt+Shift+Tab": windowKey(cycleBack),
    "Super+R": windowKey(onStrip({ type: "presetWidth", direction: 1 })),
    "Super+bracketleft": windowKey(onStrip({ type: "consume" })),
    "Super+bracketright": windowKey(onStrip({ type: "expel" })),
    "Super+Tab": workspaceKey(() => workspaces.step(1)),
    "Super+Shift+Tab": workspaceKey(() => workspaces.step(-1)),
    "Super+Ctrl+Tab": workspaceKey(workspaces.former),
    "Super+S": workspaceKey(workspaces.toggleCanvas),
    "Super+Alt+S": windowKey(onFocused(canvas.send)),
    "Super+0:canvas": windowKey(() => canvas.showAll(paperBoxes())),
    "Super+P": paper,
  };
  for (const { modifier, px } of resizeSteps) {
    actions[`Super+${modifier}code:20`] = windowKey(onFocused((window) => resizeBy(window, -px, 0)));
    actions[`Super+${modifier}code:21`] = windowKey(onFocused((window) => resizeBy(window, px, 0)));
    actions[`Super+Shift+${modifier}code:20`] = windowKey(onFocused((window) => resizeBy(window, 0, -px)));
    actions[`Super+Shift+${modifier}code:21`] = windowKey(onFocused((window) => resizeBy(window, 0, px)));
  }
  for (let place = 1; place <= 9; place++) actions[`Super+Ctrl+${place}`] = () => togglePanelAt(session, place);
  for (const number of numbers) {
    actions[`Super+${numberKey(number)}`] = workspaceKey(() => workspaces.go(number));
    actions[`Super+Shift+${numberKey(number)}`] = windowKey(onFocused((window) => send(window, number)));
    actions[`Super+Shift+Alt+${numberKey(number)}`] = windowKey(onFocused((window) => send(window, number, true)));
  }
  for (const key of arrows) {
    const direction = directions[key]!;
    actions[`Super+${key}`] = windowKey(() => focusToward(direction));
    actions[`Super+Shift+${key}`] = windowKey(onFocused((window) => moveToward(window, direction)));
  }
  const latest = useRef(actions);
  latest.current = actions;
  // One function per name for good, calling the latest action of that name.
  const press = useMemo(() => {
    const made = new Map<string, Action>();
    return (name: string) => {
      let handler = made.get(name);
      if (!handler) {
        handler = (...args) => latest.current[name]?.(...args);
        made.set(name, handler);
      }
      return handler;
    };
  }, []);

  // Locked, no key or binding of the shell reaches the desktop; the media keys still work, as under Omarchy's lock.
  if (locked) return <OsdKeys />;
  return <KeyTable press={press} inRoom={inRoom} canvasOn={canvas.on} marking={marking} />;
}

/** What a binding does, given its own event, whichever it is. */
type Action = (...args: any[]) => void;
type Press = (name: string) => Action;

/**
 * The bindings, in the order they are given to the compositor, each calling its action by name. Drawn again only
 * when which bindings there are changes.
 */
const KeyTable = memo(function KeyTable({ press, inRoom, canvasOn, marking }: { press: Press; inRoom: boolean; canvasOn: boolean; marking: boolean }) {
  return (
    <>
      <OsdKeys />
      <Shortcut keys="Print" onPress={press("Print")} />
      <Shortcut keys="Shift+Print" onPress={press("Shift+Print")} />
      {/* Omarchy's Alt+Print records; its Super+Print picks a color and Super+Ctrl+Print reads text, both in the viewfinder. */}
      <Shortcut keys="Alt+Print" onPress={press("Alt+Print")} />
      <Shortcut keys="Super+Print" onPress={press("Super+Print")} />
      <Shortcut keys="Super+Ctrl+Print" onPress={press("Super+Ctrl+Print")} />
      <Shortcut keys="Super+N" onPress={press("Super+N")} />

      <PointerBinding button="right" modifiers="super" action="resize" />
      {inRoom ? (
        <>
          {/* On the canvas Super+drag from the ground draws a selection too (Grouping.tsx). */}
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

      <Shortcut keys="Super+Return" onPress={press("Super+Return")} />
      <Shortcut keys="Super+Shift+B" onPress={press("Super+Shift+B")} />
      <Shortcut keys="Super+Shift+Return" onPress={press("Super+Shift+Return")} />
      <Shortcut keys="Super+Shift+F" onPress={press("Super+Shift+F")} />
      <Shortcut keys="Super+Space" onPress={press("Super+Space")} />
      <Shortcut keys="Super+Alt+Space" onPress={press("Super+Alt+Space")} />
      <Shortcut keys="Super+Ctrl+V" onPress={press("Super+Ctrl+V")} />
      <Shortcut keys="Super+Ctrl+Shift+Space" onPress={press("Super+Ctrl+Shift+Space")} />
      <Shortcut keys="Super+Ctrl+T" onPress={press("Super+Ctrl+T")} />
      {/* Omarchy's background picker, and the next background straight away. The next theme is in the menu. */}
      <Shortcut keys="Super+Ctrl+Space" onPress={press("Super+Ctrl+Space")} />
      <Shortcut keys="Super+Ctrl+W" onPress={press("Super+Ctrl+W")} />
      <Shortcut keys="Super+Escape" onPress={press("Super+Escape")} />
      <Shortcut keys="Super+K" onPress={press("Super+K")} />
      <Shortcut keys="Super+Ctrl+E" onPress={press("Super+Ctrl+E")} />
      <Shortcut keys="Super+Ctrl+L" onPress={press("Super+Ctrl+L")} />
      {["A", "B", "N", "P"].map((key) => <Shortcut key={key} keys={`Super+Ctrl+${key}`} onPress={press(`Super+Ctrl+${key}`)} />)}
      <Shortcut keys="Super+Ctrl+Alt+D" onPress={press("Super+Ctrl+Alt+D")} />
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((place) => <Shortcut key={place} keys={`Super+Ctrl+${place}`} onPress={press(`Super+Ctrl+${place}`)} />)}
      <Shortcut keys="Super+Shift+Space" onPress={press("Super+Shift+Space")} />
      <EscapeKey press={press} marking={marking} />

      <Shortcut keys="Super+W" onPress={press("Super+W")} />
      <Shortcut keys="Super+Q" onPress={press("Super+Q")} />
      <Shortcut keys="Ctrl+Alt+Delete" onPress={press("Ctrl+Alt+Delete")} />
      <Shortcut keys="Super+F" onPress={press("Super+F")} />
      <Shortcut keys="Super+Ctrl+F" onPress={press("Super+Ctrl+F")} />
      <Shortcut keys="Super+Alt+F" onPress={press("Super+Alt+F")} />
      <Shortcut keys="Super+T" onPress={press("Super+T")} />
      <Shortcut keys="Super+O" onPress={press("Super+O")} />
      <Shortcut keys="Super+M" onPress={press("Super+M")} />
      <Shortcut keys="Super+J" onPress={press("Super+J")} />
      <Shortcut keys="Super+L" onPress={press("Super+L")} />
      <Shortcut keys="XF86Display" onPress={press("XF86Display")} />
      <Shortcut keys="Super+Alt+L" onPress={press("Super+Alt+L")} />
      <Shortcut keys="Super+Backspace" onPress={press("Super+Backspace")} />
      <Shortcut keys="Super+Alt+Home" onPress={press("Super+Alt+Home")} />
      <Shortcut keys="Super+Home" onPress={press("Super+Home")} />
      <Shortcut keys="Alt+Tab" onPress={press("Alt+Tab")} />
      <Shortcut keys="Alt+Shift+Tab" onPress={press("Alt+Shift+Tab")} />
      {resizeSteps.map(({ modifier, px }) => [
        <Shortcut key={`wider-${px}`} keys={`Super+${modifier}code:20`} onPress={press(`Super+${modifier}code:20`)} />,
        <Shortcut key={`narrower-${px}`} keys={`Super+${modifier}code:21`} onPress={press(`Super+${modifier}code:21`)} />,
        <Shortcut key={`up-${px}`} keys={`Super+Shift+${modifier}code:20`} onPress={press(`Super+Shift+${modifier}code:20`)} />,
        <Shortcut key={`down-${px}`} keys={`Super+Shift+${modifier}code:21`} onPress={press(`Super+Shift+${modifier}code:21`)} />,
      ])}
      <Shortcut keys="Super+R" onPress={press("Super+R")} />
      {/* Omarchy gives Super+Comma to notifications: the strip takes its windows in and out with the brackets. */}
      <Shortcut keys="Super+bracketleft" onPress={press("Super+bracketleft")} />
      <Shortcut keys="Super+bracketright" onPress={press("Super+bracketright")} />
      <Shortcut keys="Super+Tab" onPress={press("Super+Tab")} />
      <Shortcut keys="Super+Shift+Tab" onPress={press("Super+Shift+Tab")} />
      <Shortcut keys="Super+Ctrl+Tab" onPress={press("Super+Ctrl+Tab")} />
      <Shortcut keys="Super+S" onPress={press("Super+S")} />
      <Shortcut keys="Super+Alt+S" onPress={press("Super+Alt+S")} />
      {canvasOn && <Shortcut keys="Super+0" onPress={press("Super+0:canvas")} />}
      <Shortcut keys="Super+P" onPress={press("Super+P")} />

      {numbers.map((number) => [
        // On the canvas Super+0 shows everything on it instead.
        number === 10 && canvasOn ? null : <Shortcut key={`go-${number}`} keys={`Super+${numberKey(number)}`} onPress={press(`Super+${numberKey(number)}`)} />,
        <Shortcut key={`send-${number}`} keys={`Super+Shift+${numberKey(number)}`} onPress={press(`Super+Shift+${numberKey(number)}`)} />,
        <Shortcut key={`send-silently-${number}`} keys={`Super+Shift+Alt+${numberKey(number)}`} onPress={press(`Super+Shift+Alt+${numberKey(number)}`)} />,
      ])}
      {arrows.map((key) => [
        <Shortcut key={`focus-${key}`} keys={`Super+${key}`} onPress={press(`Super+${key}`)} />,
        <Shortcut key={`move-${key}`} keys={`Super+Shift+${key}`} onPress={press(`Super+Shift+${key}`)} />,
      ])}
    </>
  );
});

/**
 * Escape: a selection on the canvas is let go first, with the paper out too; then what is open over the desktop
 * closes; with nothing open Escape is the focused window's. Only this is drawn again as things open and close.
 */
function EscapeKey({ press, marking }: { press: Press; marking: boolean }) {
  const over = useSurfaceIs((surface) => (surface === null ? null : surface.kind === "paper" ? "paper" : "other"));
  if (marking) return <Shortcut keys="Escape" onPress={cancelGrouping} />;
  if (!over) return null;
  return <Shortcut keys="Escape" onPress={press(over === "paper" ? "escape:paper" : "escape:overlay")} />;
}

/** BOX drawn in by BY on every side: a tile's window inside its border, which floating draws around it. */
function inset(box: Rectangle, by: number): Rectangle {
  return { x: box.x + by, y: box.y + by, width: box.width - 2 * by, height: box.height - 2 * by };
}

/** A box of SIZE centered in AREA, as large as fits. */
function centered(area: Rectangle, size: { width: number; height: number }): Rectangle {
  const width = Math.round(Math.min(size.width, area.width));
  const height = Math.round(Math.min(size.height, area.height));
  return { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height };
}
