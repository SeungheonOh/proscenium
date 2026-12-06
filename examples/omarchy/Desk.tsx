/**
 * The desk: Omarchy's numbered workspaces.
 *
 * Every workspace is a screen-sized room that tiles its windows as Hyprland
 * does, or scrolls them as niri does, and one of them fills the screen: this
 * is Omarchy as it always was. Going to another workspace slides to it. The
 * rooms, their tiling and the keys' sense of direction are Metaworld's
 * (../meta), unchanged; this file is how Omarchy draws them. The one workspace
 * that is not like the others, the canvas, is Canvas.tsx.
 */

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  Camera,
  dwindle,
  focus,
  Group,
  Image,
  instant,
  masterStack,
  moveCamera,
  Rect,
  scale,
  Text,
  Window,
  type Animation,
  type Rectangle,
  type StageDragEvent,
} from "proscenium";
import type { HyprAction, HyprState } from "../hypr/state.js";
import { workspaceWindows } from "../hypr/tiling.js";
import { boxAt, type Direction } from "../lib/geometry.js";
import { moved, roomCamera, roomGap, type Size } from "../meta/geometry.js";
import { MetaProvider, useMeta } from "../meta/MetaProvider.js";
import { hyprWorkspace, type World } from "../meta/worlds.js";
import { workspaceFocus } from "../niri/model.js";
import type { NiriAction } from "../niri/state.js";
import logoPath from "./assets/logo.svg?url";
import { CanvasProvider, canvasZoom, useCanvas } from "./Canvas.js";
import { config } from "./config.js";
import { cancelGrouping, shownBoxes } from "./Grouping.js";
import { Ground } from "./Ground.js";
import { followView, fullscreenOf, layoutOf, nextLayout, scrollLayout, stripOf, useSetLayout, type Layout } from "./layouts.js";
import { useSession } from "./session.js";
import { chosenEffects, effectSpeed, shaderError, windowEffects } from "./effects.js";
import { flightAt, useLook } from "./style.js";

const assets = dirname(logoPath);

/** A theme's wallpaper, if scripts/fetch-omarchy has fetched it. */
function wallpaperOf(theme: string): string | null {
  for (const suffix of [".webp", ".jpg", ".png"]) {
    const path = join(assets, "backgrounds", theme + suffix);
    if (existsSync(path)) return path;
  }
  return null;
}

/** Workspaces to a row where the desk lays them out. */
const columns = 3;

/** Where workspace INDEX (from 0) sits: a grid, so going to the next one slides sideways, a row on down. */
export function gridSpot(index: number, size: Size): { x: number; y: number } {
  const gap = roomGap(size);
  return { x: (index % columns) * (size.width + gap), y: Math.floor(index / columns) * (size.height + gap) };
}

export interface WorkspaceInfo {
  /** The room's id, for `go`. */
  id: number;
  /** 1 upward, in the order the bar shows them. */
  number: number;
  /** How many windows are on it. */
  windows: number;
  /** Whether it fills the screen. */
  active: boolean;
}

export interface Workspaces {
  list: readonly WorkspaceInfo[];
  /** Whether the screen shows the canvas instead of a numbered workspace. */
  canvas: boolean;
  /** Goes to workspace NUMBER, making workspaces up to it if there are fewer. */
  go: (number: number) => void;
  /** Goes BY workspaces on from the one on screen, round again past the ends. */
  step: (by: number) => void;
  /** Out to the canvas, or back to the workspace last on screen. */
  toggleCanvas: () => void;
  /** The focused window's title, or null. */
  title: string | null;
  /** How the workspace with the keyboard arranges its windows; null with none, and on the canvas. */
  layout: Layout | null;
  /** Converts the workspace with the keyboard to the next layout, live. */
  cycleLayout: () => void;
  /** Whether the workspace on screen shows a window fullscreen: the bar steps aside for it. */
  fullscreen: boolean;
  /** The tiled windows of the workspace on screen, in the order a phone pages them; and the focused window. */
  pages: readonly number[];
  focused: number | null;
  /** The id of workspace NUMBER, making the next one if NUMBER is past the last; null further out. */
  ensure: (number: number) => number | null;
}

/** What the bar and the keys need to know about workspaces. */
export function useWorkspaces(): Workspaces {
  const meta = useMeta();
  const canvas = useCanvas();
  const { activeRoom, keyRoom, focused, windows, size } = meta;
  const { rooms } = canvas;
  const list = rooms.map((room, index) => ({
    id: room.id,
    number: index + 1,
    windows: meta.windowsOf(room.id).length,
    active: room.id === activeRoom,
  }));
  const setLayout = useSetLayout();
  const world = keyRoom !== null && keyRoom !== canvas.room ? meta.worldOf(keyRoom) : null;
  const shown = activeRoom !== null && !canvas.on ? meta.worldOf(activeRoom) : null;
  const screenFull = shown !== null ? fullscreenOf(shown) : null;
  const pages = shown ? pagesOf(shown, meta.present) : [];

  function ensure(number: number): number | null {
    const room = rooms[number - 1];
    if (room) return room.id;
    // Past the last workspace only the next one appears, in the next place of the grid: numbers never skip.
    if (number < 1 || number > rooms.length + 1) return null;
    const spot = gridSpot(rooms.length, size);
    return meta.addRoom(spot.x, spot.y);
  }

  function go(number: number) {
    const room = ensure(number);
    if (room !== null) meta.enter(room);
  }

  return {
    pages,
    focused,
    list,
    canvas: canvas.on,
    ensure,
    go,
    step(by) {
      const at = list.findIndex((each) => each.active);
      if (at < 0 || list.length < 2) return;
      go(((((at + by) % list.length) + list.length) % list.length) + 1);
    },
    toggleCanvas: canvas.toggle,
    title: focused !== null ? (windows.get(focused)?.title ?? null) : null,
    layout: world ? layoutOf(world) : null,
    cycleLayout() {
      if (keyRoom !== null && world) setLayout(keyRoom, nextLayout(layoutOf(world)));
    },
    fullscreen: screenFull !== null && meta.present.has(screenFull),
  };
}

/** The windows a phone pages through: the tiles in order, or for a strip each column's shown window. */
function pagesOf(world: World, present: ReadonlySet<number>): number[] {
  if (world.kind === "hypr") {
    return workspaceWindows(world.state, hyprWorkspace, present).filter((id) => !world.state.floating[id]);
  }
  const strip = stripOf(world);
  return (strip?.columns ?? []).map((column) => column.tiles[column.active]!.window).filter((id) => present.has(id));
}

/** Makes the first workspaces and shows the first one, once; and re-lays them when the screen's size changes. */
function Arrange() {
  const meta = useMeta();
  const { rooms } = useCanvas();
  const { state, size, dispatch, focusOutput } = meta;
  const laidOut = useRef<string | null>(null);

  useEffect(() => {
    if (!focusOutput) return;
    const key = `${size.width}x${size.height}`;
    const fresh = state.rooms.length === 1 && state.nextRoom === 2 && state.entered[focusOutput.name] === undefined;
    if (fresh) {
      for (let index = 1; index < config.workspaces; index++) {
        dispatch({ type: "addRoom", ...gridSpot(index, size), size });
      }
      dispatch({ type: "enter", output: focusOutput.name, room: state.rooms[0]!.id });
    } else if (laidOut.current !== key) {
      // Rooms are the screen's size; a new size (a phone took over) would leave them overlapping or far apart.
      // Each room is first set aside, far out, so none is pushed off the grid by one that has yet to move.
      const far = 1e6;
      const misplaced = rooms.some((room, index) => {
        const spot = gridSpot(index, size);
        return room.x !== spot.x || room.y !== spot.y;
      });
      if (misplaced) {
        rooms.forEach((room, index) => {
          const spot = gridSpot(index, size);
          dispatch({ type: "placeRoom", room: room.id, x: spot.x + far, y: spot.y + far, size });
        });
        rooms.forEach((room, index) => dispatch({ type: "placeRoom", room: room.id, ...gridSpot(index, size), size }));
      }
    }
    laidOut.current = key;
  }, [size.width, size.height, focusOutput?.name]);

  // Workspaces past the first few go once they are empty and off screen, so the numbers do not fill with empties.
  const shownRooms = meta.outputs.map((output) => meta.enteredRoom(output));
  const emptyKey = rooms
    .slice(config.workspaces)
    .filter(({ id }) => meta.windowsOf(id).length === 0 && !shownRooms.includes(id))
    .map(({ id }) => id)
    .join();
  useEffect(() => {
    if (!emptyKey) return;
    // The last made of them first, so the numbers of the others do not change twice.
    for (const room of emptyKey.split(",").map(Number).reverse()) dispatch({ type: "removeRoom", room });
  }, [emptyKey]);
  return null;
}

/** Workspaces and the canvas, their state and their keys' sense of direction, for everything below. */
export function Desk({ children }: { children: ReactNode }) {
  return (
    <MetaProvider>
      <CanvasProvider>
        <Arrange />
        {children}
      </CanvasProvider>
    </MetaProvider>
  );
}

/**
 * The camera, and the ground under everything. On a workspace the camera holds
 * it at 100%; on the canvas it starts from the view the canvas was left with
 * and then pans and zooms freely.
 */
export function DeskCamera() {
  const meta = useMeta();
  const look = useLook();
  const canvas = useCanvas();
  const { size, outputs, enteredRoom, rectOf } = meta;
  const output = outputs[0];
  const room = output ? enteredRoom(output) : null;
  const onCanvas = canvas.on;
  const rect = room === null || room === canvas.room ? null : rectOf(room);
  const { offset } = canvas;
  const starting = useRef(true);

  useEffect(() => {
    if (!output) return;
    const first = starting.current;
    starting.current = false;
    if (rect) moveCamera(roomCamera({ ...rect, x: rect.x + offset.x, y: rect.y + offset.y }, output), { output: output.name });
    // A reload of the world finds the canvas as it was looked at: nothing flies.
    else if (onCanvas) moveCamera(canvas.entering(), { output: output.name, transition: first ? instant : undefined });
  }, [room, onCanvas, rect?.x, rect?.y, offset.x, offset.y, size.width, size.height, output?.width, output?.height]);

  if (!output) return null;
  return (
    <>
      <Camera output={output.name} minZoom={canvasZoom.min} maxZoom={canvasZoom.max} transition={flightAt(look, effectSpeed(config))} />
      <Ground canvas={onCanvas} onPointerDown={() => cancelGrouping()} />
    </>
  );
}

/**
 * A workspace's wallpaper: the theme's picture, or without one the Omarchy mark
 * on the theme's background, as Omarchy draws for a theme that ships none. On a
 * theme change the new picture fades in over the last, which stays whole under
 * it, so nothing of the background shows through on the way, and it waits for
 * the picture to be read, so it starts from nothing and not part of the way in.
 * NAME tells the workspaces' pictures apart, so each carries on as it was across
 * a reload.
 */
const Wallpaper = memo(function Wallpaper({ name, width, height, radius }: { name: string; width: number; height: number; radius: number }) {
  const { theme } = useSession();
  const look = useLook();
  const src = useMemo(() => wallpaperOf(theme.id), [theme.id]);
  const shown = useRef(src);
  const under = useRef<string | null>(null);
  if (shown.current !== src) {
    under.current = shown.current;
    shown.current = src;
  }
  // The picture that is read and may show. One that never reports is shown all the same.
  const [ready, setReady] = useState(src);
  useEffect(() => {
    if (!src || ready === src) return;
    const timer = setTimeout(() => setReady(src), 500);
    return () => clearTimeout(timer);
  }, [src, ready]);
  const mark = Math.round(Math.min(width, height) * 0.22);
  const picture = { fit: "cover", width, height, radius, transition: { opacity: look.motion.theme } } as const;
  return (
    <Group interactive={false}>
      <Rect width={width} height={height} radius={radius} fill={look.color.background} transition={{ fill: look.motion.theme }} />
      {under.current && src ? (
        <Image key={`under:${under.current}`} layoutId={`wallpaper:${name}:${under.current}`} src={under.current} {...picture} />
      ) : null}
      {src ? (
        <Image
          key={`over:${src}`}
          layoutId={`wallpaper:${name}:${src}`}
          src={src}
          {...picture}
          opacity={ready === src ? 1 : 0}
          onLoad={() => setReady(src)}
          initial={{ opacity: 0 }}
          exit={{ opacity: 0 }}
        />
      ) : (
        <Text
          key="mark"
          x={0}
          y={(height - mark * 1.2) / 2}
          width={width}
          align="center"
          font="omarchy"
          size={mark}
          color={look.color.accent}
          transition={{ color: look.motion.theme }}
        >
          {""}
        </Text>
      )}
    </Group>
  );
});

/**
 * A window pushed against an edge leans that way by a few pixels and back:
 * less than the gap, so no strip of wallpaper opens beside it.
 */
function bump([dx, dy]: Direction, key: number): Animation {
  const path = (distance: number) => [0, distance * 4, distance * -1, 0];
  return { ...(dx ? { x: path(dx) } : { y: path(dy) }), composite: "add", duration: 0.28, ease: "ease-out", key };
}

/** The pointer on the canvas, as it last moved over a window: where a dragged window was picked up. */
const pointer = { x: 0, y: 0 };

/** Where each scrolling workspace's view is along its strip, as it last drew: for the bar's position cue. */
export const stripViews = new Map<number, { view: number; total: number; span: number }>();
/** When windows last moved: a window gliding in under a still pointer does not take focus. */
let movedAt = 0;

/**
 * Something over the windows went away, so the pointer finds itself in the window that was
 * under it without having moved: that window does not take focus for it.
 */
export function restPointer(): void {
  movedAt = performance.now();
}

interface TileProps {
  id: number;
  /** Where the window showed elsewhere, in this workspace's terms, when it was just sent here. */
  from: Rectangle | null;
  phone: boolean;
  box: Rectangle;
  floating: boolean;
  fullscreen: boolean;
  focused: boolean;
  /** Out of sight: a column of a strip past its workspace's edge while windows travel in. */
  hidden: boolean;
  /** Whether its workspace is in sight: the one on screen, or the one being slid away from. */
  shown: boolean;
  /** Whether it comes or goes with the canvas, fading as the camera moves, rather than sliding in or out of sight. */
  fading: boolean;
  /** Whether its workspace fills the screen: focus follows the mouse there. */
  entered: boolean;
  nudge: ReturnType<typeof bump> | null;
  onDragStart: (event: StageDragEvent) => void;
  onDrop: (event: StageDragEvent) => void;
  onResize: (box: Rectangle) => void;
  onFullscreen: (value: boolean) => void;
  onActivate: () => void;
}

/**
 * A window as Hyprland on Omarchy shows it: square, a two-pixel border in the
 * accent when focused, no shadow (Omarchy turns them off), popping in from 87%.
 * Tiled, floating, in a strip or fullscreen, it is the same node, so a change
 * of layout moves it rather than drawing it anew.
 */
const Tile = memo(function Tile(props: TileProps) {
  const { id, box, floating, fullscreen, focused, hidden, shown, entered, nudge } = props;
  // On a phone a tiled window fills the screen between the bar and the dock: no gap, corners or border.
  const bleed = props.phone && !floating && entered;
  const look = useLook();
  const { color } = look;
  // A new tile fades in a moment late, once the tiles making room for it have mostly cleared its box,
  // so it reads as one surface rather than showing them through it as they shrink.
  const [fresh, setFresh] = useState(!floating);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 500);
    return () => clearTimeout(timer);
  }, []);
  const fadeAfter = useMemo(() => ({ ...look.motion.fade, delay: 0.11 }), [look]);
  // How it comes and goes: popped, or through a shader (effects.ts), which starts as the tiles making room clear its box.
  const chosen = chosenEffects(config);
  const speed = effectSpeed(config);
  const fx = useMemo(() => windowEffects(look, chosen.open, chosen.close, config.border, 0.02, speed), [look, chosen.open, chosen.close, config.border, speed]);
  // A window that came through a shader gets its blur as the shader ends, eased; from then on its blur moves at once.
  const [settling, setSettling] = useState(fx.settle !== null && !props.from);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), fx.settled * 1000);
    return () => clearTimeout(timer);
  }, []);
  const { notify } = useSession();
  return (
    <Window
      window={id}
      {...box}
      radius={fullscreen || bleed ? 0 : look.radius}
      tiled={!floating}
      fullscreen={fullscreen}
      movable={!fullscreen}
      resizable={floating}
      interactive={shown}
      opacity={hidden || !shown ? 0 : 1}
      border={{ width: fullscreen || bleed ? 0 : config.border, color: focused ? color.activeBorder : color.inactiveBorder }}
      blur={config.blur}
      // A new window starts at its own box, only fading and scaling; one sent from elsewhere starts
      // where it showed there, whole, and travels.
      initial={props.from ? { ...props.from, opacity: 1, transform: scale(1) } : { ...box, ...fx.initial }}
      shaders={fx.shaders}
      exit={fx.exit}
      transition={{
        default: look.motion.window,
        // To and from the canvas the windows are there before the wallpaper comes and after it has gone, so
        // it never shows bare through them.
        // Otherwise it comes and goes out of sight, at once.
        opacity: fresh ? (fx.appear ?? fadeAfter) : props.fading ? (shown ? look.motion.quick : look.motion.camera) : instant,
        border: look.motion.theme,
        ...fx.transition,
        ...(settling && fx.settle ? { blur: fx.settle } : null),
      }}
      animate={nudge}
      // A shader written in the config that does not compile: the window is then drawn plain.
      onError={({ message }) => notify({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
      onPointerEnter={({ worldX, worldY }) => {
        pointer.x = worldX;
        pointer.y = worldY;
        // Focus follows the mouse into a window, but not when the window glides in under a still pointer.
        if (entered && !focused && performance.now() - movedAt > 450) focus(id);
      }}
      onPointerMove={({ worldX, worldY }) => {
        pointer.x = worldX;
        pointer.y = worldY;
        if (entered && !focused) focus(id);
      }}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDrop}
      onResizeEnd={({ x, y, width, height }) => props.onResize({ x, y, width, height })}
      onFullscreenRequest={({ value }) => props.onFullscreen(Boolean(value))}
      onActivateRequest={props.onActivate}
    />
  );
});

interface RoomProps {
  room: number;
  /** Whether it is in sight: the workspace on screen, or the one being slid away from. Never on the canvas. */
  shown: boolean;
  /** Whether it comes or goes with the canvas: it then fades as the camera moves. */
  fading: boolean;
}

/** Hyprland's tiling of STATE's windows in AREA, with Omarchy's gaps; a narrow screen pages one window at a time. */
function tile(state: HyprState, area: Rectangle, present: ReadonlySet<number>, focused: number | null): Map<number, Rectangle> {
  const boxes = new Map<number, Rectangle>();
  const windows = workspaceWindows(state, hyprWorkspace, present);
  const tiled = windows.filter((id) => !state.floating[id]);
  if (area.width < 720 && tiled.length > 0) {
    // A phone: every window gets the whole screen, edge to edge as a phone app, side by side, the focused one in view.
    const outer = 0;
    const shown = Math.max(0, tiled.indexOf(focused ?? -1) === -1 ? tiled.length - 1 : tiled.indexOf(focused!));
    tiled.forEach((id, index) => {
      boxes.set(id, {
        x: area.x + outer + (index - shown) * area.width,
        y: area.y + outer,
        width: area.width - 2 * outer,
        height: area.height - 2 * outer,
      });
    });
  } else {
    const layout = state.layouts[hyprWorkspace] === "master" ? masterStack : dwindle;
    const outer = config.gapsOut;
    for (const { key, ...box } of layout(tiled, area, { gap: config.gapsIn * 2, outer })) boxes.set(key, box);
  }
  for (const id of windows) {
    const box = state.floating[id];
    if (box) boxes.set(id, box);
  }
  return boxes;
}

/** One workspace: its wallpaper and its windows, tiled or on a strip. */
const Room = memo(function Room({ room, shown, fading }: RoomProps) {
  const meta = useMeta();
  const look = useLook();
  const session = useSession();
  const { offset } = useCanvas();
  const { size, area, env, outputs, present, focused, bumped, keyRoom, windows: infos } = meta;
  const { rectOf, enteredRoom, worldOf, windowsOf, act, reveal } = meta;
  const [lifted, setLifted] = useState<number | null>(null);
  const dragStart = useRef({ x: 0, y: 0 });
  const grab = useRef({ x: 0, y: 0 });
  const view = useRef(0);
  const lastIndex = useRef(0);

  const rect = rectOf(room);
  // Where it is drawn in the world: the workspaces lie wherever the canvas was last looked at from.
  const origin = { x: rect.x + offset.x, y: rect.y + offset.y };
  const entered = outputs.some((output) => enteredRoom(output) === room);
  const world = worldOf(room);
  const strip = stripOf(world);
  const members = windowsOf(room);
  const membersKey = members.join();
  const full = fullscreenOf(world);
  const fullscreen = full !== null && members.includes(full) ? full : null;

  const hyprBoxes = useMemo(
    () => (world.kind === "hypr" ? tile(world.state, area, present, focused) : null),
    [world, area, present, focused, config.gapsIn, config.gapsOut],
  );
  let scroll: ReturnType<typeof scrollLayout> | null = null;
  if (world.kind === "niri") {
    view.current = followView(scrollLayout(strip, area, env, 0), view.current);
    scroll = scrollLayout(strip, area, env, view.current);
    stripViews.set(room, { view: view.current, total: scroll.total, span: scroll.span });
  } else stripViews.delete(room);
  const boxes = new Map(scroll?.boxes ?? hyprBoxes ?? []);
  if (fullscreen !== null) boxes.set(fullscreen, { x: 0, y: 0, ...size });
  const isFloating = (id: number) =>
    world.kind === "hypr" ? Boolean(world.state.floating[id]) : Boolean(strip?.floating.some((each) => each.window === id));
  // Where each window sent here from another workspace, or from the canvas, was showing, in this
  // workspace's terms: it starts there.
  const arrived = useRef(new Set<number>());
  const cameFrom = new Map<number, Rectangle>();
  for (const id of members) {
    const was = shownBoxes.get(id);
    if (was && !arrived.current.has(id)) cameFrom.set(id, { ...was, x: was.x - origin.x, y: was.y - origin.y });
  }
  for (const [id, box] of boxes) shownBoxes.set(id, { ...box, x: origin.x + box.x, y: origin.y + box.y });
  const boxesKey = [...boxes].map(([id, box]) => `${id}:${box.x}:${box.y}:${box.width}:${box.height}`).join();
  useEffect(() => {
    movedAt = performance.now();
  }, [boxesKey]);

  const hyprAct = (action: HyprAction) => act(room, { kind: "hypr", action });
  const niriAct = (action: NiriAction) => act(room, { kind: "niri", action });

  // A strip's focus is its own: it focuses what it activates, and activates what is focused, as niri does.
  const desired = strip ? workspaceFocus(strip) : null;
  useEffect(() => {
    if (keyRoom === room && desired !== null && desired !== focused) focus(desired);
  }, [desired]);
  useEffect(() => {
    if (strip && focused !== null && members.includes(focused) && focused !== desired) {
      niriAct({ type: "activate", window: focused });
    }
  }, [focused]);

  const [arriving, setArriving] = useState(0);
  // While windows sent here travel in from outside, a strip lets go of its clip.
  useEffect(() => {
    const fresh = members.some((id) => !arrived.current.has(id));
    arrived.current = new Set(members);
    if (!fresh) return;
    setArriving((count) => count + 1);
    const timer = setTimeout(() => setArriving((count) => count - 1), 520);
    return () => clearTimeout(timer);
  }, [membersKey]);

  // A new window on a workspace showing one fullscreen takes the screen back from it, as on Hyprland.
  const known = useRef(new Set(members));
  useEffect(() => {
    const fresh = members.filter((id) => !known.current.has(id) && infos.get(id)?.parent == null);
    known.current = new Set(members);
    if (fullscreen === null || !fresh.some((id) => id !== fullscreen)) return;
    if (world.kind === "hypr") hyprAct({ type: "fullscreen", window: null });
    else niriAct({ type: "fullscreen", window: fullscreen, value: false });
  }, [membersKey]);

  // On screen, a closed window passes the keyboard to the next one, as Hyprland does.
  const tiledOrder = world.kind === "hypr" ? workspaceWindows(world.state, hyprWorkspace, present) : [];
  const orderKey = tiledOrder.join();
  useEffect(() => {
    if (!entered || session.surface || world.kind !== "hypr") return;
    if (focused !== null) {
      const index = tiledOrder.indexOf(focused);
      if (index >= 0) lastIndex.current = index;
      return;
    }
    const next = fullscreen ?? tiledOrder[Math.min(lastIndex.current, tiledOrder.length - 1)];
    if (next !== undefined) focus(next);
  }, [focused, orderKey, entered, session.surface]);

  // The order follows the keyboard a moment late: a closed window loses the keyboard just before it goes,
  // and so it burns away over its neighbours and not under them.
  const [raised, setRaised] = useState(focused);
  useEffect(() => {
    const timer = setTimeout(() => setRaised(focused), 150);
    return () => clearTimeout(timer);
  }, [focused]);
  if (world.kind === "deck") return null;

  const windows = [...boxes.keys()].sort(
    (a, b) =>
      Number(a === fullscreen) - Number(b === fullscreen) ||
      Number(isFloating(a)) - Number(isFloating(b)) ||
      Number(a === raised) - Number(b === raised) ||
      Number(a === lifted) - Number(b === lifted),
  );

  function lift(id: number, box: Rectangle, { x, y, grabX, grabY }: StageDragEvent) {
    dragStart.current = { x, y };
    // Where the pointer took hold: the compositor's word for it, or where the pointer last moved over a window.
    grab.current = {
      x: Math.min(Math.max(grabX ?? pointer.x - origin.x - box.x, 0), box.width),
      y: Math.min(Math.max(grabY ?? pointer.y - origin.y - box.y, 0), box.height),
    };
    setLifted(id);
  }

  function drop(id: number, box: Rectangle, { x, y }: StageDragEvent) {
    setLifted(null);
    if (!moved(dragStart.current, { x, y })) return;
    if (isFloating(id)) {
      if (world.kind === "hypr") hyprAct({ type: "float", window: id, box: { ...box, x, y } });
      else niriAct({ type: "placeFloating", window: id, x, y });
      return;
    }
    // A tile let go of over another swaps with it.
    const tiles = new Map(windows.filter((other) => !isFloating(other) && other !== fullscreen).map((other) => [other, boxes.get(other)!]));
    const other = boxAt(tiles, x + grab.current.x, y + grab.current.y, id);
    if (other === null) return;
    if (world.kind === "hypr") {
      hyprAct({ type: "swap", first: id, second: other });
      return;
    }
    // On a strip a window alone in its column moves its column to where it was let go.
    const columns = strip?.columns ?? [];
    const from = columns.findIndex((column) => column.tiles.some((each) => each.window === id));
    const to = columns.findIndex((column) => column.tiles.some((each) => each.window === other));
    if (from < 0 || to < 0 || columns[from]!.tiles.length > 1) return;
    niriAct({ type: "activate", window: id });
    for (let step = 0; step < Math.abs(to - from); step++) niriAct({ type: "moveColumn", to: to > from ? "right" : "left" });
  }

  // A strip (or a phone's pages) is clipped to its workspace, except while windows sent here are still travelling in.
  const clipped = arriving === 0 && (scroll !== null || area.width < 720);
  return (
    <Group
      // Named, so a workspace carries on as it is across a reload and does not fade in again.
      layoutId={`workspace:${room}`}
      x={rect.x}
      y={rect.y}
      transition={{ default: look.motion.window }}
    >
      <Group
        width={rect.width}
        height={rect.height}
        clip
        interactive={false}
        opacity={shown ? 1 : 0}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ opacity: fading ? (shown ? look.motion.camera : look.motion.quick) : instant }}
      >
        <Wallpaper name={String(room)} width={rect.width} height={rect.height} radius={0} />
      </Group>
      <Group width={rect.width} height={rect.height} clip={clipped}>
        {windows.map((id) => {
          const box = boxes.get(id)!;
          const outside = box.x + box.width <= 0 || box.x >= rect.width || box.x < 0 || box.x + box.width > rect.width;
          return (
            <Tile
              key={id}
              id={id}
              box={box}
              floating={isFloating(id)}
              fullscreen={id === fullscreen}
              focused={id === focused}
              // Columns that end off the workspace stay unseen while the clip is let go.
              hidden={scroll !== null && arriving > 0 && !isFloating(id) && outside}
              shown={shown}
              fading={fading}
              entered={entered}
              from={cameFrom.get(id) ?? null}
              phone={area.width < 720}
              nudge={bumped?.window === id ? bump(bumped.direction, bumped.count) : null}
              onDragStart={(event) => lift(id, box, event)}
              onDrop={(event) => drop(id, box, event)}
              onResize={(resized) =>
                world.kind === "hypr"
                  ? hyprAct({ type: "float", window: id, box: resized })
                  : niriAct({ type: "placeFloating", window: id, ...resized })
              }
              onFullscreen={(value) =>
                world.kind === "hypr"
                  ? hyprAct({ type: "fullscreen", window: value ? id : null })
                  : niriAct({ type: "fullscreen", window: id, value })
              }
              onActivate={() => reveal(id)}
            />
          );
        })}
      </Group>
    </Group>
  );
});

/** How long a workspace slid away from, or the fade to and from the canvas, stays in play: the camera's flight and a little. */
const settleTime = 600;

/**
 * Every numbered workspace, drawn where the canvas was last looked at from.
 * Only the one on screen is in sight, and for the length of a slide the one
 * slid away from; with the canvas on screen none is.
 */
export function DeskRooms() {
  const { rooms, room: canvasRoom, on, offset } = useCanvas();
  const { activeRoom } = useMeta();
  // What the screen last came to rest on. Until it catches up, the screen is on its way from there: a
  // workspace slid away from stays in sight until it is out of it, and a change to or from the canvas fades.
  // It is only ever set from the timer. Set while rendering, React at times dropped the change in the next
  // render (with a switch effect playing, every time), and the workspace being left vanished as it slid.
  const [settled, setSettled] = useState(activeRoom);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(activeRoom), settleTime);
    return () => clearTimeout(timer);
  }, [activeRoom]);
  const moving = settled !== activeRoom;
  const fading = moving && (settled === canvasRoom || activeRoom === canvasRoom);
  const leaving = moving && !fading ? settled : null;
  return (
    <Group x={offset.x} y={offset.y}>
      {rooms.map((room) => (
        <Room key={room.id} room={room.id} shown={!on && (room.id === activeRoom || room.id === leaving)} fading={fading} />
      ))}
    </Group>
  );
}
