/**
 * Hyprland's dwindle layout, as a tree: every tiled window of a workspace is a
 * leaf, and every split halves (or, resized, shares out) its box between two
 * children. Pure functions over plain data, so a tree saves as JSON.
 *
 * As Hyprland does it, with Omarchy's `preserve_split = true, force_split = 2`:
 * - a new window splits the focused window's leaf and becomes its second
 *   child, right or below;
 * - the split goes side by side when that leaf's box is wider than tall, and
 *   keeps that orientation from then on, until `toggleSplit` flips it;
 * - a split's ratio runs from 0.1 to 1.9, 1 being half;
 * - a window going promotes its sibling into its parent's place.
 *
 * Boxes are in the work area's coordinates: the root is the whole work area
 * and gaps are taken from each window's box, as Hyprland does, so a ratio
 * means the same in any gaps.
 */

import type { Rectangle } from "proscenium";

export type DwindleNode =
  | { kind: "leaf"; window: number }
  /** STACKED puts A above B, and otherwise A left of B; A takes RATIO / 2 of the box. */
  | { kind: "split"; stacked: boolean; ratio: number; a: DwindleNode; b: DwindleNode };

/** Hyprland's bounds for a split's ratio. */
export const minRatio = 0.1;
export const maxRatio = 1.9;

/** Which edges of a window a resize moves; none, from the keyboard, moves the nearest split on each axis. */
export interface Edges {
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

const clampRatio = (ratio: number) => Math.min(Math.max(ratio, minRatio), maxRatio);

function leaf(window: number): DwindleNode {
  return { kind: "leaf", window };
}

/** The windows of TREE, first to last: left before right, top before bottom. */
export function leaves(tree: DwindleNode | null): number[] {
  if (!tree) return [];
  if (tree.kind === "leaf") return [tree.window];
  return [...leaves(tree.a), ...leaves(tree.b)];
}

export function contains(tree: DwindleNode | null, window: number): boolean {
  if (!tree) return false;
  if (tree.kind === "leaf") return tree.window === window;
  return contains(tree.a, window) || contains(tree.b, window);
}

/** The boxes a split gives its two children, as Hyprland cuts them. */
function cut(node: DwindleNode & { kind: "split" }, box: Rectangle): [Rectangle, Rectangle] {
  if (node.stacked) {
    const top = (box.height / 2) * node.ratio;
    return [
      { ...box, height: top },
      { ...box, y: box.y + top, height: box.height - top },
    ];
  }
  const left = (box.width / 2) * node.ratio;
  return [
    { ...box, width: left },
    { ...box, x: box.x + left, width: box.width - left },
  ];
}

/** Every node's box in ROOT, gaps not taken: what splits and resizes measure. */
function nodeBoxes(tree: DwindleNode, root: Rectangle, into = new Map<DwindleNode, Rectangle>()): Map<DwindleNode, Rectangle> {
  into.set(tree, root);
  if (tree.kind === "split") {
    const [a, b] = cut(tree, root);
    nodeBoxes(tree.a, a, into);
    nodeBoxes(tree.b, b, into);
  }
  return into;
}

/** The path from the root down to WINDOW's leaf, root first; empty if it is not in TREE. */
function pathTo(tree: DwindleNode, window: number): DwindleNode[] {
  if (tree.kind === "leaf") return tree.window === window ? [tree] : [];
  for (const child of [tree.a, tree.b]) {
    const below = pathTo(child, window);
    if (below.length) return [tree, ...below];
  }
  return [];
}

/** TREE with the node AT replaced by what MAKE makes of it. */
function replace(tree: DwindleNode, at: DwindleNode, make: (node: DwindleNode) => DwindleNode | null): DwindleNode | null {
  if (tree === at) return make(tree);
  if (tree.kind === "leaf") return tree;
  const a = replace(tree.a, at, make);
  const b = replace(tree.b, at, make);
  if (a === tree.a && b === tree.b) return tree;
  // A child gone leaves the other in the split's place.
  if (!a) return b;
  if (!b) return a;
  return { ...tree, a, b };
}

/**
 * TREE with WINDOW in it, splitting AT's leaf (the focused window), or the last
 * leaf when AT is not in it. ROOT is the work area, which the split's
 * orientation is measured in.
 */
export function insert(tree: DwindleNode | null, window: number, at: number | null, root: Rectangle): DwindleNode {
  if (!tree) return leaf(window);
  if (contains(tree, window)) return tree;
  const target = at !== null && contains(tree, at) ? at : leaves(tree).at(-1)!;
  const path = pathTo(tree, target);
  const node = path.at(-1)!;
  const box = nodeBoxes(tree, root).get(node)!;
  // Side by side when wider than tall (Hyprland's split_width_multiplier is 1).
  const stacked = !(box.width > box.height);
  return replace(tree, node, (old) => ({ kind: "split", stacked, ratio: 1, a: old, b: leaf(window) }))!;
}

/** TREE without WINDOW: its sibling takes its parent's place. */
export function remove(tree: DwindleNode | null, window: number): DwindleNode | null {
  if (!tree) return null;
  const node = pathTo(tree, window).at(-1);
  return node ? replace(tree, node, () => null) : tree;
}

/** TREE with FIRST and SECOND in each other's places. */
export function swap(tree: DwindleNode | null, first: number, second: number): DwindleNode | null {
  if (!tree || !contains(tree, first) || !contains(tree, second)) return tree;
  const walk = (node: DwindleNode): DwindleNode => {
    if (node.kind === "leaf") return node.window === first ? leaf(second) : node.window === second ? leaf(first) : node;
    return { ...node, a: walk(node.a), b: walk(node.b) };
  };
  return walk(tree);
}

/** TREE with the split holding WINDOW turned the other way: side by side to stacked, or back. */
export function toggleSplit(tree: DwindleNode | null, window: number): DwindleNode | null {
  if (!tree) return tree;
  const path = pathTo(tree, window);
  const parent = path.at(-2);
  if (!parent || parent.kind !== "split") return tree;
  return replace(tree, parent, (node) => (node.kind === "split" ? { ...node, stacked: !node.stacked } : node));
}

/** Whether A and B are within a pixel: edges that meet. */
const sticks = (a: number, b: number) => Math.abs(a - b) < 1;

/**
 * TREE with WINDOW's edges moved by DX and DY, as Hyprland's dwindle resizes
 * (`resizeactive`, smart_resizing on): EDGES says which edges a pointer took
 * hold of; with none, as from the keyboard, the nearest split on each axis
 * moves by the amount, DX to the right and DY down. A window spanning the
 * whole work area one way cannot be resized that way.
 */
export function resize(tree: DwindleNode | null, window: number, dx: number, dy: number, root: Rectangle, edges: Edges = {}): DwindleNode | null {
  if (!tree) return tree;
  const path = pathTo(tree, window);
  if (path.length < 2) return tree;
  const boxes = nodeBoxes(tree, root);
  const box = boxes.get(path.at(-1)!)!;
  const atLeft = sticks(box.x, root.x);
  const atRight = sticks(box.x + box.width, root.x + root.width);
  const atTop = sticks(box.y, root.y);
  const atBottom = sticks(box.y + box.height, root.y + root.height);
  if (atLeft && atRight) dx = 0;
  if (atTop && atBottom) dy = 0;

  const none = !edges.left && !edges.right && !edges.top && !edges.bottom;
  // An edge on the work area's border cannot move, so the other one does.
  const left = edges.left || atRight;
  const right = edges.right || atLeft;
  const top = edges.top || atBottom;
  const bottom = edges.bottom || atTop;

  // Walking up from the window, each axis's outer split is the first whose divider is on the side that moves,
  // and its inner split one passed on the way there, whose divider is on the other side.
  type Found = { node: DwindleNode & { kind: "split" }; child: DwindleNode };
  let vOuter: Found | null = null;
  let vInner: Found | null = null;
  let hOuter: Found | null = null;
  let hInner: Found | null = null;
  for (let index = path.length - 1; index > 0; index--) {
    const child = path[index]!;
    const node = path[index - 1]! as DwindleNode & { kind: "split" };
    const second = node.b === child;
    if (!vOuter && node.stacked && (none || (top && second) || (bottom && !second))) vOuter = { node, child };
    else if (!vOuter && !vInner && node.stacked) vInner = { node, child };
    else if (!hOuter && !node.stacked && (none || (left && second) || (right && !second))) hOuter = { node, child };
    else if (!hOuter && !hInner && !node.stacked) hInner = { node, child };
    if (vOuter && hOuter) break;
  }

  const ratios = new Map<DwindleNode, number>();
  // The boxes of the nodes on the path once RATIOS are set: the inner split lies inside the outer one.
  const along = () => {
    const out = new Map<DwindleNode, Rectangle>([[path[0]!, root]]);
    for (let index = 0; index < path.length - 1; index++) {
      const node = path[index]! as DwindleNode & { kind: "split" };
      const [a, b] = cut({ ...node, ratio: ratios.get(node) ?? node.ratio }, out.get(node)!);
      out.set(path[index + 1]!, node.a === path[index + 1] ? a : b);
    }
    return out;
  };
  // The outer split takes the move; the inner one is then set so the window's other edge stays where it was.
  const apply = (outer: Found | null, inner: Found | null, delta: number, axis: "x" | "y") => {
    if (!outer || delta === 0) return;
    const size = axis === "x" ? "width" : "height";
    const outerSize = boxes.get(outer.node)![size];
    if (outerSize <= 0) return;
    ratios.set(outer.node, clampRatio(outer.node.ratio + (delta * 2) / outerSize));
    if (!inner) return;
    const original = boxes.get(inner.child)![size];
    const parent = along().get(inner.node)![size];
    if (parent <= 0) return;
    const ratio = inner.node.a === inner.child ? ((original - delta) / parent) * 2 : 2 - ((original + delta) / parent) * 2;
    ratios.set(inner.node, clampRatio(ratio));
  };
  apply(hOuter, hInner, dx, "x");
  apply(vOuter, vInner, dy, "y");
  return ratios.size ? withRatios(tree, ratios) : tree;
}

/** TREE with the splits in RATIOS set to them. */
function withRatios(tree: DwindleNode, ratios: Map<DwindleNode, number>): DwindleNode {
  if (tree.kind === "leaf") return tree;
  const a = withRatios(tree.a, ratios);
  const b = withRatios(tree.b, ratios);
  const ratio = ratios.get(tree) ?? tree.ratio;
  if (a === tree.a && b === tree.b && ratio === tree.ratio) return tree;
  return { ...tree, a, b, ratio };
}

/**
 * TREE with WINDOW's box made BOX, as a pointer dragging EDGES asks, as far
 * as the splits allow: what a drag of a tile's border calls on every move.
 * BOX and the window's current box are the same kind (with or without gaps).
 */
export function resizeTo(tree: DwindleNode | null, window: number, box: Rectangle, current: Rectangle, edges: Edges, root: Rectangle): DwindleNode | null {
  const dx = edges.left ? box.x - current.x : edges.right ? box.x + box.width - (current.x + current.width) : 0;
  const dy = edges.top ? box.y - current.y : edges.bottom ? box.y + box.height - (current.y + current.height) : 0;
  return resize(tree, window, dx, dy, root, edges);
}

/** One side of a window. */
export type Edge = "left" | "right" | "top" | "bottom";

/** The split a window's edge belongs to: the line between its two children, which a drag of that edge moves. */
export interface Divider {
  /** The split's box in the work area, gaps not taken. */
  box: Rectangle;
  /** Whether its line runs across (one child above the other), so it moves up and down. */
  stacked: boolean;
  /** Where the line is: an x, or a y when stacked, in the work area. */
  position: number;
  /** How far the line may go either way, the smallest sizes of both sides and Hyprland's ratio bounds kept. */
  min: number;
  max: number;
}

/** The least width and height a window takes; nothing by default. */
export type MinimumSize = (window: number) => { width: number; height: number };
const noMinimum: MinimumSize = () => ({ width: 0, height: 0 });

/** The least NODE can be along an axis (`stacked` for heights): its windows side by side add up, stacked ones not. */
function least(node: DwindleNode, stacked: boolean, minimum: MinimumSize): number {
  if (node.kind === "leaf") {
    const size = minimum(node.window);
    return stacked ? size.height : size.width;
  }
  const [a, b] = [least(node.a, stacked, minimum), least(node.b, stacked, minimum)];
  return node.stacked === stacked ? a + b : Math.max(a, b);
}

/** The nearest split above WINDOW's leaf whose line is that EDGE of its box; null at the work area's border. */
function splitOf(tree: DwindleNode, window: number, edge: Edge): (DwindleNode & { kind: "split" }) | null {
  const path = pathTo(tree, window);
  const stacked = edge === "top" || edge === "bottom";
  // The window lies before the line (in A) for its right or bottom edge, after it (in B) for its left or top.
  const before = edge === "right" || edge === "bottom";
  for (let index = path.length - 2; index >= 0; index--) {
    const node = path[index]!;
    if (node.kind !== "split" || node.stacked !== stacked) continue;
    if ((node.a === path[index + 1]) === before) return node;
  }
  return null;
}

/** NODE's line in BOX, its box: where it is and how far it can go, MINIMUM kept on both sides. */
function dividerOf(node: DwindleNode & { kind: "split" }, box: Rectangle, minimum: MinimumSize): Divider {
  const [start, span] = node.stacked ? [box.y, box.height] : [box.x, box.width];
  const position = start + (span / 2) * node.ratio;
  const min = Math.max(start + (span / 2) * minRatio, start + least(node.a, node.stacked, minimum));
  const max = Math.min(start + (span / 2) * maxRatio, start + span - least(node.b, node.stacked, minimum));
  // Where it is now is always within reach, so taking hold of it never moves it.
  return { box, stacked: node.stacked, position, min: Math.min(min, position), max: Math.max(max, position) };
}

/**
 * The split that EDGE of WINDOW's tile belongs to, with where its line is and how far it can go; null if the
 * edge lies on the work area's border (or the window is not in TREE), where a drag moves nothing. MINIMUM
 * keeps each window at least its own smallest size, as the client asks.
 */
export function dividerAt(tree: DwindleNode | null, window: number, edge: Edge, root: Rectangle, minimum: MinimumSize = noMinimum): Divider | null {
  if (!tree || !contains(tree, window)) return null;
  const node = splitOf(tree, window, edge);
  if (!node) return null;
  return dividerOf(node, nodeBoxes(tree, root).get(node)!, minimum);
}

/** TREE with NODE's line at POSITION, as far as DIVIDER (its bounds) lets it. */
function placeLine(tree: DwindleNode, node: DwindleNode & { kind: "split" }, divider: Divider, position: number): DwindleNode {
  const [start, span] = divider.stacked ? [divider.box.y, divider.box.height] : [divider.box.x, divider.box.width];
  if (span <= 0) return tree;
  const at = Math.min(Math.max(position, divider.min), divider.max);
  const ratio = clampRatio(((at - start) / span) * 2);
  return ratio === node.ratio ? tree : withRatios(tree, new Map([[node, ratio]]));
}

/**
 * TREE with the line at EDGE of WINDOW's tile put at POSITION (an x, or a y for a top or bottom edge, in the
 * work area ROOT), as far as `dividerAt`'s bounds let it: what a pointer dragging a tile's border calls on every
 * move. The same tree if the edge has no split.
 */
export function moveEdge(
  tree: DwindleNode | null,
  window: number,
  edge: Edge,
  position: number,
  root: Rectangle,
  minimum: MinimumSize = noMinimum,
): DwindleNode | null {
  const divider = tree ? dividerAt(tree, window, edge, root, minimum) : null;
  if (!tree || !divider) return tree;
  return placeLine(tree, splitOf(tree, window, edge)!, divider, position);
}

/** A split's line, as a pointer takes hold of it between the windows on either side. */
export interface SplitLine extends Divider {
  /** Where the split is in the tree: the children taken from the root down to it, "a" or "b" each, "" for the root. */
  path: string;
}

/** The split at PATH in TREE (see `SplitLine`), or null. */
function splitAt(tree: DwindleNode, path: string): (DwindleNode & { kind: "split" }) | null {
  let node = tree;
  for (const step of path) {
    if (node.kind !== "split") return null;
    node = step === "a" ? node.a : node.b;
  }
  return node.kind === "split" ? node : null;
}

/** Every split's line in TREE laid out in ROOT, outermost first, each with its bounds as `dividerAt` gives them. */
export function splitLines(tree: DwindleNode | null, root: Rectangle, minimum: MinimumSize = noMinimum): SplitLine[] {
  const lines: SplitLine[] = [];
  const walk = (node: DwindleNode, box: Rectangle, path: string) => {
    if (node.kind !== "split") return;
    lines.push({ path, ...dividerOf(node, box, minimum) });
    const [a, b] = cut(node, box);
    walk(node.a, a, path + "a");
    walk(node.b, b, path + "b");
  };
  if (tree) walk(tree, root, "");
  return lines;
}

/** TREE with the line of the split at PATH put at POSITION, as far as its bounds let it; the same tree if there is none. */
export function moveSplit(tree: DwindleNode | null, path: string, position: number, root: Rectangle, minimum: MinimumSize = noMinimum): DwindleNode | null {
  const node = tree ? splitAt(tree, path) : null;
  if (!tree || !node) return tree;
  return placeLine(tree, node, dividerOf(node, nodeBoxes(tree, root).get(node)!, minimum), position);
}

/**
 * TREE with WINDOW taken out and put back beside AT, as Hyprland's dwindle drops a dragged window: the split
 * goes side by side when AT's box is wider than tall, else stacked, and FIRST puts WINDOW left of (or above)
 * AT, where the pointer let go of it over AT's first half. The same tree if AT is not in it, or is WINDOW.
 */
export function insertBeside(tree: DwindleNode | null, window: number, at: number, first: boolean, root: Rectangle): DwindleNode | null {
  if (window === at) return tree;
  const without = remove(tree, window);
  if (!without || !contains(without, at)) return tree;
  const node = pathTo(without, at).at(-1)!;
  const box = nodeBoxes(without, root).get(node)!;
  const stacked = !(box.width > box.height);
  return replace(without, node, (old) => ({ kind: "split", stacked, ratio: 1, a: first ? leaf(window) : old, b: first ? old : leaf(window) }))!;
}

/** Gaps as Omarchy's Hyprland keeps them: GAP between windows (twice gaps_in) and OUTER from the work area's edges. */
export interface Gaps {
  gap: number;
  outer: number;
}

/** Where each window of TREE shows in ROOT, the work area, with GAPS taken out of its node's box, in whole pixels. */
export function layout(tree: DwindleNode | null, root: Rectangle, gaps: Gaps): Map<number, Rectangle> {
  const nodes = new Map<number, Rectangle>();
  if (tree) for (const [node, box] of nodeBoxes(tree, root)) if (node.kind === "leaf") nodes.set(node.window, box);
  return withGaps(nodes, root, gaps);
}

/**
 * Windows' boxes in ROOT, the work area, as tiles cut them, gaps not taken, with GAPS taken out, in whole pixels:
 * each edge on the work area's border keeps the outer gap from it, and one between windows half the gap.
 */
export function withGaps(nodes: ReadonlyMap<number, Rectangle>, root: Rectangle, { gap, outer }: Gaps): Map<number, Rectangle> {
  const out = new Map<number, Rectangle>();
  for (const [window, box] of nodes) {
    const inset = (edge: number, border: number) => (sticks(edge, border) ? outer : gap / 2);
    const x0 = Math.round(box.x + inset(box.x, root.x));
    const y0 = Math.round(box.y + inset(box.y, root.y));
    const x1 = Math.round(box.x + box.width - inset(box.x + box.width, root.x + root.width));
    const y1 = Math.round(box.y + box.height - inset(box.y + box.height, root.y + root.height));
    out.set(window, { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) });
  }
  return out;
}

/**
 * A tree of WINDOWS in this order, each splitting the one before: how a
 * workspace saved before trees, which tiled in order, comes back.
 */
export function fromOrder(windows: readonly number[], root: Rectangle): DwindleNode | null {
  let tree: DwindleNode | null = null;
  let last: number | null = null;
  for (const window of windows) {
    tree = insert(tree, window, last, root);
    last = window;
  }
  return tree;
}

/** Whether VALUE is a tree as this file makes them: a saved one is checked before use. */
export function isTree(value: unknown): value is DwindleNode {
  if (!value || typeof value !== "object") return false;
  const node = value as Record<string, unknown>;
  if (node.kind === "leaf") return typeof node.window === "number" || typeof node.window === "string";
  return (
    node.kind === "split" &&
    typeof node.stacked === "boolean" &&
    typeof node.ratio === "number" &&
    Number.isFinite(node.ratio) &&
    isTree(node.a) &&
    isTree(node.b)
  );
}
