import { workspaceWindows } from "../../hypr/tiling.js";
import { roomGap, type Size } from "../../meta/geometry.js";
import { useMeta } from "../../meta/MetaProvider.js";
import { hyprWorkspace, type World } from "../../meta/worlds.js";
import { useCanvas } from "../Canvas.js";
import { fullscreenOf, layoutOf, nextLayout, stripOf, useSetLayout, type Layout } from "../layouts.js";
import { useChange } from "../Transitions.js";

/** Workspaces to a row where the desk lays them out. */
export const columns = 3;

/** Omarchy's workspaces 1 to 10, Super+1 to Super+0. */
const maxWorkspaces = 10;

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

/** The windows a phone pages through: the tiles in order, or for a strip each column's shown window. */
function pagesOf(world: World, present: ReadonlySet<number>): number[] {
  if (world.kind === "hypr") {
    return workspaceWindows(world.state, hyprWorkspace, present).filter((id) => !world.state.floating[id]);
  }
  const strip = stripOf(world);
  return (strip?.columns ?? []).map((column) => column.tiles[column.active]!.window).filter((id) => present.has(id));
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
