/**
 * Omarchy's keys. `bindings` is the one list of them: the shortcuts are made
 * from it and the hotkeys list (Super+K) shows it, so the list cannot lie.
 */

import { useEffect, useRef } from "react";
import { close, crossfade, focus, GestureBinding, launch, PointerBinding, Shortcut, WheelBinding, type Rectangle } from "proscenium";
import { MediaKeys } from "../components/MediaKeys.js";
import type { HyprAction } from "../hypr/state.js";
import { directions, neighbour, type Direction } from "../lib/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import type { NiriAction } from "../niri/state.js";
import { config } from "./config.js";
import { useCanvas } from "./Canvas.js";
import { shoot, toggleCapture } from "./Capture.js";
import { useWorkspaces } from "./Desk.js";
import { cancelGrouping, useMarking } from "./Grouping.js";
import { stripOf } from "./layouts.js";
import { installed } from "./launcher/actions.js";
import { lockSession, useLocked } from "./Lock.js";
import { Osd } from "./Osd.js";
import { usePaperBoxes, usePaperEscape } from "./Paper.js";
import { useSession, type Surface } from "./session.js";
import { themeFade } from "./style.js";
import { floatingAppId, isTerminal, openTerminal, recolorTerminals } from "./terminal.js";
import { themes } from "./themes.js";

export interface Binding {
  keys: string;
  label: string;
  group: "Launch" | "Windows" | "Workspaces" | "Canvas" | "Shell";
}

/** Every key the shell binds, as the hotkeys list shows them. */
export const bindings: readonly Binding[] = [
  { keys: "Super+Return", label: "Terminal", group: "Launch" },
  { keys: "Super+Space", label: "Launch an application", group: "Launch" },
  { keys: "Super+Alt+Space", label: "Omarchy menu", group: "Launch" },
  { keys: "Super+Ctrl+V", label: "Clipboard history", group: "Launch" },
  { keys: "Super+Shift+B", label: "Browser", group: "Launch" },
  { keys: "Super+Shift+F", label: "Files", group: "Launch" },

  { keys: "Super+W", label: "Close window", group: "Windows" },
  { keys: "Super+Arrows", label: "Focus the window that way", group: "Windows" },
  { keys: "Super+Shift+Arrows", label: "Swap, or carry to the next workspace", group: "Windows" },
  { keys: "Super+F", label: "Fullscreen; on the canvas, fly to the window", group: "Windows" },
  { keys: "Super+T", label: "Float or tile", group: "Windows" },
  { keys: "Super+J", label: "Layout: dwindle, master or scroll", group: "Windows" },
  { keys: "Super+R", label: "Scroll: next column width", group: "Windows" },
  { keys: "Super+Comma", label: "Scroll: take the next window in", group: "Windows" },
  { keys: "Super+Period", label: "Scroll: push the last window out", group: "Windows" },
  { keys: "Super+Drag", label: "Move; right button resizes", group: "Windows" },

  { keys: "Super+1…9", label: "Go to workspace", group: "Workspaces" },
  { keys: "Super+Shift+1…9", label: "Send window to workspace", group: "Workspaces" },
  { keys: "Super+Tab", label: "Next workspace; Shift for the previous", group: "Workspaces" },
  { keys: "Super+Scroll", label: "Next or previous workspace", group: "Workspaces" },

  { keys: "Super+S", label: "Out to the canvas, and back", group: "Canvas" },
  { keys: "Super+Alt+S", label: "Send window to the canvas, or back from it", group: "Canvas" },
  { keys: "Drag / Super+Scroll", label: "Pan and zoom the canvas", group: "Canvas" },
  { keys: "Super+0", label: "Everything on the canvas in view", group: "Canvas" },
  { keys: "Super+Drag", label: "From the ground: select, to copy, send to Claude or group", group: "Canvas" },
  { keys: "Super+P", label: "Draw on the canvas, and put the paper away", group: "Canvas" },

  { keys: "Super+Ctrl+Shift+Space", label: "Themes", group: "Shell" },
  { keys: "Super+Ctrl+Space", label: "Next theme", group: "Shell" },
  { keys: "Super+K", label: "This list", group: "Shell" },
  { keys: "Super+Ctrl+L", label: "Lock", group: "Shell" },
  { keys: "Super+N", label: "Control center", group: "Shell" },
  { keys: "Print", label: "Picture of an area or a window; Shift+Print the screen", group: "Shell" },
  { keys: "Super+Print", label: "Record the screen, and stop", group: "Shell" },
  { keys: "Escape", label: "Close what is open", group: "Shell" },
];

const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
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
  const { theme, setTheme, toggle, surface } = session;
  const paperEscape = usePaperEscape();
  const paperBoxes = usePaperBoxes();
  const swipe = useRef({ dx: 0, dy: 0 });
  const canvas = useCanvas();
  const marking = useMarking();
  // On a numbered workspace; the canvas has keys and gestures of its own.
  const inRoom = activeRoom !== null && !canvas.on;
  const locked = useLocked();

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

  // Terminals asked to float (About, a quick command) open centered instead of tiled.
  const floated = useRef(new Set<number>());
  useEffect(() => {
    for (const [id, info] of windows) {
      if (info.appId !== floatingAppId || floated.current.has(id)) continue;
      const room = state.roomOf[id];
      if (room === undefined) continue;
      floated.current.add(id);
      const width = Math.min(meta.area.width - 80, 760);
      const height = Math.min(meta.area.height - 80, 470);
      const box = {
        x: meta.area.x + (meta.area.width - width) / 2,
        y: meta.area.y + (meta.area.height - height) / 2,
        width,
        height,
      };
      if (worldOf(room).kind === "niri") {
        act(room, { kind: "niri", action: { type: "toggleFloating", window: id } });
        act(room, { kind: "niri", action: { type: "placeFloating", window: id, ...box } });
      } else act(room, { kind: "hypr", action: { type: "float", window: id, box } });
    }
  }, [windows, state.roomOf]);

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
    const box = boxes.get(window);
    hypr(room, { type: "float", window, box: current.floating[window] || !box ? null : inset(box) });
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

  function nextTheme() {
    const index = themes.findIndex((each) => each.id === theme.id);
    setTheme(themes[(index + 1) % themes.length]!.id);
  }

  const open = (next: Surface) => () => toggle(next);
  // With something open over the desktop, keys for windows wait; keys for workspaces put it away and go.
  const windowKey = (action: () => void) => () => {
    if (!surface) action();
  };
  const workspaceKey = (action: () => void) => () => {
    if (surface) session.close();
    action();
  };
  /** Sends WINDOW to workspace NUMBER, making it if it is the next, and follows it there, as Omarchy does. */
  function send(window: number, number: number) {
    const room = workspaces.ensure(number);
    if (room === null || state.roomOf[window] === room) return;
    dispatch({ type: "move", window, room });
    enter(room);
    focus(window);
  }
  /** An action of the strip with the keyboard, if its workspace scrolls. */
  const onStrip = (action: NiriAction) => () => {
    if (keyRoom !== null && worldOf(keyRoom).kind === "niri") niri(keyRoom, action);
  };
  const order = (room: number) => canvas.rooms.findIndex((each) => each.id === room);

  // Locked, no key or binding of the shell reaches the desktop; the media keys still work, as under Omarchy's lock.
  if (locked) return <MediaKeys indicator={Osd} />;
  return (
    <>
      <MediaKeys indicator={Osd} />
      <Shortcut keys="Print" onPress={() => toggleCapture(session, "picture")} />
      <Shortcut keys="Shift+Print" onPress={() => void shoot(session, null)} />
      <Shortcut keys="Super+Print" onPress={() => toggleCapture(session, "recording")} />
      <Shortcut keys="Super+N" onPress={open({ kind: "center" })} />

      <PointerBinding button="right" modifiers="super" action="resize" />
      {inRoom ? (
        <>
          {/* On the canvas Super+drag from the ground draws a selection too (Grouping.tsx). */}
          <PointerBinding button="left" modifiers="super" action="move" />
          <GestureBinding
            gesture="pinch"
            fingers={2}
            onEnd={({ scale, cancelled }) => !cancelled && scale < pinchOut && workspaces.toggleCanvas()}
          />
          <WheelBinding
            modifiers="super"
            onWheel={({ delta }) => {
              const next = canvas.rooms[order(activeRoom) + Math.sign(delta)];
              if (next) enter(next.id);
            }}
          />
          <GestureBinding
            gesture="swipe"
            fingers={3}
            onBegin={() => (swipe.current = { dx: 0, dy: 0 })}
            onUpdate={({ dx, dy }) => {
              swipe.current.dx += dx;
              swipe.current.dy += dy;
            }}
            onEnd={({ cancelled }) => {
              const { dx, dy } = swipe.current;
              if (cancelled || Math.max(Math.abs(dx), Math.abs(dy)) < swipeThreshold) return;
              // Content follows the fingers: a swipe left brings in what is to the right.
              const direction: Direction = Math.abs(dx) > Math.abs(dy) ? [-Math.sign(dx), 0] : [0, -Math.sign(dy)];
              const here = roomBoxes(activeRoom);
              const next = focused !== null && here.has(focused) ? neighbour(here, focused, direction) : null;
              // On a phone windows page side by side, so a swipe goes to the next window first.
              if (meta.area.width < 720 && next !== null) focus(next);
              else {
                const room = roomToward(activeRoom, direction);
                if (room !== null) enter(room);
              }
            }}
          />
        </>
      ) : (
        <>
          <WheelBinding modifiers="super" action="zoom" />
          <GestureBinding gesture="pinch" fingers={2} action="zoom" />
          <GestureBinding gesture="swipe" fingers={3} action="pan" />
          <PointerBinding button="middle" action="pan" />
        </>
      )}

      <Shortcut keys="Super+Return" onPress={() => openTerminal(theme)} />
      <Shortcut keys="Super+Shift+B" onPress={() => launch([installed(config.browser)])} />
      <Shortcut keys="Super+Shift+F" onPress={() => launch([installed(config.files)])} />
      <Shortcut keys="Super+Space" onPress={open({ kind: "launcher", mode: "apps" })} />
      <Shortcut keys="Super+Alt+Space" onPress={open({ kind: "menu" })} />
      <Shortcut keys="Super+Ctrl+V" onPress={open({ kind: "launcher", mode: "clipboard" })} />
      <Shortcut keys="Super+Ctrl+Shift+Space" onPress={open({ kind: "launcher", mode: "themes" })} />
      <Shortcut keys="Super+Ctrl+Space" onPress={nextTheme} />
      <Shortcut keys="Super+K" onPress={open({ kind: "hotkeys" })} />
      <Shortcut keys="Super+Ctrl+L" onPress={lockSession} />
      {marking ? (
        // A selection on the canvas is let go first, with the paper out too; with none Escape is the focused window's.
        <Shortcut keys="Escape" onPress={cancelGrouping} />
      ) : surface ? (
        <Shortcut keys="Escape" onPress={surface.kind === "paper" ? paperEscape : session.close} />
      ) : null}

      <Shortcut keys="Super+W" onPress={windowKey(onFocused(close))} />
      <Shortcut keys="Super+F" onPress={windowKey(onFocused(toggleFullscreen))} />
      <Shortcut keys="Super+T" onPress={windowKey(onFocused(toggleFloating))} />
      <Shortcut keys="Super+J" onPress={windowKey(workspaces.cycleLayout)} />
      <Shortcut keys="Super+R" onPress={windowKey(onStrip({ type: "presetWidth", direction: 1 }))} />
      <Shortcut keys="Super+Comma" onPress={windowKey(onStrip({ type: "consume" }))} />
      <Shortcut keys="Super+Period" onPress={windowKey(onStrip({ type: "expel" }))} />
      <Shortcut keys="Super+Tab" onPress={workspaceKey(() => workspaces.step(1))} />
      <Shortcut keys="Super+Shift+Tab" onPress={workspaceKey(() => workspaces.step(-1))} />
      <Shortcut keys="Super+S" onPress={workspaceKey(workspaces.toggleCanvas)} />
      <Shortcut keys="Super+Alt+S" onPress={windowKey(onFocused(canvas.send))} />
      {canvas.on && <Shortcut keys="Super+0" onPress={windowKey(() => canvas.showAll(paperBoxes()))} />}
      <Shortcut
        keys="Super+P"
        onPress={() => {
          // The paper lies on the canvas: from a workspace, go out to it first.
          if (surface?.kind !== "paper" && !workspaces.canvas) workspaces.toggleCanvas();
          toggle({ kind: "paper" });
        }}
      />

      {numbers.map((number) => [
        <Shortcut key={`go-${number}`} keys={`Super+${number}`} onPress={workspaceKey(() => workspaces.go(number))} />,
        <Shortcut
          key={`send-${number}`}
          keys={`Super+Shift+${number}`}
          onPress={windowKey(onFocused((window) => send(window, number)))}
        />,
      ])}
      {arrows.map((key) => [key, directions[key]!] as const).map(([key, direction]) => [
        <Shortcut key={`focus-${key}`} keys={`Super+${key}`} onPress={windowKey(() => focusToward(direction))} />,
        <Shortcut
          key={`move-${key}`}
          keys={`Super+Shift+${key}`}
          onPress={windowKey(onFocused((window) => moveToward(window, direction)))}
        />,
      ])}
    </>
  );
}

/** A tile's box drawn in a little, for a window that leaves the tiling to float where it was. */
function inset(box: Rectangle): Rectangle {
  const by = 24;
  return { x: box.x + by, y: box.y + by, width: box.width - 2 * by, height: box.height - 2 * by };
}
