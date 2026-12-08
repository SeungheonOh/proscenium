/**
 * The canvas: one special workspace without edges, where Omarchy keeps its
 * scratchpad. Super+S goes out to it and back; Super+Alt+S sends the focused
 * window there. Its windows float where they are put, at their own sizes, all
 * live, and the view pans and zooms over them freely: drag the ground, pinch,
 * or Super+scroll. Super+drag moves a window, or from the ground marks windows
 * (Grouping.tsx), which then move together or become a workspace of their own.
 *
 * The numbered workspaces are not on it. The canvas is one more room of the
 * meta world, left out of the numbers, and the workspaces are drawn wherever
 * the canvas was last looked at from, so going in and out is a change of zoom
 * in place rather than a flight between two far places.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  focus,
  getCamera,
  Group,
  instant,
  Mirror,
  moveCamera,
  Rect,
  scale,
  Screen,
  Text,
  translate,
  tween,
  useCamera,
  usePersistentState,
  useWindow,
  Window,
  type OutputInfo,
  type Rectangle,
} from "proscenium";
import { union } from "../lib/geometry.js";
import type { Room } from "../meta/geometry.js";
import { useMeta } from "../meta/MetaProvider.js";
import { config } from "./config.js";
import { cancelGrouping, holdOffer, offerMarked, selectedNow, shownBoxes, useSelected } from "./Grouping.js";
import { createStore } from "./system/store.js";
import { canvasGround, pulseGround } from "./Ground.js";
import { useSession, useSurfaceIs } from "./session.js";
import { chosenEffects, effectSpeed, shaderError, windowEffects } from "./effects.js";
import { Marked } from "./shaders.js";
import { cameraNow, canvasFades, restingPlace } from "./Transitions.js";
import { alpha, useLook } from "./style.js";

/** How far out and in the canvas zooms. */
export const canvasZoom = { min: 0.1, max: 1 };

/** Where the canvas's room sits in the meta world: far from the workspaces' grid, so it never pushes one aside. */
const away = -1e6;

/** The zoom the canvas is first looked at with: a step back from a workspace's 100%. */
const firstZoom = 0.6;

/** Room left between a new window and the ones already lying there. */
const clearance = 32;

/** A way of looking at the canvas: the point at the middle of the screen, and the zoom. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** A window on the canvas: its box there, and how high it lies (later ones over earlier ones). */
export interface Placed extends Rectangle {
  order: number;
}

interface Kept {
  /** The canvas's room; null until it is made. */
  room: number | null;
  /** The workspace last on screen: where Super+S goes back to. */
  back: number | null;
  /** Where the canvas was looked at from when it was last left. */
  view: View | null;
  /** How far the workspaces are drawn from their own places: under the view the canvas was left at. */
  offset: { x: number; y: number };
}

export interface Canvas {
  /** The canvas's room in the meta world; null until it is made. */
  room: number | null;
  /** Whether the canvas is on screen. */
  on: boolean;
  /** The numbered workspaces: every room but the canvas, in the order of their numbers. */
  rooms: readonly Room[];
  /** How far the workspaces are drawn from their own places. */
  offset: { x: number; y: number };
  /** Where each window of the canvas lies. */
  boxes: ReadonlyMap<number, Placed>;
  /** Out to the canvas, or back to the workspace last on screen. */
  toggle: () => void;
  /** Sends WINDOW to the canvas; one already there goes back to the workspace last on screen. */
  send: (window: number) => void;
  /** Puts windows of the canvas at new boxes, on top of the others. */
  place: (boxes: Iterable<readonly [number, Rectangle]>) => void;
  /** Gives WINDOW of the canvas the size its client settled on, where it lies, at its height among the others. */
  fit: (window: number, width: number, height: number) => void;
  /**
   * The next window to open on the canvas is put down with its top left corner AT, or as near as is clear,
   * rather than in the middle of the view: for one opened about something lying there.
   */
  expect: (at: { x: number; y: number }) => void;
  /** The view the canvas comes on screen with: the one it was left with. */
  entering: () => View;
  /** Brings every window of the canvas into view, and what lies in ALSO with them: boxes on the canvas. */
  showAll: (also?: readonly Rectangle[]) => void;
  /** Flies to WINDOW, as large as it gets up to 100%. */
  flyTo: (window: number) => void;
  /** Moves where the workspaces are drawn by DX and DY: so one moved in the grid by as much stays where it is seen. */
  shift: (dx: number, dy: number) => void;
  /** Pans, at the zoom there is, just far enough that WINDOW is in view. */
  bringIntoView: (window: number) => void;
}

const CanvasContext = createContext<Canvas | null>(null);

export function useCanvas(): Canvas {
  const value = useContext(CanvasContext);
  if (!value) throw new Error("useCanvas must be used inside <CanvasProvider>.");
  return value;
}

function touches(a: Rectangle, b: Rectangle, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/**
 * A box of SIZE near AT that touches none of OTHERS: the nearest of the places
 * half a window apart, so windows put down one after another gather around
 * where the view is without covering each other.
 */
function freeSpot(at: { x: number; y: number }, size: { width: number; height: number }, others: readonly Rectangle[]): Rectangle {
  const step = { x: (size.width + clearance) / 2, y: (size.height + clearance) / 2 };
  const boxAt = (column: number, row: number) => ({
    x: Math.round(at.x + column * step.x - size.width / 2),
    y: Math.round(at.y + row * step.y - size.height / 2),
    ...size,
  });
  const free = (box: Rectangle) => others.every((other) => !touches(box, other, clearance));
  let best = { column: 0, row: 0 };
  let nearest = Infinity;
  for (let column = -8; column <= 8; column++) {
    for (let row = -8; row <= 8; row++) {
      // Beside before below: screens are wider than tall.
      const distance = Math.hypot(column * step.x, row * step.y * 2.4);
      if (distance < nearest && free(boxAt(column, row))) {
        best = { column, row };
        nearest = distance;
      }
    }
  }
  // Windows differ in size, so that place may stand off from its neighbours: it closes up towards AT
  // as far as it stays clear.
  let closest = boxAt(best.column, best.row);
  for (let part = 31; part > 0; part--) {
    const box = boxAt((best.column * part) / 32, (best.row * part) / 32);
    if (!free(box)) break;
    closest = box;
  }
  return closest;
}

/** The size a window takes on the canvas: SHOWN's, its size where it came from, within about half a screen. */
function sizeOnCanvas(shown: Rectangle | undefined, screen: { width: number; height: number }): { width: number; height: number } {
  // A phone's screen is no measure for a window: there a window keeps a size that still reads.
  const most = { width: Math.max(screen.width * 0.5, Math.min(640, screen.width * 0.9)), height: Math.max(screen.height * 0.56, Math.min(440, screen.height * 0.7)) };
  if (!shown) return { width: Math.round(most.width * 0.9), height: Math.round(most.height * 0.9) };
  return { width: Math.round(Math.min(shown.width, most.width)), height: Math.round(Math.min(shown.height, most.height)) };
}

/** The camera that shows BOXES on OUTPUT with ground around them, clear of the bar; never closer than 100%. */
function viewOf(boxes: readonly Rectangle[], output: OutputInfo, top: number): View | null {
  const all = union([...boxes]);
  if (!all) return null;
  const zoom = Math.min(output.width / (all.width * 1.14), (output.height - top) / (all.height * 1.14), canvasZoom.max);
  return { x: all.x + all.width / 2, y: all.y + all.height / 2 - top / 2 / zoom, zoom: Math.max(zoom, canvasZoom.min) };
}

/** Where on screen the bar's canvas button is: what is sent to the canvas flies there. The bar sets it. */
export const canvasButton = { x: 0, y: 0 };

interface Departure extends Rectangle {
  window: number;
  count: number;
}

const departureStore = createStore<{ departures: readonly Departure[]; landed: number }>({
  departures: [],
  landed: 0,
});
let departed = 0;

function depart(leaving: Omit<Departure, "count">) {
  const count = ++departed;
  departureStore.update((prev) => ({
    ...prev,
    departures: [...prev.departures.filter((each) => each.window !== leaving.window), { ...leaving, count }],
  }));
  setTimeout(() => {
    departureStore.update((prev) => ({
      departures: prev.departures.filter((each) => each.count !== count),
      landed: prev.landed + 1,
    }));
  }, departSeconds * 1000);
}

const departSeconds = 0.44;
/** Away slowly, then quick, and slowing into the button: it is seen to land. */
const departFlight = tween(departSeconds, [0.5, 0, 0.2, 1]);
/** How small it is as it lands: about the button's own size. */
const departSmall = 0.035;

/** How many windows have landed in the canvas's button since the shell loaded: the bar lights the button at each. */
export function useLanded(): number {
  return departureStore.useStore().landed;
}

/**
 * A window sent to the canvas from a workspace, as it goes: its picture leaves where it stood and shrinks
 * into the canvas's button in the bar, so it is seen where it went. The window itself is on the canvas already.
 */
export function SentToCanvas() {
  const leaving = departureStore.useStore().departures;
  const look = useLook();
  return (
    <Screen>
      {leaving.map(({ window, count, x, y, width, height }) => (
        <Group
          key={count}
          x={x}
          y={y}
          width={width}
          height={height}
          originX={0}
          originY={0}
          interactive={false}
          transform={[translate(canvasButton.x - (width * departSmall) / 2 - x, canvasButton.y - (height * departSmall) / 2 - y), scale(departSmall)]}
          initial={{ transform: [translate(0, 0), scale(1)] }}
          exit={{ opacity: 0 }}
          transition={{ default: departFlight, opacity: look.motion.quick }}
        >
          {/* Solid behind it: a see-through terminal's picture alone would be lost over the windows it crosses. */}
          <Rect width={width} height={height} radius={look.radius} fill={look.color.background} border={{ width: 2, color: look.color.accent }} />
          <Mirror window={window} width={width} height={height} radius={look.radius} />
        </Group>
      ))}
    </Screen>
  );
}

/** The canvas for everything below: which room it is, what lies on it and how it is looked at. */
export function CanvasProvider({ children }: { children: ReactNode }) {
  const meta = useMeta();
  const look = useLook();
  const { state, activeRoom, primaryOutput, outputs, focusOutput, focused, size, rectOf, enter, dispatch, addRoom, windowsOf } = meta;
  const [kept, setKept] = usePersistentState<Kept>("omarchy.canvas", { room: null, back: null, view: null, offset: { x: 0, y: 0 } });
  const [placed, setPlaced] = usePersistentState<[number, Placed][]>("omarchy.canvas.windows", []);
  const room = kept.room !== null && state.rooms.some((each) => each.id === kept.room) ? kept.room : null;
  const on = room !== null && activeRoom === room;
  const rooms = useMemo(() => state.rooms.filter((each) => each.id !== room), [state.rooms, room]);
  const output = primaryOutput ?? outputs[0];

  // The canvas's room is made once, after the first workspaces: it is never one of the numbers.
  const making = useRef(false);
  const settled = focusOutput !== undefined && state.entered[focusOutput.name] !== undefined;
  useEffect(() => {
    if (room !== null) making.current = false;
    else if (settled && !making.current) {
      making.current = true;
      const made = addRoom(away, away);
      setKept((before) => ({ ...before, room: made }));
    }
  }, [room, settled]);

  // Going from the canvas into a workspace remembers the view, and puts the workspaces under it: read as this
  // renders, before the workspaces draw, so the one entered is already there for the camera to close in on.
  // Where the camera is, and how fast it goes, is the changes' own word (Transitions.tsx), not where it is headed:
  // a canvas still coming on screen is left from the picture it shows.
  const was = useRef<number | null | undefined>(undefined);
  const arrived = useRef(0);
  const view = useRef(kept.view);
  const offset = useRef(kept.offset);
  const back = useRef(kept.back);
  if (was.current !== activeRoom) {
    const here = room !== null && was.current === room && activeRoom !== null ? cameraNow() : null;
    if (here && activeRoom !== null) {
      const rect = rectOf(activeRoom);
      // A view still on its way out to the canvas is not one to come back to.
      if (!here.flying) view.current = here.view;
      // Back to the workspace it came from before it got there, that one is still where it was: the camera turns back to it.
      if (!(here.flying && activeRoom === back.current)) {
        // Otherwise the one entered is put where the camera comes to rest, so the camera only closes in on it.
        const rest = restingPlace(here.view, here.velocity);
        offset.current = { x: Math.round(rest.x - rect.x - rect.width / 2), y: Math.round(rest.y - rect.y - rect.height / 2) };
      }
    }
    if (activeRoom === room) arrived.current = performance.now();
    else if (activeRoom !== null) back.current = activeRoom;
    was.current = activeRoom;
  }
  useEffect(() => {
    setKept((before) => ({ ...before, back: back.current, view: view.current, offset: offset.current }));
  }, [activeRoom]);

  const boxes = useMemo(() => new Map(placed), [placed]);
  const members = room === null ? [] : windowsOf(room);
  const membersKey = members.join();
  const membersRef = useRef(members);
  membersRef.current = members;

  /** The view the canvas was left with, which it comes back on screen with. */
  function remembered(): View {
    if (view.current) return view.current;
    // Never looked at yet: it opens where the workspace on screen is drawn, from a step back.
    const from = activeRoom !== null && activeRoom !== room ? activeRoom : (back.current ?? rooms[0]?.id);
    const rect = from !== undefined ? rectOf(from) : { x: 0, y: 0, ...size };
    return { x: rect.x + offset.current.x + rect.width / 2, y: rect.y + offset.current.y + rect.height / 2, zoom: firstZoom };
  }

  /** Where the canvas is looked at from now, or will be when it comes on screen. */
  function looking(): View {
    const camera = on && output ? getCamera(output.name) : undefined;
    return camera ? { x: camera.x, y: camera.y, zoom: camera.zoom } : remembered();
  }

  /** Pans, at the zoom there is, just far enough that BOX is in view. */
  function show(box: Rectangle) {
    const camera = on && output ? getCamera(output.name) : undefined;
    if (!camera || !output) return;
    const half = { x: output.width / 2 / camera.zoom, y: output.height / 2 / camera.zoom };
    const top = look.barHeight / camera.zoom;
    const seen = box.x >= camera.x - half.x && box.x + box.width <= camera.x + half.x && box.y >= camera.y - half.y + top && box.y + box.height <= camera.y + half.y;
    if (!seen) moveCamera({ x: box.x + box.width / 2, y: box.y + box.height / 2 - top / 2, zoom: camera.zoom }, { output: output.name });
  }

  // A window that comes to the canvas without a place (opened out there) is put down near the middle of the
  // view, or where one was expected; places of windows that are gone are forgotten.
  const expected = useRef<{ x: number; y: number; until: number } | null>(null);
  useEffect(() => {
    if (room === null || state.instance === null) return;
    const here = new Set(members);
    const fresh = members.filter((id) => !boxes.has(id));
    if (fresh.length === 0 && placed.every(([id]) => here.has(id))) return;
    const next = placed.filter(([id]) => here.has(id));
    for (const id of fresh) {
      const fits = sizeOnCanvas(undefined, size);
      const corner = expected.current && performance.now() < expected.current.until ? expected.current : null;
      expected.current = null;
      const at = corner ? { x: corner.x + fits.width / 2, y: corner.y + fits.height / 2 } : looking();
      const box = freeSpot(at, fits, next.map(([, each]) => each));
      next.push([id, { ...box, order: Math.max(0, ...next.map(([, each]) => each.order)) + 1 }]);
      show(box);
      // Opened out here, it takes the keyboard, as a window opened in a workspace does.
      if (on) focus(id);
    }
    setPlaced(next);
  }, [membersKey, room, state.instance]);

  const toggle = useCallback(() => {
    if (room === null) return;
    const home = rooms.find((each) => each.id === back.current)?.id ?? rooms[0]?.id;
    if (!on) enter(room);
    else if (home !== undefined) enter(home);
  }, [room, rooms, on, enter]);

  const send = useCallback(
    (window: number) => {
      if (room === null) return;
      const from = state.roomOf[window];
      if (from === room) {
        const home = rooms.find((each) => each.id === back.current)?.id ?? rooms[0]?.id;
        if (home !== undefined) dispatch({ type: "move", window, room: home });
        return;
      }
      const at = looking();
      // The canvas opens on what was just sent to it.
      view.current ??= at;
      setPlaced((before) => {
        const others = before.filter(([id]) => id !== window);
        const box = freeSpot(at, sizeOnCanvas(shownBoxes.get(window), size), others.map(([, each]) => each));
        return [...others, [window, { ...box, order: Math.max(0, ...others.map(([, each]) => each.order)) + 1 }]];
      });
      // Sent from a workspace on screen, it is seen leaving for the canvas's button in the bar; with motion off it is just gone.
      const showed = shownBoxes.get(window);
      if (!on && !look.reduced && showed && from === activeRoom && from !== null && from !== undefined) {
        const home = rectOf(from);
        depart({ window, x: showed.x - home.x - offset.current.x, y: showed.y - home.y - offset.current.y, width: showed.width, height: showed.height });
      }
      dispatch({ type: "move", window, room });
      // The workspace it left gives the keyboard to the window beside it.
      if (focused === window) focus(null);
    },
    [room, state.roomOf, rooms, on, look.reduced, activeRoom, rectOf, dispatch, focused, size, output],
  );

  const place = useCallback((moved: Iterable<readonly [number, Rectangle]>) => {
    setPlaced((before) => {
      const next = new Map(before);
      let top = Math.max(0, ...before.map(([, each]) => each.order));
      for (const [id, box] of moved) next.set(id, { x: Math.round(box.x), y: Math.round(box.y), width: box.width, height: box.height, order: ++top });
      return [...next];
    });
  }, []);

  const fit = useCallback((window: number, width: number, height: number) => {
    setPlaced((before) => before.map(([id, box]) => (id === window ? [id, { ...box, width, height }] : [id, box])));
  }, []);

  const expect = useCallback((at: { x: number; y: number }) => {
    // A window that takes longer than this to open was not that one.
    expected.current = { ...at, until: performance.now() + 8000 };
  }, []);

  const showAll = useCallback(
    (also: readonly Rectangle[] = []) => {
      const windows = membersRef.current.map((id) => boxes.get(id)).filter((box) => box !== undefined);
      const all = output ? viewOf([...windows, ...also], output, look.barHeight) : null;
      if (all && output) moveCamera(all, { output: output.name });
    },
    [boxes, output, look.barHeight],
  );

  const flyTo = useCallback(
    (window: number) => {
      const box = boxes.get(window);
      const close = box && output ? viewOf([box], output, look.barHeight) : null;
      if (close && output) moveCamera(close, { output: output.name });
    },
    [boxes, output, look.barHeight],
  );

  const bringIntoView = useCallback(
    (window: number) => {
      const box = boxes.get(window);
      if (box) show(box);
    },
    [boxes, output, look.barHeight],
  );

  const shift = useCallback((dx: number, dy: number) => {
    offset.current = { x: offset.current.x + dx, y: offset.current.y + dy };
    setKept((before) => ({ ...before, offset: offset.current }));
  }, []);

  const value = useMemo<Canvas>(
    () => ({
      room,
      on,
      rooms,
      offset: offset.current,
      boxes,
      toggle,
      send,
      place,
      fit,
      expect,
      entering: remembered,
      showAll,
      flyTo,
      bringIntoView,
      shift,
    }),
    [room, on, rooms, boxes, toggle, send, place, fit, expect, showAll, flyTo, bringIntoView, shift],
  );
  return (
    <CanvasContext.Provider value={value}>
      {on && output && (
        <ViewKeeper
          output={output.name}
          onSettle={(settled) => {
            // A view still on its way out to the canvas is not one to keep.
            if (performance.now() - arrived.current < 600) return;
            view.current = settled;
            setKept((before) => ({ ...before, view: settled }));
          }}
        />
      )}
      {children}
    </CanvasContext.Provider>
  );
}

/**
 * Tells ONSETTLE how the canvas is looked at each time the view comes to rest, so a reload of the world,
 * or coming back from a workspace, finds it as it was left. It follows the camera here, alone.
 */
function ViewKeeper({ output, onSettle }: { output: string; onSettle: (view: View) => void }) {
  const camera = useCamera(output);
  useEffect(() => {
    if (!camera) return;
    const timer = setTimeout(() => onSettle({ x: camera.x, y: camera.y, zoom: camera.zoom }), 400);
    return () => clearTimeout(timer);
  }, [camera?.x, camera?.y, camera?.zoom]);
  return null;
}

/** How long a floating window's box keeps its size before the size its client draws at rest is taken as its own. */
const ownSizeWait = 200;
/** How far, at most, a client may keep from the size it was given for its box to follow it: a terminal's whole cells. */
const ownSizeSlack = 48;

/**
 * A floating window whose client settles on a size a little off its box's, as a terminal keeps to whole cells once it
 * is no longer tiled: the box takes the client's size, by its top left corner, as Hyprland's floating windows do, so
 * the frame is drawn at its own pixels in a border that fits it, rather than stretched to the box. Only once the box
 * has kept its size a moment, so a client still catching up with a new size is not taken at its old one.
 */
export function OwnSize({ id, box, onSize }: { id: number; box: Rectangle; onSize: (width: number, height: number) => void }) {
  const drawn = useWindow(id);
  const [width, height] = [drawn?.width ?? 0, drawn?.height ?? 0];
  const sized = `${box.width}x${box.height}`;
  const since = useRef({ sized, at: performance.now() });
  if (since.current.sized !== sized) since.current = { sized, at: performance.now() };
  const report = useRef(onSize);
  report.current = onSize;
  useEffect(() => {
    const off = Math.abs(width - box.width) + Math.abs(height - box.height);
    if (width <= 0 || height <= 0 || off === 0 || Math.abs(width - box.width) > ownSizeSlack || Math.abs(height - box.height) > ownSizeSlack) return;
    const timer = setTimeout(() => report.current(width, height), Math.max(since.current.at + ownSizeWait - performance.now(), 0) + 30);
    return () => clearTimeout(timer);
  }, [width, height, sized]);
  return null;
}

/**
 * One over the canvas's zoom, in half steps, for what must keep its width on
 * screen however far out the view is: it follows the camera here, alone, and
 * tells ONCHANGE only when the step changes, so a zoom redraws nothing else.
 */
function ZoomSteps({ output, onChange }: { output: string; onChange: (unzoom: number) => void }) {
  const zoom = useCamera(output)?.zoom ?? 1;
  const unzoom = Math.min(Math.max(Math.round(2 / zoom) / 2, 1), 8);
  useEffect(() => onChange(unzoom), [unzoom]);
  return null;
}

/**
 * The windows of the canvas, each where it was put: floating, live, a soft
 * shadow under it. One is moved with Super+drag and resized with the right
 * button, and marked windows move together. Away from the canvas none of them
 * shows or takes the pointer: one sent there sinks back as it goes.
 */
export function CanvasWindows() {
  const canvas = useCanvas();
  const look = useLook();
  const session = useSession();
  const selected = useSelected();
  const { focused, outputs, primaryOutput, windowsOf, reveal } = useMeta();
  const { room, on, boxes } = canvas;
  // Only on the canvas does what opens matter here.
  const anyOpen = useSurfaceIs((surface) => on && surface !== null);
  const [unzoom, setUnzoom] = useState(1);
  const [held, setHeld] = useState<number | null>(null);
  // The marked windows carried along with the one being moved: where each is now.
  const [along, setAlong] = useState<ReadonlyMap<number, Rectangle> | null>(null);
  const drag = useRef<{ from: Rectangle; others: ReadonlyMap<number, Rectangle> } | null>(null);
  // Where the window being moved is now: its mark follows it.
  const [heldAt, setHeldAt] = useState<{ x: number; y: number } | null>(null);
  const members = room === null ? [] : windowsOf(room).filter((id) => boxes.has(id));
  const membersKey = members.join();
  const chosen = chosenEffects(config);
  const speed = effectSpeed(config);
  const fx = useMemo(() => windowEffects(look, chosen.open, chosen.close, config.border, 0, speed), [look, chosen.open, chosen.close, config.border, speed]);
  const fades = canvasFades(look);

  // The canvas gives the keyboard back to the window that last had it there; with that one gone, to the top one.
  // Coming on screen it is given the keyboard by MetaProvider's enter, by the same rule: not twice, in a race.
  const last = useRef<number | null>(null);
  if (focused !== null && members.includes(focused)) last.current = focused;
  const wasOn = useRef(on);
  const arriving = useRef(false);
  useEffect(() => {
    if (wasOn.current !== on) arriving.current = on;
    wasOn.current = on;
    if (focused !== null && members.includes(focused)) arriving.current = false;
    if (!on || anyOpen || arriving.current || (focused !== null && members.includes(focused))) return;
    const next = last.current !== null && members.includes(last.current) ? last.current : members.toSorted((a, b) => boxes.get(b)!.order - boxes.get(a)!.order)[0];
    if (next !== undefined) focus(next);
  }, [on, focused, membersKey, anyOpen]);

  // A window sent here from a workspace starts where it showed there, and travels.
  const known = useRef(new Set(members));
  const cameFrom = new Map<number, Rectangle>();
  for (const id of members) {
    const was = shownBoxes.get(id);
    if (!known.current.has(id) && was) cameFrom.set(id, was);
  }
  useEffect(() => {
    known.current = new Set(members);
  }, [membersKey]);

  const boxOf = (id: number): Rectangle => along?.get(id) ?? boxes.get(id)!;
  for (const id of members) shownBoxes.set(id, boxOf(id));
  const output = primaryOutput ?? outputs[0];
  const empty = on && members.length === 0 && !anyOpen;

  return (
    <>
      {on && output && <ZoomSteps output={output.name} onChange={setUnzoom} />}
      {members
        .toSorted((a, b) => Number(a === held) - Number(b === held) || boxes.get(a)!.order - boxes.get(b)!.order)
        .map((id) => {
          const box = boxOf(id);
          const marked = selected.has(id);
          const from = cameFrom.get(id);
          // Carried along with the window being moved, it keeps exactly to it: no spring of its own.
          const carried = along?.has(id) ?? false;
          return (
            <Window
              key={id}
              window={id}
              {...box}
              movable
              resizable
              interactive={on}
              radius={look.radius}
              opacity={on ? 1 : 0}
              // Away from the canvas it has sunk back a little: it rises as the canvas comes on screen.
              transform={scale(on ? 1 : 0.94)}
              originX={0.5}
              originY={0.5}
              border={{ width: config.border * unzoom, color: marked ? look.color.accent : id === focused ? look.color.activeBorder : look.color.inactiveBorder }}
              shadow={{ color: look.color.shadow, blur: (held === id ? 48 : 30) * unzoom, y: (held === id ? 20 : 11) * unzoom }}
              blur={config.blur}
              // A new one comes through its shader, whole from the first frame, or pops in.
              initial={from ? { ...from, opacity: 1, transform: scale(1) } : fx.appear ? { shaders: fx.initial.shaders } : fx.initial}
              shaders={fx.shaders}
              exit={fx.exit}
              transition={{ default: look.motion.window, ...(carried ? { x: instant, y: instant } : null), opacity: on ? fades.canvasIn : fades.canvasOut, border: look.motion.quick, shadow: look.motion.quick, ...fx.transition }}
              onError={({ message }) => session.notify({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
              onPointerEnter={() => {
                // Focus follows the mouse, as in a workspace.
                if (on && id !== focused) focus(id);
              }}
              onDragStart={() => {
                setHeld(id);
                const marks = selectedNow();
                if (marks.has(id) && marks.size > 1) {
                  // The other marked windows come along; the offer waits until they are put down.
                  holdOffer();
                  drag.current = { from: box, others: new Map([...marks].filter((each) => each !== id && boxes.has(each)).map((each) => [each, boxes.get(each)!])) };
                } else {
                  if (marks.size > 0) cancelGrouping();
                  drag.current = null;
                }
              }}
              onDrag={({ x, y }) => {
                const carried = drag.current;
                if (!carried) return;
                setHeldAt({ x, y });
                setAlong(new Map([...carried.others].map(([each, at]) => [each, { ...at, x: at.x + x - carried.from.x, y: at.y + y - carried.from.y }])));
              }}
              onDragEnd={({ x, y }) => {
                const carried = drag.current;
                drag.current = null;
                setHeld(null);
                setHeldAt(null);
                setAlong(null);
                const moved: [number, Rectangle][] = [[id, { ...box, x, y }]];
                for (const [each, at] of carried?.others ?? []) moved.push([each, { ...at, x: at.x + x - carried!.from.x, y: at.y + y - carried!.from.y }]);
                canvas.place(moved);
                if (x !== box.x || y !== box.y) pulseGround(x + box.width / 2, y + box.height / 2);
                if (carried) offerMarked(new Map(moved));
              }}
              onResizeEnd={({ x, y, width, height }) => canvas.place([[id, { x, y, width, height }]])}
              onActivateRequest={() => reveal(id)}
            />
          );
        })}
      {/* At rest on the canvas, a window whose client keeps to a size of its own (whole cells) is given it. */}
      {on && held === null && members.map((id) => <OwnSize key={`size:${id}`} id={id} box={boxOf(id)} onSize={(width, height) => canvas.fit(id, width, height)} />)}
      {/* The marked windows, lights travelling around their edges. */}
      {on && members.filter((id) => selected.has(id)).map((id) => <Marked key={`marked:${id}`} box={id === held && heldAt ? { ...boxOf(id), ...heldAt } : boxOf(id)} moving={held !== null} />)}
      <Screen>
        {empty && output && <EmptyHint width={output.width} y={Math.round(output.height * 0.46)} />}
      </Screen>
    </>
  );
}

const emptyTitle = "The canvas is empty";
const emptyHint = "Super+Alt+S sends a window here · Super+Return opens one · Super+S goes back";

/**
 * What the empty canvas says, in the middle of the screen. It lies on a patch of the ground's own color, so the
 * dots, lit where the pointer goes, stop short of the words rather than running through them: the hint keeps its
 * contrast whatever lights up under it.
 */
function EmptyHint({ width, y }: { width: number; y: number }) {
  const look = useLook();
  // The font is monospaced: a letter advances six tenths of its size.
  const across = (text: string, size: number) => Math.ceil(text.length * size * 0.6);
  const padX = look.space.huge;
  const padY = look.space.xl;
  const hintY = Math.round(look.type.title * 2);
  const patchWidth = Math.max(across(emptyTitle, look.type.title), across(emptyHint, look.type.body)) + padX * 2;
  const patchHeight = hintY + Math.ceil(look.type.body * 1.5) + padY * 2;
  const x = Math.round((width - patchWidth) / 2);
  const feather = padY;
  return (
    <Group key="empty" x={x} y={y - padY} width={patchWidth} interactive={false} initial={{ opacity: 0 }} exit={{ opacity: 0 }} transition={{ opacity: look.motion.camera }}>
      {/* Feathered into the ground rather than cut out of it: the ground pans and its dots never line up with a hard
          edge, so the dots fade out toward the words over the patch's own margin instead. */}
      <Rect
        x={feather}
        y={feather}
        width={patchWidth - feather * 2}
        height={patchHeight - feather * 2}
        radius={feather}
        fill={alpha(canvasGround(look), 0.94)}
        shadow={{ color: alpha(canvasGround(look), 0.94), blur: feather * 2, spread: feather }}
        transition={{ fill: look.motion.theme, shadow: look.motion.theme }}
      />
      <Text y={padY} width={patchWidth} align="center" font={look.font} size={look.type.title} weight={700} color={look.color.bright} transition={{ color: look.motion.theme }}>
        {emptyTitle}
      </Text>
      <Text y={padY + hintY} width={patchWidth} align="center" font={look.font} size={look.type.body} color={look.color.dim} transition={{ color: look.motion.theme }}>
        {emptyHint}
      </Text>
    </Group>
  );
}
