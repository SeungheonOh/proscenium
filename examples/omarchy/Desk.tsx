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

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Camera,
  focus,
  Group,
  Image,
  instant,
  Mirror,
  Rect,
  scale,
  Screen,
  Shortcut,
  Text,
  translate,
  tween,
  useFeature,
  useWindow,
  Window,
  type Animation,
  type Motion,
  type Rectangle,
  type StageDragEvent,
  type StageResizeEvent,
} from "proscenium";
import type { Edge } from "../hypr/dwindle.js";
import type { HyprAction, HyprState } from "../hypr/state.js";
import { tileWorkspace, workspaceWindows } from "../hypr/tiling.js";
import { boxAt, type Direction } from "../lib/geometry.js";
import { moved, roomGap, type Size } from "../meta/geometry.js";
import { MetaProvider, useMeta } from "../meta/MetaProvider.js";
import { minimizedRoom } from "../meta/state.js";
import { hyprWorkspace, reduceWorld, type World, type WorldAction } from "../meta/worlds.js";
import { workspaceFocus } from "../niri/model.js";
import type { NiriAction } from "../niri/state.js";
import { backgroundAfter, backgroundFailed, backgroundRead, backgroundsOf, currentLayers, subscribeLayers, wantBackground, wipe, wipeMotion, wipeSeconds } from "./backgrounds.js";
import { CanvasProvider, canvasZoom, OwnSize, useCanvas } from "./Canvas.js";
import { dockSlotOf, MinimizedContext, peekDock, type Minimized } from "./dockModel.js";
import { config } from "./config.js";
import { cancelGrouping, shownBoxes } from "./Grouping.js";
import { Ground } from "./Ground.js";
import { resolveRules, windowAlpha, windowRule } from "./rules.js";
import { followView, fullscreenOf, layoutOf, nextLayout, scrollLayout, stripOf, useSetLayout, type Layout } from "./layouts.js";
import { currentSurface, SurfaceWatch, useSession, type Surface } from "./session.js";
import { chosenEffects, effectSpeed, shaderError, windowEffects } from "./effects.js";
import { workspaceGoing } from "./shaders.js";
import { alpha, bezierAt, useLook } from "./style.js";
import { cameraRide, canvasFades, Changes, unsettledFor, useChange, workspaceMotion, type Going } from "./Transitions.js";
import { useLocked } from "./Lock.js";
import { isTerminal } from "./terminal.js";
import { Dividers, lineAt, linesOf, tileMinimum, type Line } from "./Resize.js";

/** A theme's backgrounds, in the order Omarchy offers them: the user's own, then the theme's (backgrounds.ts). */
function wallpaperOf(theme: string): readonly string[] {
  return backgroundsOf(theme);
}

/** Workspaces to a row where the desk lays them out. */
const columns = 3;

/**
 * Where workspace INDEX (from 0) sits: a grid, edge to edge, so going to the next one slides sideways, a row
 * on down, and the screen on the way is always some workspace.
 */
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
  /** Whether the screen shows it yet: a change under an effect shows the new one at the effect's height (Transitions.tsx). */
  onScreen: boolean;
}

export interface Workspaces {
  list: readonly WorkspaceInfo[];
  /** Whether the screen shows the canvas instead of a numbered workspace. */
  canvas: boolean;
  /** Goes to workspace NUMBER, making workspaces up to it if there are fewer. */
  go: (number: number) => void;
  /** Goes BY workspaces on from the one on screen, over those with windows, round again past the ends. */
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
  /** The id of workspace NUMBER (1 to 10), making the workspaces up to it if there are fewer. */
  ensure: (number: number) => number | null;
  /** Goes back to the workspace on screen before this one (Omarchy's former workspace). */
  former: () => void;
}

/** What the bar and the keys need to know about workspaces. */
export function useWorkspaces(): Workspaces {
  const meta = useMeta();
  const canvas = useCanvas();
  const { activeRoom, keyRoom, focused, windows, size } = meta;
  const { rooms } = canvas;
  const change = useChange();
  const list = rooms.map((room, index) => ({
    id: room.id,
    number: index + 1,
    windows: meta.windowsOf(room.id).length,
    active: room.id === activeRoom,
    onScreen: room.id === change.shown,
  }));
  const setLayout = useSetLayout();
  const world = keyRoom !== null && keyRoom !== canvas.room ? meta.worldOf(keyRoom) : null;
  const shown = activeRoom !== null && !canvas.on ? meta.worldOf(activeRoom) : null;
  const screenFull = shown !== null ? fullscreenOf(shown) : null;
  const pages = shown ? pagesOf(shown, meta.present) : [];

  function ensure(number: number): number | null {
    const room = rooms[number - 1];
    if (room) return room.id;
    // Past the last workspace the ones up to it appear, in the next places of the grid: numbers never skip.
    if (number < 1 || number > maxWorkspaces) return null;
    for (let index = rooms.length; index < number; index++) {
      meta.dispatch({ type: "addRoom", ...gridSpot(index, size), size });
    }
    return meta.state.nextRoom + (number - rooms.length - 1);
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
      // As Hyprland's m+1: the workspaces that exist there, those with windows and the one on screen.
      const stops = list.filter((each) => each.active || each.windows > 0);
      const at = stops.findIndex((each) => each.active);
      if (at < 0 || stops.length < 2) return;
      go(stops[(((at + by) % stops.length) + stops.length) % stops.length]!.number);
    },
    former() {
      const room = meta.state.previous;
      if (room != null && rooms.some((each) => each.id === room)) meta.enter(room);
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

/** Omarchy's workspaces 1 to 10, Super+1 to Super+0. */
const maxWorkspaces = 10;

/** The windows a phone pages through: the tiles in order, or for a strip each column's shown window. */
function pagesOf(world: World, present: ReadonlySet<number>): number[] {
  if (world.kind === "hypr") {
    return workspaceWindows(world.state, hyprWorkspace, present).filter((id) => !world.state.floating[id]);
  }
  const strip = stripOf(world);
  return (strip?.columns ?? []).map((column) => column.tiles[column.active]!.window).filter((id) => present.has(id));
}

/** Makes the first workspaces and shows the first one, once; and re-lays them when the screen's size or the set of them changes. */
function Arrange() {
  const meta = useMeta();
  const { rooms, shift } = useCanvas();
  const { state, size, dispatch, focusOutput } = meta;
  const laidOut = useRef<string | null>(null);
  const roomsKey = rooms.map((room) => room.id).join();

  useEffect(() => {
    if (!focusOutput) return;
    const key = `${size.width}x${size.height}`;
    const resized = laidOut.current?.split(":")[0] !== key;
    const fresh = state.rooms.length === 1 && state.nextRoom === 2 && state.entered[focusOutput.name] === undefined;
    if (fresh) {
      for (let index = 1; index < config.workspaces; index++) {
        dispatch({ type: "addRoom", ...gridSpot(index, size), size });
      }
      dispatch({ type: "enter", output: focusOutput.name, room: state.rooms[0]!.id });
    } else if (laidOut.current !== `${key}:${roomsKey}`) {
      // Rooms are the screen's size; a new size (a phone took over) would leave them overlapping or far apart,
      // and a session saved while they lay apart, with ground between them, finds them off the grid.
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
        // A workspace gone from among the others moves the later ones up the grid: the one on screen stays where it is seen.
        const shown = rooms.findIndex((room) => room.id === meta.activeRoom);
        const spot = gridSpot(shown, size);
        if (!resized && shown >= 0) shift(rooms[shown]!.x - spot.x, rooms[shown]!.y - spot.y);
      }
    }
    laidOut.current = `${key}:${roomsKey}`;
  }, [size.width, size.height, focusOutput?.name, roomsKey]);

  // Workspaces past the first few go once they are empty and off screen, so the numbers do not fill with empties:
  // the last ones, so that a workspace kept for its windows keeps its number, as on Hyprland.
  const shownRooms = meta.outputs.map((output) => meta.enteredRoom(output));
  const extra = rooms.slice(config.workspaces);
  const lastKept = extra.findLastIndex(({ id }) => meta.windowsOf(id).length > 0 || shownRooms.includes(id));
  const emptyKey = extra
    .slice(lastKept + 1)
    .map(({ id }) => id)
    .join();
  // Not while a change still shows one, as the camera leaves it: it would go black under the camera.
  const [settled, settle] = useState(0);
  useEffect(() => {
    if (!emptyKey) return;
    const wait = unsettledFor();
    if (wait > 0) {
      const timer = setTimeout(() => settle((count) => count + 1), wait);
      return () => clearTimeout(timer);
    }
    // The last made of them first, so the numbers of the others do not change twice.
    for (const room of emptyKey.split(",").map(Number).reverse()) dispatch({ type: "removeRoom", room });
  }, [emptyKey, settled]);
  return null;
}

/** Workspaces and the canvas, their state and their keys' sense of direction, for everything below. */
export function Desk({ children }: { children: ReactNode }) {
  return (
    // The workspaces lie edge to edge, so a slide is one surface going by, with no ground between them.
    <MetaProvider gap={0} tiling={{ gap: config.gapsIn * 2, outer: config.gapsOut }} rules={windowRule}>
      <CanvasProvider>
        <Arrange />
        <MinimizedWindows>
          <Changes>{children}</Changes>
        </MinimizedWindows>
      </CanvasProvider>
    </MetaProvider>
  );
}

/** How long a window takes to go down into the dock, minimized. */
const minimizeTime = 0.303;
/** Its fade on the way: whole for most of it, so it is seen to go down into the icon, gone as it gets there. */
const minimizeFade = tween(minimizeTime, [0.5, 0, 0.9, 0.55]);
/** Its way there: in and out, so it is still on its way as the dock comes out to take it, and lands softly. */
const minimizeWay = tween(minimizeTime, [0.32, 0, 0.24, 1]);
/** Coming back, it is whole again soon after it leaves the icon. */
const restoreFade = tween(minimizeTime * 0.6, [0.23, 1, 0.32, 1]);
/** How long a tucked dock stays out for a window going into it or coming back: the way, and a beat to see it land. */
const dockPeek = minimizeTime * 1000 + 650;
/** Windows coming back out of the dock, until they have arrived: they start there, unseen. */
const fromDock = new Set<number>();

/**
 * Where WINDOW, drawn in BOX, goes down to in the dock: its app's icon there (dockModel.ts), as a picture of it fitted
 * in the icon's square. With no dock to go to it shrinks into itself, rather than toward a dock that is not there.
 */
function dockBox(window: number, box: Rectangle): Rectangle {
  const slot = dockSlotOf(window);
  const into = slot ?? { x: box.x + box.width * 0.2, y: box.y + box.height * 0.2, width: box.width * 0.6, height: box.height * 0.6 };
  const fit = Math.min(into.width / Math.max(1, box.width), into.height / Math.max(1, box.height));
  const width = Math.max(1, Math.round(box.width * fit));
  const height = Math.max(1, Math.round(box.height * fit));
  return { x: Math.round(into.x + (into.width - width) / 2), y: Math.round(into.y + (into.height - height) / 2), width, height };
}

/** Brings the dock out for a window going into it (Keys.tsx's Super+M) or coming back out of it. */
export function peekForMinimize(): void {
  peekDock(dockPeek);
}

/**
 * The windows minimized to the dock (Super+M), for the dock to show and bring back (dockModel.ts). One comes
 * back to the workspace on screen, focused, as Omarchy's dock brings it back, rising out of the dock.
 */
function MinimizedWindows({ children }: { children: ReactNode }) {
  const meta = useMeta();
  const { offset } = useCanvas();
  const { state, present, dispatch, activeRoom, rectOf, size } = meta;
  const list = state.minimized ?? [];
  const key = list.map(({ window }) => window).filter((id) => present.has(id)).join();
  const value = useMemo<Minimized>(
    () => ({
      windows: key === "" ? [] : key.split(",").map(Number),
      restore: (window) => {
        if (state.roomOf[window] !== minimizedRoom) return;
        const room = activeRoom ?? state.current;
        const rect = rectOf(room);
        const box = dockBox(window, state.minimized?.find((each) => each.window === window)?.floating ?? { x: 0, y: 0, ...size });
        shownBoxes.set(window, { ...box, x: rect.x + offset.x + box.x, y: rect.y + offset.y + box.y });
        fromDock.add(window);
        peekForMinimize();
        dispatch({ type: "restore", window, room });
        setTimeout(() => focus(window), 0);
      },
    }),
    [key, state, activeRoom, rectOf, size, offset, dispatch],
  );
  return <MinimizedContext.Provider value={value}>{children}</MinimizedContext.Provider>;
}

/**
 * The camera, and the ground under everything. On a workspace the camera holds
 * it at 100%; on the canvas it starts from the view the canvas was left with
 * and then pans and zooms freely. Where it goes, and how, is the change under
 * way (Transitions.tsx): declared here, it moves in the same commit as what
 * comes into sight for it.
 */
export function DeskCamera() {
  const { outputs } = useMeta();
  const canvas = useCanvas();
  const { camera, transition } = useChange();
  const output = outputs[0];
  if (!output) return null;
  return (
    <>
      <Camera
        output={output.name}
        x={camera?.x}
        y={camera?.y}
        zoom={camera?.zoom}
        minZoom={canvasZoom.min}
        maxZoom={canvasZoom.max}
        transition={transition}
      />
      <Ground canvas={canvas.on} onPointerDown={() => cancelGrouping()} />
    </>
  );
}

/**
 * A workspace's wallpaper: the theme's background (backgrounds.ts), or without
 * one the Omarchy mark on the theme's background, as Omarchy draws for a theme
 * that ships none. Every workspace draws the same stack of pictures: a new one
 * opens over the last from a slanted line through the middle (`wipe`), once it
 * has been read, on all of them in the same frame, and what it covers goes only
 * once it is covered. The theme's next picture is read ahead, drawn a pixel
 * wide and wholly clear, so the next change has nothing to wait for. NAME tells
 * the workspaces' pictures apart, so each carries on as it was across a reload.
 */
const Wallpaper = memo(function Wallpaper({ name, width, height, radius }: { name: string; width: number; height: number; radius: number }) {
  const { theme, background } = useSession();
  const look = useLook();
  useEffect(() => wantBackground(background), [background]);
  const layers = useSyncExternalStore(subscribeLayers, currentLayers);
  const list = wallpaperOf(theme.id);
  // The next picture is read ahead only once a change has finished wiping in: its upload would drop frames mid-wipe.
  const [wiped, setWiped] = useState(true);
  useEffect(() => {
    setWiped(false);
    const timer = setTimeout(() => setWiped(true), wipeSeconds * 1000 + 100);
    return () => clearTimeout(timer);
  }, [background]);
  const ahead = list.length > 1 && wiped ? backgroundAfter(theme.id, background) : null;
  const mark = Math.round(Math.min(width, height) * 0.22);
  return (
    <Group interactive={false}>
      <Rect width={width} height={height} radius={radius} fill={look.color.background} transition={{ fill: look.motion.theme }} />
      {layers.map((layer, index) => (
        <Image
          key={layer.serial}
          layoutId={index === 0 ? `wallpaper:${name}:${layer.src}` : undefined}
          src={layer.src}
          fit="cover"
          width={width}
          height={height}
          radius={radius}
          shaders={[{ id: "wipe", shader: wipe, uniforms: { closed: layer.open ? 0 : 1 }, transition: wipeMotion }]}
          onLoad={() => backgroundRead(layer.src)}
          onError={() => backgroundFailed(layer.src)}
        />
      ))}
      {ahead && !layers.some((layer) => layer.src === ahead) && (
        <Image key={`ahead:${ahead}`} src={ahead} fit="cover" width={1} height={1} shaders={[{ id: "wipe", shader: wipe, uniforms: { closed: 1 } }]} />
      )}
      {!background && (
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
          {"\ue900"}
        </Text>
      )}
    </Group>
  );
});

/**
 * A window picked up with the pointer is drawn as a picture of itself in the hand: no larger than this, so the
 * place it would go shows beside it, and a little see-through.
 */
const liftedSize = 640;
const liftedAlpha = 0.92;
/** Picked up, it comes off its place quickly: small, lighter and over its shadow in this. */
const pickUp = config.reducedMotion ? instant : tween(0.14, [0.23, 1, 0.32, 1]);
/** Pixels the place a window picked up would go holds past where it changes (dropAt). */
const dropHold = 24;

/**
 * A window pushed against an edge leans that way by a few pixels and back:
 * less than the gap, so no strip of wallpaper opens beside it.
 */
function bump([dx, dy]: Direction, key: number): Animation {
  const path = (distance: number) => [0, distance * 4, distance * -1, 0];
  return { ...(dx ? { x: path(dx) } : { y: path(dy) }), composite: "add", duration: 0.28, ease: "ease-out", key };
}

/**
 * How a window says its effect shader did not compile: the session's notify, kept here by the workspaces, so a window
 * does not read the session and is not drawn again each time an overlay opens or closes.
 */
const notifyShader: { current: ReturnType<typeof useSession>["notify"] } = { current: () => undefined };

/** The pointer on the canvas, as it last moved over a window: where a dragged window was picked up. */
const pointer = { x: 0, y: 0 };

/** Where each scrolling workspace's view is along its strip, as it last drew: for the bar's position cue. */
export const stripViews = new Map<number, { view: number; total: number; span: number }>();
/** When windows last moved: a window gliding in under a still pointer does not take focus. */
let movedAt = 0;
/** Whether a line or a window is being dragged: focus does not follow the pointer meanwhile, as tiles slide under it. */
let pointerHeld = false;
/** Whether a tile is held in the hand: Super+Escape then puts it down rather than opening the system menu (Keys.tsx). */
let lifting: (() => void) | null = null;
export function liftingWindow(): boolean {
  return lifting !== null;
}
/** Puts down the tile held in the hand, back in its place. */
export function putDownLift(): void {
  lifting?.();
}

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
  /** Floating, but laid out by its box with the border inside, as tiles are: a strip's floating windows. */
  outer?: boolean;
  fullscreen: boolean;
  focused: boolean;
  /** Out of sight: a column of a strip past its workspace's edge while windows travel in. */
  hidden: boolean;
  /** Whether its workspace is in sight: the one on screen, or the one being slid away from. */
  shown: boolean;
  /** Whether it comes or goes with the canvas, fading as the camera moves, rather than sliding in or out of sight. */
  fading: boolean;
  /** Whether it takes the pointer: its workspace is the one on screen, not one passing by or a picture of one going. */
  live: boolean;
  /** Whether its workspace fills the screen: focus follows the mouse there. */
  entered: boolean;
  nudge: ReturnType<typeof bump> | null;
  /** Told it is fullscreen while it keeps its tile: Omarchy's tiled fullscreen. */
  clientFullscreen: boolean;
  /** How opaque it is drawn: below 1 for Omarchy's see-through windows (rules.ts). */
  alpha: number;
  /**
   * See-through by its own drawing (the shell's terminals, config.terminalOpacity): it is not told when it fills the
   * screen, as foot would turn opaque in one frame; it stays as see-through as it is tiled, floating or maximized.
   */
  ownAlpha: boolean;
  /** Its corners' radius, where a rule sets one; the look's otherwise. */
  radius: number | null;
  /** Drawn without a border, as a rule may say (picture-in-picture). */
  noBorder: boolean;
  /** Its touchpad scrolling, times this, as a rule may say (terminals); the input's own otherwise. */
  scrollTouchpad: number | null;
  /** Whether focus follows the mouse into it; a rule may say not (JetBrains, DaVinci Resolve). */
  followMouse: boolean;
  /** Going down into the dock, minimized: it shrinks there and fades. */
  minimizing?: boolean;
  /** Coming back out of the dock: it starts there unseen. */
  fromDock?: boolean;
  /** Sent to the workspace a slide flies to: it moves on the camera's motion, from where it showed (`from`). */
  ride: Motion | null;
  /** Under a fullscreen or maximized window: a see-through one shows the wallpaper behind it, not the tiles. */
  under?: boolean;
  /** Drawn over the workspaces as it is carried to its new place (`Carry`): unseen here until the copy has arrived. */
  carried?: boolean;
  /** Following a drag of its edges, or of a line beside it: it moves with the pointer, at once. */
  tracking: boolean;
  /** Picked up with Super and the left button: drawn a little smaller about where it was taken hold of (fractions of its box). */
  lifted: { x: number; y: number } | null;
  /** Just let go of: it grows back into its place on the windows' motion, in step with the tiles making room for it. */
  settling: boolean;
  /** How it resizes: by request, the world laying it out; natively; or not at all. And its band, for floating windows. */
  resizable: boolean | "request";
  resizeBorder: number;
  onDragStart: (event: StageDragEvent) => void;
  onDrag: (event: StageDragEvent) => void;
  onDrop: (event: StageDragEvent) => void;
  onResizeStart: (event: StageResizeEvent) => void;
  onResize: (event: StageResizeEvent) => void;
  onResizeEnd: (event: StageResizeEvent) => void;
  onFullscreen: (value: boolean) => void;
  onActivate: () => void;
  /** Floating and at rest: told the size its client settles on when that is not quite its box's (`OwnSize`). */
  onOwnSize?: ((width: number, height: number) => void) | null;
}

/**
 * A window as Hyprland on Omarchy shows it: square, a two-pixel border in the
 * accent when focused, no shadow (Omarchy turns them off), popping in from 87%.
 * Tiled, floating, in a strip or fullscreen, it is the same node, so a change
 * of layout moves it rather than drawing it anew.
 */
const Tile = memo(function Tile(props: TileProps) {
  const { id, floating, fullscreen, focused, hidden, shown, entered, nudge } = props;
  // On a phone a tiled window fills the screen between the bar and the dock: no gap, corners or border.
  const bleed = props.phone && !floating && entered;
  const look = useLook();
  const { color } = look;
  const borderWidth = fullscreen || bleed || props.noBorder ? 0 : config.border;
  // A tile's border is drawn inside its box, as Hyprland reserves it, so the gaps show whole: 10 px of wallpaper
  // between two borders and from the screen's edge. A floating window's border is around it, as there.
  const framed = (!floating || Boolean(props.outer)) && borderWidth > 0;
  const box = framed ? inset(props.box, borderWidth) : props.box;
  const from = props.from && framed ? inset(props.from, borderWidth) : props.from;
  // A new window pops in as Omarchy's does, scale and fade together, with no wait, while the tiles making room
  // move; or it comes through its shader.
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 500);
    return () => clearTimeout(timer);
  }, []);
  // At rest its opacity moves as it fades out on closing; coming into or going out of sight, it changes at once.
  const seen = !hidden && shown && !props.carried;
  // Backed while its edges are dragged and a moment after, until a slow client has caught up (frameFit "anchor").
  const [backed, setBacked] = useState(false);
  useEffect(() => {
    if (props.tracking && !floating) return setBacked(true);
    const timer = setTimeout(() => setBacked(false), 400);
    return () => clearTimeout(timer);
  }, [props.tracking]);
  // Coming into or going out of sight it changes at once, in the one frame the workspaces swap: for a moment after,
  // not just for the render that saw it, as a render right after (an effect's) reaches the compositor in the same
  // commit, and its fade would be what the change runs on.
  const sight = useRef({ seen, at: -Infinity });
  if (sight.current.seen !== seen) sight.current = { seen, at: performance.now() };
  const sightChanged = performance.now() - sight.current.at < sightHold;
  // Under a fullscreen or maximized window it goes once that has grown over it, and is back at once as that leaves.
  const under = Boolean(props.under);
  const leftUnder = useRef(-Infinity);
  const wasUnderRef = useRef(under);
  if (wasUnderRef.current && !under) leftUnder.current = performance.now();
  wasUnderRef.current = under;
  const wasUnder = performance.now() - leftUnder.current < sightHold;
  // Growing into room made for it, or arriving from another workspace at another size, a window shows its last frame
  // at its own size, held by its top left corner, until the client draws the new one; where the frame does not reach,
  // a see-through window would show bare wallpaper, a bright band at its edge. That part of its box shows the window's
  // own ground (`Beside`), on the box's own motion, until the client has drawn the size and that frame has faded in.
  const growth = useRef<{ from: Rectangle; at: number; until: number; count: number } | null>(null);
  const lastBox = useRef<Rectangle | null>(null);
  const was = lastBox.current;
  const boxMotion = props.tracking ? instant : props.minimizing ? minimizeWay : (props.ride ?? look.motion.window);
  if (!was) {
    lastBox.current = box;
    if (from && seen && !props.fromDock && (from.width !== box.width || from.height !== box.height)) {
      growth.current = { from, at: performance.now(), until: performance.now() + growthHold(boxMotion), count: 1 };
    }
  } else if (was.width !== box.width || was.height !== box.height) {
    lastBox.current = box;
    const still = !props.tracking && !props.lifted && !props.settling && !props.minimizing && !props.fromDock;
    // Changing size again on the way keeps the ground it has, which follows the box from where it is.
    growth.current =
      still && seen && !fresh
        ? {
            from: growth.current?.from ?? was,
            at: performance.now(),
            until: performance.now() + growthHold(boxMotion),
            count: (growth.current?.count ?? 0) + 1,
          }
        : null;
  } else lastBox.current = box;
  const [, setGrown] = useState(0);
  useEffect(() => {
    if (!growth.current) return;
    const timer = setTimeout(() => {
      growth.current = null;
      setGrown((count) => count + 1);
    }, growth.current.until - performance.now());
    return () => clearTimeout(timer);
  }, [growth.current?.count]);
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
  // Coming through a shader it comes out of nothing, see-through at first, as the tiles make room for it: under it, its
  // own ground is there from the first frame, so the room made shows no bare wallpaper; and goes as its blur comes.
  const [opened] = useState(() => (settling && seen ? openingGround(fx.settled) : null));
  return (
    <>
      {opened && settling && (
        <Rect
          {...box}
          radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
          fill={alpha(look.color.background, props.ownAlpha ? config.terminalOpacity : 1)}
          opacity={0}
          initial={{ opacity: props.alpha }}
          animate={withOpacity(opened, props.alpha)}
          interactive={false}
          transition={{ default: look.motion.window, opacity: instant, fill: look.motion.theme }}
        />
      )}
      <Window
        window={id}
        {...box}
        radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
        tiled={!floating}
        // Under a drag of its edges it keeps its own scale while the client catches up, rather than stretching its text;
        // and so a moment after, while a slow client still draws the size it was let go at.
        frameFit={props.tracking || backed ? "anchor" : "auto"}
        fullscreen={(fullscreen || props.clientFullscreen) && !props.ownAlpha}
        movable={!fullscreen}
        resizable={props.resizable}
        resizeBorder={props.resizeBorder > 0 ? props.resizeBorder : undefined}
        scrollTouchpad={props.scrollTouchpad ?? undefined}
        interactive={props.live}
        opacity={hidden || !shown || props.minimizing || props.carried || under ? 0 : props.lifted ? props.alpha * liftedAlpha : props.alpha}
        border={{ width: borderWidth, color: focused ? color.activeBorder : color.inactiveBorder }}
        // Picked up, it is drawn a little smaller about the pointer, over a soft shadow, as a picture of itself in the hand.
        transform={[scale(props.lifted ? Math.min(0.95, liftedSize / Math.max(box.width, box.height)) : 1)]}
        originX={props.lifted?.x ?? 0.5}
        originY={props.lifted?.y ?? 0.5}
        shadow={windowShadow(look, props.lifted ? "lifted" : floating && !fullscreen && seen ? "floating" : "flat")}
        blur={config.blur}
        // A new window starts at its own box, only fading and scaling; one sent from elsewhere starts
        // where it showed there, whole, and travels.
        initial={from ? { ...from, opacity: props.fromDock || props.carried ? 0 : props.alpha, transform: scale(1) } : { ...box, ...fx.initial }}
        shaders={fx.shaders}
        exit={fx.exit}
        transition={{
          default: look.motion.window,
          // To and from the canvas the windows are there before the wallpaper comes and after it has gone, so
          // it never shows bare through them.
          // Otherwise it comes and goes out of sight at once, and at rest fades out as it closes.
          shadow: sightChanged ? instant : look.motion.window,
          opacity: props.minimizing
            ? minimizeFade
            : props.fromDock
            ? restoreFade
            : !props.fading && sightChanged
            ? instant
            : fresh
            ? (fx.appear ?? look.motion.fade)
            : props.fading
              ? shown
                ? canvasFades(look).windowsIn
                : canvasFades(look).windowsOut
              : sightChanged
                ? instant
                : // At rest it eases between its see-through and its whole self; a shader that has it go fades nothing.
                  fx.fadeOut === instant
                  ? look.motion.fade
                  : fx.fadeOut,
          // Focus follows a change of workspace a moment later: with no motion its border takes the colour at once, as
          // part of the cut.
          border: sightChanged && workspaceMotion() === "none" ? instant : look.motion.border,
          ...(fresh ? fx.arrive : fx.depart),
          ...fx.transition,
          ...(settling && fx.settle ? { blur: fx.settle } : null),
          // Picked up, it comes off its place quickly.
          ...(props.lifted ? { transform: pickUp, opacity: pickUp, shadow: pickUp } : null),
          ...(under ? { opacity: underFade(look.motion.window) } : wasUnder ? { opacity: instant } : null),
          // Let go of, the picture grows back to the window as it flies to its place, on the windows' own motion: the
          // tiles making room for it, or closing up again, move on that too, so no wallpaper opens between them.
          ...(props.settling && !props.lifted ? { opacity: look.motion.fade } : null),
          // Down into the dock on its own way. Back out of it on the windows' motion, in step with the tiles making room
          // for it: on a slower start, a hole of wallpaper would open where they have already left.
          ...(props.minimizing ? { x: minimizeWay, y: minimizeWay, width: minimizeWay, height: minimizeWay } : null),
          // Sent to the workspace the camera flies to, it rides along: on the screen it goes straight to its new place.
          ...(props.ride ? { x: props.ride, y: props.ride, width: props.ride, height: props.ride } : null),
          // Dragged, it keeps up with the pointer: no easing between where the drag puts it, frame by frame.
          ...(props.tracking ? { x: instant, y: instant, width: instant, height: instant } : null),
        }}
        animate={nudge}
        // A shader written in the config that does not compile: the window is then drawn plain.
        onError={({ message }) => notifyShader.current({ icon: "palette", title: "Effect shader", body: shaderError(message) })}
        onPointerEnter={({ worldX, worldY, warped }) => {
          pointer.x = worldX;
          pointer.y = worldY;
          // Focus follows the mouse into a window, but not when the window glides in under a still pointer, nor when
          // the pointer was put there (a warp follows focus; it does not choose it), nor while a drag is under way.
          if (entered && !focused && !warped && !pointerHeld && props.followMouse && performance.now() - movedAt > 450) focus(id);
        }}
        onPointerMove={({ worldX, worldY }) => {
          // A window sliding under a still pointer is told of it as a move, from the same place: that is no move.
          const moved = worldX !== pointer.x || worldY !== pointer.y;
          pointer.x = worldX;
          pointer.y = worldY;
          if (moved && entered && !focused && !pointerHeld && props.followMouse) focus(id);
        }}
        onDragStart={props.onDragStart}
        onDrag={props.onDrag}
        onDragEnd={props.onDrop}
        onResizeStart={props.onResizeStart}
        onResize={props.onResize}
        onResizeEnd={props.onResizeEnd}
        onFullscreenRequest={({ value }) => props.onFullscreen(Boolean(value))}
        onActivateRequest={props.onActivate}
      />
      {props.onOwnSize && <OwnSize id={id} box={box} onSize={props.onOwnSize} />}
      {(growth.current || backed) && (
        <Beside
          id={id}
          box={box}
          from={growth.current?.from ?? box}
          motion={boxMotion}
          since={growth.current?.at ?? null}
          radius={fullscreen || bleed ? 0 : (props.radius ?? look.radius)}
          alpha={props.alpha}
          ownAlpha={props.ownAlpha}
        />
      )}
    </>
  );
});

/**
 * Beside the last frame of a window whose box changes size, or is dragged, faster than its client draws: the frame is
 * held at its own size by the box's top left corner and cut by the box, and where it does not reach, the window's own
 * ground, so no bright strip of wallpaper shows there. A box of its own, from FROM to BOX on the window's own MOTION, so
 * it is the window's box in every frame, holds that ground to the right of and below the frame. Over the window, on its
 * frosted backdrop, as the client's own ground lies: a see-through terminal's at its opacity, the theme's for any
 * other. By the size the client last committed, which only this reads, so a commit draws this again and not the
 * workspace.
 *
 * Under a drag (SINCE null) it goes as the client's frame reaches the box. Where the box moves (SINCE, when it began),
 * the compositor fades a frame of the new size in over the last as the box comes the rest of the way, see-through on
 * its way in: the ground then stays where the last frame did not reach and fades as the new one comes (`groundFade`).
 */
function Beside(props: {
  id: number;
  box: Rectangle;
  from: Rectangle;
  motion: Motion;
  since: number | null;
  radius: number;
  alpha: number;
  ownAlpha: boolean;
}) {
  const { box, from, motion, since } = props;
  const look = useLook();
  const drawn = useWindow(props.id);
  const live = { width: drawn && drawn.width > 0 ? drawn.width : Infinity, height: drawn && drawn.height > 0 ? drawn.height : Infinity };
  const reached = live.width >= box.width && live.height >= box.height;
  // The last frame short of the box, and when the client drew one that is not: from then on that one fades in.
  const held = useRef(live);
  const fade = useRef<{ at: number; animation: Animation | undefined } | null>(null);
  if (!reached || since === null) {
    held.current = live;
    fade.current = null;
  } else if (!fade.current) {
    fade.current = { at: performance.now(), animation: groundFade(motion, since, performance.now()) };
  }
  const { width, height } = since === null ? live : held.current;
  const [across, down] = [Math.max(box.width, from.width), Math.max(box.height, from.height)];
  // Getting smaller, once the client has drawn the new size, its frame fades in over the last while the box still closes
  // in on it: past the new frame only the last one is left there, fading out, so the window's ground comes in as it goes.
  const shrinking = since !== null && drawn !== null && ((live.width < from.width && box.width < from.width) || (live.height < from.height && box.height < from.height));
  const shrunk = useRef<{ at: number; animation: Animation | undefined } | null>(null);
  if (!shrinking) shrunk.current = null;
  else if (!shrunk.current) shrunk.current = { at: performance.now(), animation: groundIn(motion, since, performance.now(), props.ownAlpha ? config.terminalOpacity : 1) };
  if (since === null && reached) return null;
  const ground = { fill: alpha(look.color.background, props.ownAlpha ? config.terminalOpacity : 1), interactive: false, transition: { default: instant, fill: look.motion.theme } };
  const fading = fade.current?.animation;
  const coming = shrunk.current?.animation;
  return (
    <Group {...box} initial={from} radius={props.radius} clip opacity={props.alpha} interactive={false} transition={{ default: motion, opacity: instant }}>
      {width < across && <Rect key="right" x={width} y={0} width={across - width} height={down} {...ground} animate={fading} />}
      {height < down && <Rect key="below" x={0} y={height} width={Math.min(width, across)} height={down - height} {...ground} animate={fading} />}
      {shrinking && live.width < from.width && (
        <Rect key="past-right" x={live.width} y={0} width={from.width - live.width} height={from.height} {...ground} opacity={coming ? 0 : 1} animate={coming} />
      )}
      {shrinking && live.height < from.height && (
        <Rect key="past-below" x={0} y={live.height} width={Math.min(live.width, from.width)} height={from.height - live.height} {...ground} opacity={coming ? 0 : 1} animate={coming} />
      )}
    </Group>
  );
}

/**
 * How the ground past a window's new, smaller frame comes in, NOW, the box having set out on MOTION at SINCE: as the last
 * frame fades out there (`groundFade`'s timing), so the two together stay as dense as the window's own ground at
 * opacity A: a ground at G over a frame at A(1 - F) is that dense for G = (1 - (1 - A) / (1 - A F)) / A.
 */
function groundIn(motion: Motion, since: number, now: number, a: number): Animation | undefined {
  if (motion.type !== "tween" || !motion.ease) return { opacity: [0, 1], duration: 0.12, ease: "linear", key: now };
  const ease = motion.ease;
  const duration = motion.duration;
  const start = Math.min(Math.max((now - since) / 1000, 0), duration);
  const left = duration - start;
  if (left < 0.02) return { opacity: [1, 1], duration: 0.02, ease: "linear", key: now };
  const at = (time: number) => bezierAt(ease, Math.min(time / duration, 1));
  const before = at(start);
  const steps = 10;
  const opacity: number[] = [];
  const offsets: number[] = [];
  for (let step = 0; step <= steps; step++) {
    const way = before >= 1 ? 1 : (at(start + (left * step) / steps) - before) / (1 - before);
    const shown = 1 - (1 - way) ** 3;
    opacity.push(step === steps ? 1 : Math.min(1, Math.max(0, (1 - (1 - a) / (1 - a * shown)) / a)));
    offsets.push(step / steps);
  }
  return { opacity, offsets, duration: left, ease: "linear", key: now };
}

/**
 * The ground under a window coming through a shader that is done SETTLED seconds after it came (effects.ts): there
 * from the first frame until the shader has played, then gone as its blur eases in.
 */
function openingGround(settled: number): Animation {
  const played = Math.max(settled - 0.4, 0.1);
  const duration = played + 0.28;
  return { opacity: [1, 1, 0], offsets: [0, played / duration, 1], duration, ease: "linear" };
}

/** ANIMATION's opacity keyframes times BY. */
function withOpacity(animation: Animation, by: number): Animation {
  const opacity = animation.opacity;
  return by === 1 || !Array.isArray(opacity) ? animation : { ...animation, opacity: opacity.map((value: number) => value * by) };
}

/**
 * How the ground beside a window's last frame fades once the client has drawn the new size, NOW, the box having set out
 * on MOTION at SINCE: as the compositor fades the new frame in over the last, by how much of the rest of the way the box
 * has come, eased out (cubed). Where only the new frame lies, see-through on its way in, the ground keeps the window's
 * own shade over a bright wallpaper: in, a terminal's ground at 0.94 over a light backdrop and a frame faded in by F
 * are as dark as that ground alone at an opacity of 200(1 - F) / (200 - 188 F).
 */
function groundFade(motion: Motion, since: number, now: number): Animation | undefined {
  if (motion.type !== "tween" || !motion.ease) return { opacity: [1, 0], duration: 0.12, ease: "linear", key: now };
  const ease = motion.ease;
  const duration = motion.duration;
  const start = Math.min(Math.max((now - since) / 1000, 0), duration);
  const left = duration - start;
  if (left < 0.02) return { opacity: [1, 0], duration: 0.06, ease: "linear", key: now };
  const at = (time: number) => bezierAt(ease, Math.min(time / duration, 1));
  const before = at(start);
  const steps = 10;
  const opacity: number[] = [];
  const offsets: number[] = [];
  for (let step = 0; step <= steps; step++) {
    const way = before >= 1 ? 1 : (at(start + (left * step) / steps) - before) / (1 - before);
    const shown = 1 - (1 - way) ** 3;
    opacity.push(step === steps ? 0 : (200 * (1 - shown)) / (200 - 188 * shown));
    offsets.push(step / steps);
  }
  return { opacity, offsets, duration: left, ease: "linear", key: now };
}

interface RoomProps {
  room: number;
  /**
   * Whether it is in sight: the workspace on screen, one the camera passes over or is leaving, or one
   * fading out over the one on screen. Never on the canvas.
   */
  shown: boolean;
  /** Whether it comes or goes with the canvas: it then fades as the camera moves. */
  fading: boolean;
  /** Whether it is the workspace on screen and with the keyboard, which alone takes the pointer. */
  live: boolean;
  /** As a workspace left without travel: how far it is drawn from its own place, over the one on screen, and its fade. */
  going: (Going & { dx: number; dy: number }) | null;
  /** Going out of sight with the canvas while the workspaces move: how far it is drawn from its place, to stay put. */
  held: { dx: number; dy: number } | null;
}

/**
 * The shadow under a window, in the cards' one language (style.ts `elevation`): none on a tile, which lies flat in
 * its place; a floating window's, as a card's, so it reads as over what it overlaps; and a deeper one in the hand.
 * Without depth (config.depth off) a floating window lies flat, as on Omarchy, and only one in the hand has one.
 */
function windowShadow(look: ReturnType<typeof useLook>, height: "flat" | "floating" | "lifted") {
  const card = look.elevation.card;
  const flat = { color: alpha(look.color.shadow, 0), blur: 0, y: 0 };
  if (height === "flat") return flat;
  if (height === "floating") return card ?? flat;
  return card ? { color: card.color, blur: (card.blur ?? 0) + 12, y: (card.y ?? 0) + 6 } : { color: look.color.shadow, blur: 36, y: 12 };
}

/** How long a box's own ground stays beside its frame on MOTION, at most: the motion, and a little for the client. */
function growthHold(motion: Motion): number {
  return (("duration" in motion && typeof motion.duration === "number" ? motion.duration : 0.5) + 0.1) * 1000;
}

/** Milliseconds after a window comes into or goes out of sight that its opacity and shadow still change at once. */
const sightHold = 120;


/** BOX drawn in by BY on every side. */
function inset(box: Rectangle, by: number): Rectangle {
  return { x: box.x + by, y: box.y + by, width: Math.max(1, box.width - 2 * by), height: Math.max(1, box.height - 2 * by) };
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
    // Hyprland's dwindle tree (or master), Omarchy's gaps: gaps_in on each side between windows, gaps_out at the edges.
    // A window fullscreen keeps its place among them, as in the tree, so the others stay where they are under it rather
    // than closing up behind it as it grows, and are where they were as it leaves.
    const full = state.fullscreen;
    const laid = full !== null && present.has(full) && state.workspaces[full] === hyprWorkspace && !state.floating[full] ? state.order.filter((id) => id === full || windows.includes(id)) : windows;
    for (const [id, box] of tileWorkspace(state, hyprWorkspace, laid, area, { gap: config.gapsIn * 2, outer: config.gapsOut })) boxes.set(id, box);
  }
  for (const id of windows) {
    const box = state.floating[id];
    if (box) boxes.set(id, box);
  }
  return boxes;
}

/**
 * A drag under way in a workspace, as it shows: the world it started from with the drag's actions done. A
 * window picked up (Super and the left button) is drawn in the hand at its tile's size, with where it would go.
 */
type Held =
  | { kind: "resize"; world: World }
  | { kind: "lift"; world: World; window: number; box: Rectangle; grab: { x: number; y: number }; drop: Drop | null };

/** Where a window picked up would go, let go of here: beside AT (first or second), into BOX. */
interface Drop {
  at: number;
  first: boolean;
  box: Rectangle;
}

/** What a drag took hold of, and what it has done so far. */
interface Gesture {
  /** The workspace's world when it began, and what was in it: a window coming or going ends the drag. */
  base: World;
  structure: string;
  actions: WorldAction[];
  /** Lines taken hold of in the gaps, each with how far it was from the pointer then, which it stays. */
  lines?: { line: Line; offset: number }[];
  /** A tile's edges, by Super and the right button or the client's own: the lines they move, where those were, and its box then. */
  edges?: { line: Line; edge: Edge; start: number }[];
  start?: Rectangle;
  /** A floating window resized by EDGES from its box at the start. */
  floating?: { window: number; start: Rectangle; edges: number };
}

/**
 * Hyprland's stacking of windows that overlap: the one focused is raised over the rest and stays there; Alt+Shift+Tab
 * lowers the one it leaves to the bottom (Omarchy's `alter_zorder bottom`). Higher draws later.
 */
const stackRank = new Map<number, number>();
let stackTop = 0;
let stackBottom = 0;

/** WINDOW put under every other window it overlaps. */
export function lowerWindow(window: number) {
  stackRank.set(window, --stackBottom);
}

/** Where each window was last drawn in its workspace, in the workspace's own terms: where it is on the screen. */
const shownInRoom = new Map<number, Rectangle>();

/**
 * A window sent to another workspace and followed there where the screen changes in place (fade, none, or under an
 * effect): drawn once more over both workspaces, on the screen, from where it was to its new place, as the real one
 * moves under them, until the picture has changed. Without it, it would vanish with the workspace left and show
 * only as that one fades off it. The box it goes from and to, as its own window draws them (inside its border).
 */
interface Carry {
  from: Rectangle;
  to: Rectangle;
  border: number;
  alpha: number;
  until: number;
  count: number;
  /** Sent away from the workspace on screen without following it: it leaves that way, fading, rather than vanishing. */
  leaving?: boolean;
}
const carried = new Map<number, Carry>();
let carryCount = 0;
/** At least as long as a window's own move, and a frame past it, so the real one is there as the copy goes. */
const carryTime = 340;

/** The windows being carried over a change of workspace (`Carry`), over the workspaces and under the bar and the effect. */
function Carried() {
  const look = useLook();
  const [, tick] = useState(0);
  const now = performance.now();
  for (const [id, carry] of carried) if (carry.until <= now) carried.delete(id);
  const next = Math.min(...[...carried.values()].map((carry) => carry.until));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick((count) => count + 1), Math.max(next - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  });
  if (carried.size === 0) return null;
  return (
    <Screen>
      {[...carried].map(([id, carry]) => (
        <Mirror
          key={`carried:${id}:${carry.count}`}
          window={id}
          {...carry.to}
          radius={look.radius}
          border={{ width: carry.border, color: look.color.activeBorder }}
          blur={config.blur}
          opacity={carry.leaving ? 0 : carry.alpha}
          initial={{ ...carry.from, opacity: carry.alpha }}
          // Carried, it hands over to the real window in the frame that shows it again; leaving, it has faded already.
          exit={{ opacity: 0, transition: instant }}
          // Leaving, it goes as the windows left close up over where it was: hardly at first, all by the time they are there.
          transition={{ default: look.motion.window, ...(carry.leaving ? { opacity: leavingFade(look.motion.window) } : null) }}
        />
      ))}
    </Screen>
  );
}

let vacatedCount = 0;

/** How a tile goes under a window made fullscreen or maximized on MOTION: once that has grown over it. */
function underFade(motion: Motion): Motion {
  return tween(0.08, "linear", { delay: motion.type === "tween" ? motion.duration : 0.3 });
}

/**
 * The ground where a tile left, as the windows left grow over it on MOTION: whole while they are on their way, gone as
 * they come the last of it (eased out, they are nearly there by halfway), so it does not darken them for long.
 */
function vacatedGround(motion: Motion): Animation {
  const duration = motion.type === "tween" ? motion.duration : 0.3;
  return { opacity: [1, 1, 0], offsets: [0, 0.4, 1], duration, ease: "linear" };
}

/** How a window sent away fades over what closes up behind it on MOTION: on its time, eased in. */
function leavingFade(motion: Motion): Motion {
  return motion.type === "tween" && motion.duration > 0 ? tween(motion.duration, [0.55, 0, 0.8, 0.2]) : motion;
}

/** Where the lines' handles go among a workspace's windows, whose ids are all above it. */
const linesSlot = -1;

/** Where EDGE of BOX is: an x, or a y. */
function edgeOf(box: Rectangle, edge: Edge): number {
  return edge === "left" ? box.x : edge === "right" ? box.x + box.width : edge === "top" ? box.y : box.y + box.height;
}

const anyOpen = (surface: Surface | null) => surface !== null;

/** One workspace: its wallpaper and its windows, tiled or on a strip. */
const Room = memo(function Room({ room, shown, fading, live, going, held }: RoomProps) {
  const meta = useMeta();
  const look = useLook();
  const session = useSession();
  notifyShader.current = session.notify;
  const { offset } = useCanvas();
  const { size, area, env, outputs, present, focused, bumped, keyRoom, windows: infos } = meta;
  const { rectOf, enteredRoom, worldOf, windowsOf, act, reveal } = meta;
  const [lifted, setLifted] = useState<number | null>(null);
  const dragStart = useRef({ x: 0, y: 0 });
  const grab = useRef({ x: 0, y: 0 });
  const view = useRef(0);
  /**
   * After a column's edge is dragged the strip stays where the drag left it, an empty end and all, so nothing
   * moves under the pointer on letting go, nor as focus follows the mouse after: until the columns change.
   */
  const keptView = useRef<string | null>(null);
  const lastIndex = useRef(0);
  const locked = useLocked();
  // An older compositor has no resizes by request: floating windows then resize natively, and tiles by their lines only.
  const requests = useFeature("resize-border");
  // A drag under way shows the workspace as it would be: the world it started from with the drag's actions.
  const [drag, setDrag] = useState<Held | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [settling, setSettling] = useState<number | null>(null);
  /** A tile in the hand put down with Escape: it goes back to its place once let go of, wherever that is. */
  const homing = useRef(false);

  const rect = rectOf(room);
  // Where it is drawn in the world: the workspaces lie wherever the canvas was last looked at from.
  const origin = { x: rect.x + offset.x, y: rect.y + offset.y };
  const entered = outputs.some((output) => enteredRoom(output) === room);
  const saved = worldOf(room);
  const world = drag?.world ?? saved;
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
    // While a line is dragged the strip holds still under it; let go of, it shows the active column again.
    if (drag?.kind !== "resize") {
      const laid = scrollLayout(strip, area, env, 0);
      const key = strip?.columns.map((column) => column.tiles.map((tile) => tile.window).join("+")).join() ?? "";
      if (keptView.current === "held") keptView.current = key;
      // Kept, the view still brings the active column into sight, but is not pulled back over an empty end.
      view.current = followView(keptView.current === key ? { ...laid, total: Infinity } : laid, view.current);
      if (keptView.current !== key) keptView.current = null;
    }
    scroll = scrollLayout(strip, area, env, view.current);
    stripViews.set(room, { view: view.current, total: scroll.total, span: scroll.span });
  } else stripViews.delete(room);
  const boxes = new Map(scroll?.boxes ?? hyprBoxes ?? []);
  if (fullscreen !== null) boxes.set(fullscreen, { x: 0, y: 0, width: size.width, height: size.height });
  const floatsIn = (some: World, id: number) =>
    some.kind === "hypr" ? Boolean(some.state.floating[id]) : Boolean(stripOf(some)?.floating.some((each) => each.window === id));
  // A tile picked up out of a dwindle tree floats while it is in the hand, but it is still a tile.
  const liftedTile = drag?.kind === "lift" ? drag.window : null;
  if (liftedTile !== null && drag?.kind === "lift") boxes.set(liftedTile, drag.box);
  const isFloating = (id: number) => id !== liftedTile && floatsIn(world, id);
  // Where each window sent here from another workspace, or from the canvas, was showing, in this
  // workspace's terms: it starts there.
  const arrived = useRef(new Set<number>());
  const cameFrom = new Map<number, Rectangle>();
  const rides = useRef(new Map<number, { motion: Motion; until: number }>());
  const followed = meta.activeRoom === room;
  for (const id of members) {
    const was = shownBoxes.get(id);
    if (!was || arrived.current.has(id)) continue;
    // Where the camera flies, it starts where it was in the world, and travels with the camera. Where the screen
    // changes in place (fade, none), it starts where it was on the screen, and eases from there into its tile.
    // One coming back out of the dock starts at its icon, whatever the motion.
    const onScreen = shownInRoom.get(id);
    const there = boxes.get(id);
    if (workspaceMotion() !== "slide" && there && !fromDock.has(id) && (followed || workspaceMotion() === "none")) {
      // Where the screen changes in place, the eye goes with it: in its new place in the new picture, which fades in
      // over the last (fade) or replaces it (none). The window, which goes on being the same window from one workspace
      // to the next, is moved there at once.
      cameFrom.set(id, there);
      rides.current.set(id, { motion: instant, until: performance.now() + 200 });
    } else if (workspaceMotion() !== "slide" && onScreen && !fromDock.has(id)) {
      cameFrom.set(id, onScreen);
    } else {
      cameFrom.set(id, { ...was, x: was.x - origin.x, y: was.y - origin.y });
      // Followed here as the camera flies, it rides along with it, over the workspace it leaves.
      const ride = followed ? cameraRide() : null;
      if (ride) rides.current.set(id, ride);
    }
  }
  for (const [id, ride] of rides.current) if (ride.until <= performance.now() || !members.includes(id)) rides.current.delete(id);
  for (const [id, box] of boxes) {
    shownBoxes.set(id, { ...box, x: origin.x + box.x, y: origin.y + box.y });
    shownInRoom.set(id, box);
  }
  // A window minimized from here goes on being drawn a moment, going down into the dock.
  const ghosts = useRef(new Map<number, { box: Rectangle; until: number }>());
  const lastBoxes = useRef(new Map<number, Rectangle>());
  const lastMembers = useRef(members);
  const lastTiled = useRef(new Set<number>());
  const lastWorld = useRef(world);
  const now = performance.now();
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    if (box && !members.includes(id) && meta.state.roomOf[id] === minimizedRoom && !ghosts.current.has(id)) {
      ghosts.current.set(id, { box: dockBox(id, box), until: now + minimizeTime * 1000 });
    }
  }
  for (const [id, ghost] of ghosts.current) if (ghost.until <= now || members.includes(id)) ghosts.current.delete(id);
  // A window sent from the workspace on screen to one out of sight leaves toward it, fading, over what stays.
  const away = meta.activeRoom === room && shown && !fading;
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    const to = meta.state.roomOf[id];
    if (!away || !box || members.includes(id) || to === undefined || to === minimizedRoom || to === room || !present.has(id)) continue;
    // With no motion it is simply gone, as anything else changes.
    if (workspaceMotion() === "none") continue;
    if (carried.has(id) || outputs.some((output) => enteredRoom(output) === to)) continue;
    const there = rectOf(to);
    const [dx, dy] = [Math.sign(there.x - rect.x), Math.sign(there.y - rect.y)];
    const framed = (!floatsIn(saved, id) || saved.kind === "niri") && config.border > 0 && id !== full;
    // On screen, the workspace's own terms are the screen's.
    const from = box;
    const shifted = { ...from, x: from.x + dx * Math.round(size.width / 10), y: from.y + dy * Math.round(size.height / 10) };
    const info = infos.get(id);
    carried.set(id, {
      from: framed ? inset(from, config.border) : from,
      to: framed ? inset(shifted, config.border) : shifted,
      border: id === full ? 0 : config.border,
      alpha: info ? windowAlpha(info, meta.state.tags?.[id] ?? [], true) : 1,
      until: now + (look.reduced ? 0 : carryTime),
      count: ++carryCount,
      leaving: true,
    });
  }
  // Where a tile left on screen, minimized or sent away, the windows left grow over its place on their own motion, and
  // it goes faster: until they are there, the window's own ground holds the place under them, so it shows no bare
  // wallpaper between them and it.
  const vacated = useRef(new Map<number, { box: Rectangle; count: number; until: number; moved?: boolean }>());
  const vacatedFor = () => now + (vacatedGround(look.motion.window).duration ?? 0) * 1000 + 30;
  for (const id of lastMembers.current) {
    const box = lastBoxes.current.get(id);
    if (!box || members.includes(id) || !present.has(id) || !shown || fading || floatsIn(saved, id) || id === full) continue;
    if (!members.some((other) => !floatsIn(saved, other))) continue;
    vacated.current.set(id, { box, count: ++vacatedCount, until: vacatedFor() });
  }
  // So too where a tile goes to another place among them (a swap, or the tiles laid out again around one floated,
  // fullscreen or gone): the windows coming the other way cross on their way, and its place would open meanwhile.
  const maxed = world.kind === "hypr" ? world.state.maximized : null;
  for (const id of members) {
    const was = lastBoxes.current.get(id);
    const box = boxes.get(id);
    if (!was || !box || !shown || fading || drag || area.width < 720 || id === settling || isFloating(id) || id === full || id === maxed) continue;
    const across = Math.max(0, Math.min(was.x + was.width, box.x + box.width) - Math.max(was.x, box.x));
    const down = Math.max(0, Math.min(was.y + was.height, box.y + box.height) - Math.max(was.y, box.y));
    if (across * down >= (was.width * was.height) / 2) continue;
    // A floating window tiled again flies from where it floated, over the tiles, to a place made for it: that one is held.
    const tiled = lastTiled.current.has(id);
    if (tiled || floatsIn(lastWorld.current, id)) vacated.current.set(id, { box: tiled ? was : box, count: ++vacatedCount, until: vacatedFor(), moved: true });
  }
  for (const [id, place] of vacated.current) if ((members.includes(id) && !place.moved) || place.until <= now) vacated.current.delete(id);
  const [, setVacatedTick] = useState(0);
  const vacatedUntil = Math.min(...[...vacated.current.values()].map((place) => place.until));
  useEffect(() => {
    if (!Number.isFinite(vacatedUntil)) return;
    const timer = setTimeout(() => setVacatedTick((tick) => tick + 1), Math.max(vacatedUntil - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  }, [vacatedUntil]);
  lastMembers.current = members;
  lastBoxes.current = boxes;
  lastWorld.current = world;
  lastTiled.current = new Set([...boxes.keys()].filter((id) => !isFloating(id) && id !== full && id !== maxed && id !== liftedTile));
  const [, setGhostTick] = useState(0);
  const ghostKey = [...ghosts.current.keys()].join();
  useEffect(() => {
    if (ghostKey === "") return;
    const timer = setTimeout(() => setGhostTick((tick) => tick + 1), minimizeTime * 1000 + 30);
    return () => clearTimeout(timer);
  }, [ghostKey]);
  // A window carried over the change is drawn by its copy alone, which hands over to it in one frame where both are:
  // the two together would show a see-through window as an opaque one until the copy goes.
  const carriedHere = members.filter((id) => {
    const carry = carried.get(id);
    return carry !== undefined && !carry.leaving && carry.until > now;
  });
  const [, setHandedOver] = useState(0);
  const handOver = Math.min(...carriedHere.map((id) => carried.get(id)!.until));
  useEffect(() => {
    if (!Number.isFinite(handOver)) return;
    const timer = setTimeout(() => setHandedOver((count) => count + 1), Math.max(handOver - performance.now(), 0) + 1);
    return () => clearTimeout(timer);
  }, [handOver]);
  const boxesKey = [...boxes].map(([id, box]) => `${id}:${box.x}:${box.y}:${box.width}:${box.height}`).join();
  useEffect(() => {
    movedAt = performance.now();
  }, [boxesKey]);

  const hyprAct = (action: HyprAction) => act(room, { kind: "hypr", action });
  const niriAct = (action: NiriAction) => act(room, { kind: "niri", action });

  // Drags of lines and edges. Each shows the world it began from with its actions, which only reach the workspace's
  // state when it is let go of, so a drag re-lays this workspace alone, frame by frame.
  const minimum = tileMinimum(infos);
  const structure = `${saved.kind}:${layoutOf(saved)}:${membersKey}`;
  // A strip lays out its floating windows by their outer boxes, as its tiles, so a window keeps its size floated and
  // tiled again: they are drawn with the border inside (Tile's `outer`), and what is done to one, inside it, is told out.
  const padOf = (id: number) => {
    if (world.kind !== "niri" || config.border <= 0 || id === fullscreen || !isFloating(id)) return 0;
    const info = infos.get(id);
    return info && resolveRules(info, meta.state.tags?.[id] ?? []).noBorder ? 0 : config.border;
  };
  /** WINDOW floating at BOX, its window's own (inside the border). */
  const floatAction = (window: number, box: Rectangle): WorldAction => {
    if (saved.kind === "hypr") return { kind: "hypr", action: { type: "float", window, box } };
    const pad = padOf(window);
    return { kind: "niri", action: { type: "placeFloating", window, x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad } };
  };
  /** Shows ACTIONS done on the world G began from. */
  function preview(g: Gesture, actions: WorldAction[]) {
    g.actions = actions;
    const next = actions.reduce((each, action) => reduceWorld(each, action, env), g.base);
    setDrag((was) => (was?.kind === "lift" ? { ...was, world: next } : { kind: "resize", world: next }));
  }
  function begin(taken: Omit<Gesture, "base" | "structure" | "actions">) {
    gesture.current = { base: saved, structure, actions: [], ...taken };
    pointerHeld = true;
    setDrag({ kind: "resize", world: saved });
  }
  /** Lets go: what the drag did stays as it shows, or with CANCEL is undone, the windows easing back. */
  function end(cancel = false) {
    const g = gesture.current;
    gesture.current = null;
    pointerHeld = false;
    lifting = null;
    if (g && !cancel) for (const action of g.actions) act(room, action);
    if (g && !cancel && g.lines && g.base.kind === "niri") keptView.current = "held";
    setDrag(null);
  }
  const along = (line: Line, x: number, y: number) => (line.axis === "x" ? x : y);
  const within = (line: Line, position: number) => Math.min(Math.max(position, line.min), line.max);
  function grabLines(taken: Line[], x: number, y: number) {
    begin({ lines: taken.map((line) => ({ line, offset: line.position - along(line, x, y) })) });
  }
  function moveLines(x: number, y: number) {
    const g = gesture.current;
    if (g?.lines) preview(g, g.lines.flatMap(({ line, offset }) => line.place(within(line, along(line, x, y) + offset))));
  }
  /** A double click on a line: back halfway, easing as windows do. */
  function resetLines(taken: Line[]) {
    for (const line of taken) for (const action of line.place(line.rest)) act(room, action);
  }
  /** A floating window's box as a resize by EDGES asks for it, its smallest and largest size kept, the opposite edges where they were. */
  function floatingBox({ window, start, edges }: NonNullable<Gesture["floating"]>, asked: Rectangle): Rectangle {
    const info = infos.get(window);
    const clamp = (value: number, least: number, most: number) => Math.round(Math.min(Math.max(value, least), most > 0 ? most : Infinity));
    const width = edges & 12 ? clamp(asked.width, Math.max(120, info?.minWidth ?? 0), info?.maxWidth ?? 0) : start.width;
    const height = edges & 3 ? clamp(asked.height, Math.max(80, info?.minHeight ?? 0), info?.maxHeight ?? 0) : start.height;
    return { x: edges & 4 ? start.x + start.width - width : start.x, y: edges & 1 ? start.y + start.height - height : start.y, width, height };
  }
  /** Super and the right button, or a client's own edges: a floating window's box, or the lines along a tile's edges. */
  function resizeStart(id: number, event: StageResizeEvent) {
    const edges = event.edges ?? 0;
    const start = { x: event.x, y: event.y, width: event.width, height: event.height };
    if (isFloating(id)) {
      begin({ floating: { window: id, start, edges } });
      return;
    }
    const box = boxes.get(id);
    if (!box) return;
    const taken = linesOf(saved, area, present, minimum, scroll);
    const picked: NonNullable<Gesture["edges"]> = [];
    // An edge with no line (on the work area's border) moves the opposite one instead, as Hyprland's smart resizing.
    const pick = (edge: Edge, other: Edge) => {
      const line = lineAt(taken, box, edge) ?? lineAt(taken, box, other);
      if (line) picked.push({ line, edge, start: line.position });
    };
    if (edges & 4) pick("left", "right");
    else if (edges & 8) pick("right", "left");
    if (edges & 1) pick("top", "bottom");
    else if (edges & 2) pick("bottom", "top");
    begin({ edges: picked, start });
  }
  function resizeMove(event: StageResizeEvent) {
    const g = gesture.current;
    if (g?.floating) preview(g, [floatAction(g.floating.window, floatingBox(g.floating, event))]);
    else if (g?.edges && g.start) {
      const start = g.start;
      preview(g, g.edges.flatMap(({ line, edge, start: at }) => line.place(within(line, at + edgeOf(event, edge) - edgeOf(start, edge)))));
    }
  }
  function resizeEnd(event: StageResizeEvent) {
    resizeMove(event);
    end();
  }

  // A drag ends cleanly when its world changes under it (a window comes or goes, the layout changes), the
  // workspace goes out of sight or the session locks: a resize keeps what it did, a window picked up goes back.
  useEffect(() => {
    if (!gesture.current) return;
    if (gesture.current.structure !== structure) end(true);
    else if (!live || locked) end(drag?.kind === "lift");
  }, [structure, live, locked]);
  useEffect(
    () => () => {
      if (gesture.current) pointerHeld = false;
    },
    [],
  );
  useEffect(() => {
    if (settling === null) return;
    const timer = setTimeout(() => setSettling(null), 700);
    return () => clearTimeout(timer);
  }, [settling]);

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
    for (const id of members) fromDock.delete(id);
    if (!fresh) return;
    setArriving((count) => count + 1);
    const timer = setTimeout(() => setArriving((count) => count - 1), 520);
    return () => clearTimeout(timer);
  }, [membersKey]);

  // A new window on a workspace showing one fullscreen takes the screen back from it, as on Hyprland. A tile
  // there takes over the fullscreen (or maximized) place instead (Omarchy's on_focus_under_fullscreen = 1),
  // and so does one focused there; a floating window shows over it.
  const maximized = world.kind === "hypr" && world.state.maximized !== null && members.includes(world.state.maximized) ? world.state.maximized : null;
  const known = useRef(new Set(members));
  useEffect(() => {
    const fresh = members.filter((id) => !known.current.has(id) && infos.get(id)?.parent == null);
    known.current = new Set(members);
    if (world.kind === "hypr") {
      const tiled = fresh.find((id) => !world.state.floating[id]);
      if (tiled === undefined) return;
      if (fullscreen !== null) hyprAct({ type: "fullscreen", window: tiled });
      else if (maximized !== null) hyprAct({ type: "maximize", window: tiled });
      return;
    }
    if (fullscreen === null || !fresh.some((id) => id !== fullscreen)) return;
    niriAct({ type: "fullscreen", window: fullscreen, value: false });
  }, [membersKey]);
  useEffect(() => {
    if (world.kind !== "hypr" || focused === null || !members.includes(focused) || world.state.floating[focused]) return;
    if (fullscreen !== null && focused !== fullscreen) hyprAct({ type: "fullscreen", window: focused });
    else if (maximized !== null && focused !== maximized) hyprAct({ type: "maximize", window: focused });
  }, [focused]);

  // On screen, a closed window passes the keyboard to the next one, as Hyprland does.
  const tiledOrder = world.kind === "hypr" ? workspaceWindows(world.state, hyprWorkspace, present) : [];
  const orderKey = tiledOrder.join();
  const lastFocused = useRef<number | null>(null);
  // Coming onto the screen it gets the keyboard where it was left there (MetaProvider's enter): until that lands, a
  // keyboard with no window is that on its way, not a window here closing, and no neighbour is chosen for it.
  const wasEntered = useRef(entered);
  const coming = useRef(false);
  const keepFocus = (overlay: boolean) => {
    if (wasEntered.current !== entered) coming.current = entered;
    wasEntered.current = entered;
    if (!entered || overlay || world.kind !== "hypr") return;
    if (focused !== null) {
      const index = tiledOrder.indexOf(focused);
      if (index >= 0) lastIndex.current = index;
      lastFocused.current = focused;
      if (members.includes(focused)) coming.current = false;
      return;
    }
    if (coming.current) return;
    // A window that is closing lets go of the keyboard a moment before it goes: it is not given it back, or the
    // keyboard would be sent to a window gone by the time it gets there.
    const open = tiledOrder.filter((id) => id !== lastFocused.current);
    const next = fullscreen !== lastFocused.current ? fullscreen : null;
    const chosen = next ?? (tiledOrder[lastIndex.current] === lastFocused.current ? open[Math.min(lastIndex.current, open.length - 1)] : tiledOrder[Math.min(lastIndex.current, tiledOrder.length - 1)]);
    if (chosen !== undefined) focus(chosen);
  };
  // Also as anything over the desktop opens or closes, which draws nothing of the workspace again.
  useEffect(() => keepFocus(currentSurface() !== null), [focused, orderKey, entered]);

  // The order follows the keyboard a moment late: a closed window loses the keyboard just before it goes,
  // and so it burns away over its neighbours and not under them.
  const [raised, setRaised] = useState(focused);
  useEffect(() => {
    const timer = setTimeout(() => setRaised(focused), 150);
    return () => clearTimeout(timer);
  }, [focused]);
  // Raised once as it takes the keyboard, and kept there; lowered, it stays down until it is raised again.
  const lastRaised = useRef<number | null>(null);
  if (raised !== lastRaised.current) {
    lastRaised.current = raised;
    if (raised !== null) stackRank.set(raised, ++stackTop);
  }
  if (world.kind === "deck") return null;

  // Lowest first: tiles, the maximized one, floating windows, the fullscreen one, and windows popped out over all.
  const pinned = world.kind === "hypr" ? world.state.pinned : [];
  const windows = [...boxes.keys()].sort(
    (a, b) =>
      Number(pinned.includes(a)) - Number(pinned.includes(b)) ||
      Number(a === fullscreen) - Number(b === fullscreen) ||
      Number(isFloating(a)) - Number(isFloating(b)) ||
      Number(a === maximized) - Number(b === maximized) ||
      (stackRank.get(a) ?? 0) - (stackRank.get(b) ?? 0) ||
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
    if (floatsIn(saved, id) || id === fullscreen || id === maximized) return;
    // A tile is picked up: in a dwindle tree it leaves its place and the others close up, as in Hyprland, until it
    // is let go of beside one of them.
    gesture.current = { base: saved, structure, actions: [] };
    pointerHeld = true;
    homing.current = false;
    // Put down with Escape while still held: the pointer keeps it until let go of, so it stays in the hand while the
    // others go back to their places and its own is shown as where it goes, then it flies home as it is let go of.
    lifting = () => {
      const g = gesture.current;
      if (!g) return;
      g.actions = [];
      homing.current = true;
      setDrag((was) => (was?.kind === "lift" ? { ...was, world: g.base, drop: { at: id, first: false, box } } : was));
    };
    const out = saved.kind === "hypr" && layoutOf(saved) === "dwindle" ? reduceWorld(saved, floatAction(id, box), env) : saved;
    setDrag({ kind: "lift", world: out, window: id, box, grab: grab.current, drop: null });
  }

  /** Where the tile ID would go, let go of with the pointer at (X, Y): beside the tile under it, on the half it is over. */
  function dropAt(id: number, x: number, y: number, previous: Drop | null = null): Drop | null {
    const base = gesture.current?.base;
    if (!base) return null;
    const tiles = new Map(windows.filter((other) => other !== id && !isFloating(other) && other !== fullscreen).map((other) => [other, boxes.get(other)!]));
    // The place it would go holds a little past where it changes: crossing a gap between two tiles, or wavering at
    // the middle of one, does not make the hint flicker between places.
    const near = (box: Rectangle, by: number) => x >= box.x - by && x <= box.x + box.width + by && y >= box.y - by && y <= box.y + box.height + by;
    const held = previous && tiles.has(previous.at) && near(tiles.get(previous.at)!, dropHold) ? previous.at : null;
    const over = boxAt(tiles, x, y, id);
    const at = over ?? held;
    if (at === null) return null;
    const target = tiles.get(at)!;
    if (base.kind === "hypr" && layoutOf(base) === "dwindle") {
      // Hyprland's drop: side by side if the tile is wider than tall, else one above the other; the half decides which.
      const across = target.width > target.height;
      const past = across ? x - (target.x + target.width / 2) : y - (target.y + target.height / 2);
      const first = previous?.at === at && Math.abs(past) < dropHold ? previous.first : past < 0;
      const next = reduceWorld(base, { kind: "hypr", action: { type: "insertBeside", window: id, at, first } }, env);
      const box = next.kind === "hypr" ? tile(next.state, area, present, focused).get(id) : undefined;
      return box ? { at, first, box } : null;
    }
    // Elsewhere it trades places with the window it is let go of over.
    return { at, first: false, box: target };
  }

  function dragging(id: number, { x, y, grabX, grabY }: StageDragEvent) {
    if (liftedTile !== id || homing.current) return;
    const drop = dropAt(id, x + (grabX ?? grab.current.x), y + (grabY ?? grab.current.y), drag?.kind === "lift" ? drag.drop : null);
    setDrag((was) => {
      if (was?.kind !== "lift" || was.window !== id) return was;
      const same = was.drop === drop || (was.drop && drop && was.drop.at === drop.at && was.drop.first === drop.first);
      return same ? was : { ...was, drop };
    });
  }

  function drop(id: number, box: Rectangle, { x, y, grabX, grabY }: StageDragEvent) {
    setLifted(null);
    if (!floatsIn(saved, id) && id !== fullscreen && id !== maximized) {
      // A tile: let go of over another it goes beside it, or trades places; anywhere else, or put down with Escape, back.
      const g = gesture.current;
      const target = g && !homing.current && moved(dragStart.current, { x, y }) ? dropAt(id, x + (grabX ?? grab.current.x), y + (grabY ?? grab.current.y), drag?.kind === "lift" ? drag.drop : null) : null;
      gesture.current = null;
      pointerHeld = false;
      lifting = null;
      homing.current = false;
      setDrag(null);
      // Put down anywhere, or back where it was, it settles into its place as the others make room or close up.
      setSettling(id);
      if (!target) return;
      if (g!.base.kind === "hypr" && layoutOf(g!.base) === "dwindle") hyprAct({ type: "insertBeside", window: id, at: target.at, first: target.first });
      else if (world.kind === "hypr") hyprAct({ type: "swap", first: id, second: target.at });
      else {
        // On a strip a window alone in its column moves its column to where it was let go.
        const columns = strip?.columns ?? [];
        const from = columns.findIndex((column) => column.tiles.some((each) => each.window === id));
        const to = columns.findIndex((column) => column.tiles.some((each) => each.window === target.at));
        if (from < 0 || to < 0 || columns[from]!.tiles.length > 1) return;
        niriAct({ type: "activate", window: id });
        for (let step = 0; step < Math.abs(to - from); step++) niriAct({ type: "moveColumn", to: to > from ? "right" : "left" });
      }
      return;
    }
    if (!moved(dragStart.current, { x, y })) return;
    if (world.kind === "hypr") hyprAct({ type: "float", window: id, box: { ...box, x, y } });
    else niriAct({ type: "placeFloating", window: id, x: x - padOf(id), y: y - padOf(id) });
  }

  // The lines between the tiles as they show, while the workspace is the one on screen and no window covers them.
  const lines =
    live && !locked && config.resizeOnBorder && area.width >= 720 && fullscreen === null && maximized === null && drag?.kind !== "lift"
      ? linesOf(world, area, present, minimum, scroll)
      : [];
  const fixedSize = (id: number) => {
    const info = infos.get(id);
    return !!info && info.minWidth > 0 && info.minWidth === info.maxWidth && info.minHeight > 0 && info.minHeight === info.maxHeight;
  };
  const resizableOf = (id: number): boolean | "request" =>
    !live || id === fullscreen || id === maximized || id === liftedTile || fixedSize(id) ? false : requests ? "request" : isFloating(id);
  const covering = (id: number) => isFloating(id) || id === fullscreen || id === maximized || id === liftedTile || pinned.includes(id);
  const dropHint = drag?.kind === "lift" ? drag.drop : null;

  // A strip (or a phone's pages) is clipped to its workspace, except while windows sent here are still travelling in.
  const clipped = arriving === 0 && (scroll !== null || area.width < 720);
  return (
    <Group
      // Named, so a workspace carries on as it is across a reload and does not fade in again.
      layoutId={`workspace:${room}`}
      x={rect.x}
      y={rect.y}
      width={rect.width}
      height={rect.height}
      interactive={false}
      // Going, it is drawn over the workspace on screen, there, and fades out as one picture.
      transform={[translate(going?.dx ?? held?.dx ?? 0, going?.dy ?? held?.dy ?? 0)]}
      shaders={[{ id: "going", shader: workspaceGoing, uniforms: { gone: going ? 1 : 0 } }]}
      animate={going?.animation}
      // It moves at once: where it lies only changes with the camera following, or out of sight.
      transition={{ default: instant }}
    >
      <Group
        width={rect.width}
        height={rect.height}
        clip
        interactive={false}
        opacity={shown ? 1 : 0}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ opacity: fading ? (shown ? canvasFades(look).wallpaperIn : canvasFades(look).wallpaperOut) : instant }}
      >
        <Wallpaper name={String(room)} width={rect.width} height={rect.height} radius={0} />
      </Group>
      <Group width={rect.width} height={rect.height} clip={clipped}>
        {[...vacated.current].map(([id, { box, count }]) => (
          <Rect
            key={`vacated:${id}:${count}`}
            {...(config.border > 0 ? inset(box, config.border) : box)}
            radius={look.radius}
            fill={alpha(look.color.background, config.terminalOpacity)}
            opacity={0}
            initial={{ opacity: 1 }}
            animate={vacatedGround(look.motion.window)}
            interactive={false}
            transition={{ default: instant, fill: look.motion.theme }}
          />
        ))}
        {[...windows.filter((id) => !covering(id)), linesSlot, ...windows.filter(covering), ...ghosts.current.keys()].map((id) => {
          // The lines' handles lie over the tiles and under what covers them; where a window is picked up, what
          // would take it shows under it.
          if (id === linesSlot)
            return [
              <Dividers key="lines" lines={lines} area={area} onGrab={grabLines} onMove={moveLines} onRelease={() => end()} onReset={resetLines} />,
              dropHint && (
                <Rect
                  key="drop"
                  {...dropHint.box}
                  radius={look.radius}
                  fill={alpha(look.color.accent, 0.14)}
                  border={{ width: config.border, color: look.color.activeBorder }}
                  initial={{ opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ default: look.motion.window, opacity: look.motion.fade }}
                />
              ),
            ];
          // In one list with the others, so a window going down into the dock stays the same node.
          const ghost = ghosts.current.get(id);
          if (ghost)
            return (
              <Tile
                key={id}
                id={id}
                box={ghost.box}
                floating={false}
                fullscreen={false}
                focused={false}
                hidden={false}
                shown={shown}
                fading={fading}
                live={false}
                entered={entered}
                from={null}
                phone={area.width < 720}
                nudge={null}
                clientFullscreen={false}
                alpha={0}
                ownAlpha={false}
                radius={null}
                noBorder={false}
                scrollTouchpad={null}
                followMouse={false}
                minimizing
                ride={null}
                tracking={false}
                lifted={null}
                settling={false}
                resizable={false}
                resizeBorder={0}
                onDragStart={() => undefined}
                onDrag={() => undefined}
                onDrop={() => undefined}
                onResizeStart={() => undefined}
                onResize={() => undefined}
                onResizeEnd={() => undefined}
                onFullscreen={() => undefined}
                onActivate={() => undefined}
              />
            );
          const box = boxes.get(id)!;
          const outside = box.x + box.width <= 0 || box.x >= rect.width || box.x < 0 || box.x + box.width > rect.width;
          const info = infos.get(id);
          const tags = meta.state.tags?.[id] ?? [];
          const rule = info ? resolveRules(info, tags) : null;
          return (
            <Tile
              key={id}
              id={id}
              box={box}
              floating={isFloating(id)}
              outer={padOf(id) > 0}
              fullscreen={id === fullscreen}
              focused={id === focused}
              // Columns that end off the workspace stay unseen while the clip is let go.
              hidden={scroll !== null && arriving > 0 && !isFloating(id) && outside}
              shown={shown}
              fading={fading}
              live={live}
              entered={entered}
              from={cameFrom.get(id) ?? null}
              phone={area.width < 720}
              nudge={bumped?.window === id ? bump(bumped.direction, bumped.count) : null}
              clientFullscreen={world.kind === "hypr" && world.state.clientFullscreen.includes(id)}
              alpha={info ? windowAlpha(info, tags, id === focused) : 1}
              ownAlpha={Boolean(info && isTerminal(info.appId)) && config.terminalOpacity < 1}
              radius={tags.includes("pop") ? 8 : (rule?.rounding ?? null)}
              noBorder={Boolean(rule?.noBorder)}
              scrollTouchpad={rule?.scrollTouchpad ?? null}
              followMouse={!rule?.noFollowMouse}
              tracking={drag?.kind === "resize"}
              lifted={id === liftedTile ? { x: grab.current.x / Math.max(1, box.width), y: grab.current.y / Math.max(1, box.height) } : null}
              settling={id === settling}
              resizable={resizableOf(id)}
              resizeBorder={config.resizeOnBorder && isFloating(id) && resizableOf(id) ? config.border + config.borderGrabArea : 0}
              onDragStart={(event) => lift(id, box, event)}
              onDrag={(event) => dragging(id, event)}
              onDrop={(event) => drop(id, box, event)}
              onResizeStart={(event) => resizeStart(id, event)}
              onResize={resizeMove}
              onResizeEnd={resizeEnd}
              onFullscreen={(value) =>
                world.kind === "hypr"
                  ? hyprAct({ type: "fullscreen", window: value ? id : null })
                  : niriAct({ type: "fullscreen", window: id, value })
              }
              onActivate={() => reveal(id)}
              onOwnSize={
                live && isFloating(id) && !drag && id !== lifted && id !== fullscreen
                  ? (width, height) => act(room, floatAction(id, { x: box.x + padOf(id), y: box.y + padOf(id), width, height }))
                  : null
              }
              fromDock={cameFrom.has(id) && fromDock.has(id)}
              ride={rides.current.get(id)?.motion ?? null}
              under={(fullscreen !== null || maximized !== null) && id !== fullscreen && id !== maximized && !isFloating(id) && !pinned.includes(id)}
              carried={carriedHere.includes(id)}
            />
          );
        })}
      </Group>
      {/* Escape puts down what a drag holds: lines go back where they were, a window picked up to its place. */}
      {drag && live && <Shortcut keys="Escape" onPress={() => (drag.kind === "lift" ? putDownLift() : end(true))} />}
      <SurfaceWatch select={anyOpen} run={keepFocus} />
    </Group>
  );
});

/** Whether A and B share more than a sliver: rooms edge to edge only touch. */
function overlaps(a: Rectangle, b: Rectangle): boolean {
  const sliver = 0.5;
  return a.x + sliver < b.x + b.width && b.x + sliver < a.x + a.width && a.y + sliver < b.y + b.height && b.y + sliver < a.y + a.height;
}

/**
 * Every numbered workspace, drawn where the canvas was last looked at from.
 * In sight are the one on screen; while the camera flies, every one it passes
 * over or is leaving, until it lands; and those left without travel, fading
 * out over the one on screen. With the canvas on screen none is. A place of
 * the grid the camera passes over with no workspace on it shows the bare
 * wallpaper, so the way is never ground.
 */
export const DeskRooms = memo(function DeskRooms() {
  const { rooms, room: canvasRoom, offset } = useCanvas();
  const { activeRoom, rectOf, size } = useMeta();
  const change = useChange();
  const { shown, sweep, fading } = change;
  const onCanvas = shown === null || shown === canvasRoom;
  const going = new Map(change.going.map((each) => [each.room, each]));
  const inSight = (rect: Rectangle) => sweep !== null && overlaps(sweep, { ...rect, x: rect.x + offset.x, y: rect.y + offset.y });

  // Lowest first: those out of sight, the one on screen, then those going, the last to go lowest.
  const rank = (room: number) => (going.has(room) ? 2 + change.going.findIndex((each) => each.room === room) : room === shown ? 1 : 0);
  const ordered = [...rooms].sort((a, b) => rank(a.id) - rank(b.id));

  // The places of the grid that no workspace takes, in the rows it has.
  const taken = new Set(rooms.map((room) => `${room.x}:${room.y}`));
  const places = Array.from({ length: Math.ceil(Math.max(rooms.length, 1) / columns) * columns }, (_, index) => gridSpot(index, size));
  const empty = places.filter((spot) => !taken.has(`${spot.x}:${spot.y}`));
  return (
    <>
      <Group x={offset.x} y={offset.y}>
        {empty.map((spot) => (
          <Group
            key={`place:${spot.x}:${spot.y}`}
            x={spot.x}
            y={spot.y}
            interactive={false}
            opacity={!onCanvas && inSight({ ...spot, width: size.width, height: size.height }) ? 1 : 0}
            transition={{ default: instant }}
          >
            <Wallpaper name={`place:${spot.x}:${spot.y}`} width={size.width} height={size.height} radius={0} />
          </Group>
        ))}
        {ordered.map((room) => {
          const leaving = going.get(room.id);
          const rect = rectOf(room.id);
          const over = leaving ? rectOf(leaving.over) : null;
          const seen = room.id === shown || leaving !== undefined || inSight(rect);
          return (
            <Room
              key={room.id}
              room={room.id}
              shown={!onCanvas && seen}
              fading={fading}
              live={!onCanvas && room.id === shown && room.id === activeRoom && !leaving}
              going={leaving && over ? { ...leaving, dx: over.x - rect.x, dy: over.y - rect.y } : null}
              held={change.held?.room === room.id ? change.held : null}
            />
          );
        })}
      </Group>
      <Carried />
      {process.env.FIXG_DBG ? <DbgSizes /> : null}
    </>
  );
});

// FIXG-DEBUG (temporary)
import { useWindows as fixgUseWindows } from "proscenium";
function DbgSizes() {
  const list = fixgUseWindows();
  const key = list.map((w) => `${w.id}:${w.width}x${w.height}`).join(" ");
  useEffect(() => console.error(`[fixg] sizes ${key} at=${(performance.now() / 1000).toFixed(3)}`), [key]);
  return null;
}
