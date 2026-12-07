/**
 * What the Hypr world remembers, and every change to it, as a pure reducer.
 * Window ids key records, so they come back from JSON as strings.
 *
 * Each workspace's tiled windows are a dwindle tree (dwindle.ts). The reducer
 * keeps every tree in step with the windows after each action: a window that
 * is tiled on a workspace and not in its tree splits the focused one there
 * (actions that can bring one carry `recent`, the windows most recently
 * focused first, and `area`, the work area the split is measured in), and one
 * that is no longer tiled there leaves it.
 */

import type { Rectangle } from "proscenium";
import * as dwindle from "./dwindle.js";
import type { DwindleNode, Edge, Edges } from "./dwindle.js";

export type Layout = "dwindle" | "master";

export interface HyprState {
  /** Each window's workspace. */
  workspaces: Record<number, number>;
  /** The workspace each output shows, by output name; unset outputs show their own, from 1. */
  shown: Record<string, number>;
  /** Windows in the order they came: master's order, and the order Alt+Tab cycles in. */
  order: number[];
  /** Each workspace's dwindle tree of its tiled windows. */
  trees: Record<number, DwindleNode | null>;
  /** Floating windows and where they float. */
  floating: Record<number, Rectangle>;
  /** Where each window last floated, for floating it again. */
  lastFloating: Record<number, Rectangle>;
  layouts: Record<number, Layout>;
  fullscreen: number | null;
  /** The window filling the work area, bar and gaps kept: Hyprland's maximized, Omarchy's "full width". */
  maximized: number | null;
  /** Windows told they are fullscreen while they stay in their tiles: Omarchy's tiled fullscreen. */
  clientFullscreen: number[];
  /** Windows popped out: floating, above the rest, and shown on whichever workspace is. */
  pinned: number[];
  scratchpad: number[];
  /** The work area last laid out in, for actions that come without one. */
  area: Rectangle | null;
  /** The output last worked on, for keyboard actions while no window there has focus. */
  active: string | null;
  /** The compositor instance the window ids belong to. */
  instance: string | null;
}

export const initialHyprState: HyprState = {
  workspaces: {},
  shown: {},
  order: [],
  trees: {},
  floating: {},
  lastFloating: {},
  layouts: {},
  fullscreen: null,
  maximized: null,
  clientFullscreen: [],
  pinned: [],
  scratchpad: [],
  area: null,
  active: null,
  instance: null,
};

/** Where a tiling decision is measured before any work area is known. */
const fallbackArea: Rectangle = { x: 0, y: 0, width: 1920, height: 1080 };

/** What an action that may tile a window brings: the windows most recently focused first, and the work area. */
export interface Placing {
  recent?: readonly number[];
  area?: Rectangle;
}

export type HyprAction =
  /** The mapped windows changed; new ones join `workspace`, and those in `float` float there instead. */
  | ({ type: "sync"; windows: readonly number[]; workspace: number; instance: string; float?: Record<number, Rectangle> } & Placing)
  /** Show `workspace` on `output`, which becomes the active output. */
  | { type: "show"; output: string; workspace: number }
  | { type: "activate"; output: string }
  | ({ type: "move"; window: number; workspace: number } & Placing)
  | { type: "swap"; first: number; second: number }
  /** Float the window in `box`, or tile it again with null. */
  | ({ type: "float"; window: number; box: Rectangle | null } & Placing)
  | { type: "fullscreen"; window: number | null }
  /** Maximize the window, or none with null. */
  | { type: "maximize"; window: number | null }
  /** Tell the window it is fullscreen while it keeps its tile, or no longer. */
  | { type: "clientFullscreen"; window: number; value: boolean }
  /** Pop the window out (floating in `box`, pinned) or back in with null. */
  | ({ type: "pin"; window: number; box: Rectangle | null } & Placing)
  | { type: "toggleLayout"; workspace: number }
  | { type: "setLayout"; workspace: number; layout: Layout }
  | { type: "toggleScratchpad"; window: number }
  /** Flip the split the window is in: side by side to stacked, or back. */
  | { type: "toggleSplit"; window: number }
  /** Move the window's edges by DX and DY px, as Hyprland's `resizeactive`, or those in `edges` (a pointer's drag). */
  | { type: "resize"; window: number; dx: number; dy: number; edges?: Edges; area?: Rectangle }
  /** Make a tile's box BOX as far as its splits allow, from CURRENT (the same kind of box), dragging EDGES. */
  | { type: "resizeTo"; window: number; box: Rectangle; current: Rectangle; edges: Edges; area?: Rectangle }
  /**
   * Put the line at EDGE of a tile at POSITION (an x, or a y for top and bottom, in the work area), as a drag of
   * its border does; MIN keeps each window at least its smallest size (dwindle.ts's `dividerAt`).
   */
  | { type: "moveEdge"; window: number; edge: Edge; position: number; min?: Record<number, { width: number; height: number }>; area?: Rectangle };

function omit<T>(record: Record<number, T>, drop: (id: number) => boolean): Record<number, T> {
  const kept = Object.entries(record).filter(([id]) => !drop(Number(id)));
  return Object.fromEntries(kept) as Record<number, T>;
}

/** Whether WINDOW tiles on its workspace: neither floating nor put away. */
function isTiled(state: HyprState, window: number): boolean {
  return !state.floating[window] && !state.scratchpad.includes(window) && state.workspaces[window] !== undefined;
}

/**
 * STATE with every workspace's tree holding just its tiled windows. A window
 * missing from its tree splits the most recently focused one in it, or the
 * window that joined just before it when several join at once.
 */
function tidy(state: HyprState, { recent = [], area }: Placing = {}): HyprState {
  const root = area ?? state.area ?? fallbackArea;
  const workspaces = new Set([...Object.values(state.workspaces).map(Number), ...Object.keys(state.trees).map(Number)]);
  let trees = state.trees;
  for (const workspace of workspaces) {
    const want = state.order.filter((id) => state.workspaces[id] === workspace && isTiled(state, id));
    const before = trees[workspace] ?? null;
    let tree = before;
    for (const id of dwindle.leaves(tree)) if (!want.includes(id)) tree = dwindle.remove(tree, id);
    let last: number | null = null;
    for (const id of want) {
      if (dwindle.contains(tree, id)) continue;
      const focused = recent.find((each) => each !== id && dwindle.contains(tree, each)) ?? null;
      tree = dwindle.insert(tree, id, last ?? focused, root);
      last = id;
    }
    if (tree !== before) trees = { ...trees, [workspace]: tree };
    if (!tree && trees[workspace] === null && !want.length) trees = omit(trees, (id) => id === workspace);
  }
  const live = (id: number | null) => (id !== null && state.workspaces[id] !== undefined ? id : null);
  return {
    ...state,
    trees,
    area: area ?? state.area,
    maximized: live(state.maximized),
  };
}

/**
 * New windows join the end of the order and closed ones are forgotten. Ids
 * restart with the compositor, so a new instance forgets every window saved.
 */
function sync(state: HyprState, action: Extract<HyprAction, { type: "sync" }>): HyprState {
  const { windows, workspace, instance } = action;
  if (state.instance !== instance)
    state = {
      ...state,
      workspaces: {},
      order: [],
      trees: {},
      floating: {},
      lastFloating: {},
      fullscreen: null,
      maximized: null,
      clientFullscreen: [],
      pinned: [],
      scratchpad: [],
      instance,
    };
  const live = new Set(windows);
  const isStale = (id: number) => !live.has(id);
  const fresh = windows.filter((id) => !state.order.includes(id));
  const changed =
    fresh.length > 0 ||
    state.order.some(isStale) ||
    Object.keys(state.workspaces).some((id) => isStale(Number(id)));
  if (!changed) return action.area && !sameBox(action.area, state.area) ? { ...state, area: action.area } : state;

  const float = action.float ?? {};
  return tidy(
    {
      ...state,
      order: [...state.order.filter((id) => !isStale(id)), ...fresh],
      workspaces: {
        ...omit(state.workspaces, isStale),
        ...Object.fromEntries(fresh.map((id) => [id, workspace])),
      },
      floating: {
        ...omit(state.floating, isStale),
        ...Object.fromEntries(fresh.filter((id) => float[id]).map((id) => [id, float[id]!])),
      },
      lastFloating: omit(state.lastFloating, isStale),
      scratchpad: state.scratchpad.filter((id) => !isStale(id)),
      clientFullscreen: state.clientFullscreen.filter((id) => !isStale(id)),
      pinned: state.pinned.filter((id) => !isStale(id)),
      fullscreen: state.fullscreen !== null && isStale(state.fullscreen) ? null : state.fullscreen,
    },
    action,
  );
}

function sameBox(a: Rectangle | null, b: Rectangle | null): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** The tree WINDOW tiles in, and its workspace. */
function treeOf(state: HyprState, window: number): { workspace: number; tree: DwindleNode | null } | null {
  const workspace = state.workspaces[window];
  if (workspace === undefined) return null;
  return { workspace, tree: state.trees[workspace] ?? null };
}

function withTree(state: HyprState, workspace: number, tree: DwindleNode | null): HyprState {
  return tree === (state.trees[workspace] ?? null) ? state : { ...state, trees: { ...state.trees, [workspace]: tree } };
}

/** STATE as saved by any version: one saved before trees tiles its windows in their order, as it did. */
export function normalizeHypr(state: HyprState): HyprState {
  if (state.trees && state.lastFloating && state.clientFullscreen && state.pinned && "maximized" in state) return state;
  const filled: HyprState = { ...initialHyprState, ...state, trees: state.trees ?? {} };
  if (state.trees) return filled;
  const root = filled.area ?? fallbackArea;
  const trees: Record<number, DwindleNode | null> = {};
  for (const workspace of new Set(Object.values(filled.workspaces).map(Number))) {
    const tiled = filled.order.filter((id) => Number(filled.workspaces[id]) === workspace && isTiled(filled, id));
    trees[workspace] = dwindle.fromOrder(tiled, root);
  }
  return { ...filled, trees };
}

export function hyprReducer(saved: HyprState, action: HyprAction): HyprState {
  const state = normalizeHypr(saved);
  switch (action.type) {
    case "sync":
      return sync(state, action);

    case "show":
      return {
        ...state,
        shown: { ...state.shown, [action.output]: action.workspace },
        active: action.output,
      };

    case "activate":
      return { ...state, active: action.output };

    case "move":
      // It leaves its tree and splits the focused window of the workspace it goes to.
      return tidy(
        {
          ...state,
          workspaces: { ...state.workspaces, [action.window]: action.workspace },
          scratchpad: state.scratchpad.filter((id) => id !== action.window),
          fullscreen: state.fullscreen === action.window ? null : state.fullscreen,
          maximized: state.maximized === action.window ? null : state.maximized,
        },
        action,
      );

    case "swap": {
      const { first, second } = action;
      const order = state.order.map((id) => (id === first ? second : id === second ? first : id));
      const a = treeOf(state, first);
      const b = treeOf(state, second);
      if (a && b && a.workspace === b.workspace) return withTree({ ...state, order }, a.workspace, dwindle.swap(a.tree, first, second));
      if (!a || !b) return { ...state, order };
      // On two workspaces, each takes the other's place there.
      const across = (tree: DwindleNode | null, from: number, to: number) => dwindle.swap(dwindle.insert(tree, to, from, state.area ?? fallbackArea), from, to);
      let next = { ...state, order, workspaces: { ...state.workspaces, [first]: b.workspace, [second]: a.workspace } };
      next = withTree(next, a.workspace, dwindle.remove(across(a.tree, first, second), first));
      next = withTree(next, b.workspace, dwindle.remove(across(b.tree, second, first), second));
      return next;
    }

    case "float": {
      const rest = omit(state.floating, (id) => id === action.window);
      const floating = action.box ? { ...rest, [action.window]: action.box } : rest;
      const was = state.floating[action.window];
      const lastFloating = action.box ?? was ? { ...state.lastFloating, [action.window]: (action.box ?? was)! } : state.lastFloating;
      const pinned = action.box ? state.pinned : state.pinned.filter((id) => id !== action.window);
      return tidy({ ...state, floating, lastFloating, pinned, maximized: state.maximized === action.window ? null : state.maximized }, action);
    }

    case "fullscreen":
      return { ...state, fullscreen: action.window, maximized: action.window !== null && state.maximized === action.window ? null : state.maximized };

    case "maximize":
      return { ...state, maximized: action.window, fullscreen: action.window !== null && state.fullscreen === action.window ? null : state.fullscreen };

    case "clientFullscreen": {
      const rest = state.clientFullscreen.filter((id) => id !== action.window);
      return { ...state, clientFullscreen: action.value ? [...rest, action.window] : rest };
    }

    case "pin": {
      const rest = state.pinned.filter((id) => id !== action.window);
      if (!action.box) {
        return tidy({ ...state, pinned: rest, floating: omit(state.floating, (id) => id === action.window) }, action);
      }
      const floating = { ...state.floating, [action.window]: action.box };
      return tidy({ ...state, pinned: [...rest, action.window], floating, fullscreen: state.fullscreen === action.window ? null : state.fullscreen }, action);
    }

    case "toggleLayout": {
      const current = state.layouts[action.workspace] ?? "dwindle";
      const next: Layout = current === "dwindle" ? "master" : "dwindle";
      return { ...state, layouts: { ...state.layouts, [action.workspace]: next } };
    }

    case "setLayout":
      return { ...state, layouts: { ...state.layouts, [action.workspace]: action.layout } };

    case "toggleScratchpad": {
      const stashed = state.scratchpad.includes(action.window);
      const scratchpad = stashed
        ? state.scratchpad.filter((id) => id !== action.window)
        : [...state.scratchpad, action.window];
      return tidy({ ...state, scratchpad });
    }

    case "toggleSplit": {
      const found = treeOf(state, action.window);
      return found ? withTree(state, found.workspace, dwindle.toggleSplit(found.tree, action.window)) : state;
    }

    case "resize": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      return withTree(state, found.workspace, dwindle.resize(found.tree, action.window, action.dx, action.dy, root, action.edges));
    }

    case "resizeTo": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      return withTree(state, found.workspace, dwindle.resizeTo(found.tree, action.window, action.box, action.current, action.edges, root));
    }

    case "moveEdge": {
      const found = treeOf(state, action.window);
      if (!found) return state;
      const root = action.area ?? state.area ?? fallbackArea;
      const minimum = (window: number) => action.min?.[window] ?? { width: 0, height: 0 };
      return withTree(state, found.workspace, dwindle.moveEdge(found.tree, action.window, action.edge, action.position, root, minimum));
    }
  }
}
