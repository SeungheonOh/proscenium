// The hypr world's dwindle tree and the reducer that keeps it, as Hyprland's dwindle behaves with Omarchy's
// preserve_split and force_split = 2. Run: node --test examples/hypr/dwindle.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "../../sdk/node_modules/esbuild/lib/main.js";

// The sources are TypeScript importing each other as .js: bundle them for node.
async function load(file) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    external: ["proscenium"],
  });
  return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
}

const dwindle = await load("./dwindle.ts");
const { hyprReducer, initialHyprState, normalizeHypr } = await load("./state.ts");

const area = { x: 0, y: 0, width: 1920, height: 1200 };
const gaps = { gap: 10, outer: 10 };
const boxes = (tree) => Object.fromEntries(dwindle.layout(tree, area, gaps));

test("a new window splits the focused one, second, side by side when it is wider than tall", () => {
  let tree = dwindle.insert(null, 1, null, area);
  tree = dwindle.insert(tree, 2, 1, area);
  assert.deepEqual(boxes(tree), {
    1: { x: 10, y: 10, width: 945, height: 1180 },
    2: { x: 965, y: 10, width: 945, height: 1180 },
  });
  // 2's half is taller than wide: 3 goes under it. Then focusing 1 and opening 4 splits 1, stacked too.
  tree = dwindle.insert(tree, 3, 2, area);
  tree = dwindle.insert(tree, 4, 1, area);
  assert.deepEqual(boxes(tree), {
    1: { x: 10, y: 10, width: 945, height: 585 },
    4: { x: 10, y: 605, width: 945, height: 585 },
    2: { x: 965, y: 10, width: 945, height: 585 },
    3: { x: 965, y: 605, width: 945, height: 585 },
  });
  assert.deepEqual(dwindle.leaves(tree), [1, 4, 2, 3]);
});

test("visible gaps are exactly the gap between windows and the outer gap at the edges", () => {
  let tree = dwindle.fromOrder([1, 2, 3, 4, 5], area);
  const placed = [...dwindle.layout(tree, area, gaps).values()];
  for (const box of placed) {
    for (const other of placed) {
      if (box === other) continue;
      const vertical = other.y < box.y + box.height && box.y < other.y + other.height;
      if (vertical && other.x >= box.x + box.width) assert.ok(other.x - (box.x + box.width) >= 10);
    }
    assert.ok(box.x >= 10 && box.y >= 10 && box.x + box.width <= 1910 && box.y + box.height <= 1190);
  }
  // Neighbours side by side meet exactly 10 px apart.
  const [a, b] = placed;
  assert.equal(b.x - (a.x + a.width), 10);
});

test("the split keeps its orientation when its box changes shape (preserve_split)", () => {
  let tree = dwindle.fromOrder([1, 2, 3], area);
  // 2 | 3 stacked on the right. Shrinking the left half makes the right box wide; it stays stacked.
  tree = dwindle.resize(tree, 1, -700, 0, area);
  const placed = boxes(tree);
  assert.equal(placed[2].x, placed[3].x);
  assert.ok(placed[3].y > placed[2].y);
});

test("togglesplit flips the parent of the window", () => {
  let tree = dwindle.fromOrder([1, 2], area);
  tree = dwindle.toggleSplit(tree, 2);
  const placed = boxes(tree);
  assert.deepEqual(placed[1], { x: 10, y: 10, width: 1900, height: 585 });
  assert.deepEqual(placed[2], { x: 10, y: 605, width: 1900, height: 585 });
  // A lone window has no split to flip.
  assert.deepEqual(dwindle.toggleSplit(dwindle.insert(null, 7, null, area), 7), { kind: "leaf", window: 7 });
});

test("resize from the keyboard moves the nearest split on each axis, ratio 0.1..1.9", () => {
  let tree = dwindle.fromOrder([1, 2], area);
  tree = dwindle.resize(tree, 1, 100, 0, area);
  assert.equal(tree.ratio, 1 + 200 / 1920);
  // Either window moves the same divider, the same way: Super+equal moves it right from either side.
  tree = dwindle.resize(tree, 2, 100, 0, area);
  assert.equal(boxes(tree)[1].width, 945 + 200);
  // A window spanning the full height cannot grow vertically.
  assert.equal(dwindle.resize(tree, 1, 0, 100, area), tree);
  tree = dwindle.resize(tree, 1, 10000, 0, area);
  assert.equal(tree.ratio, 1.9);
  tree = dwindle.resize(tree, 1, -10000, 0, area);
  assert.equal(tree.ratio, 0.1);
});

test("a dragged edge moves the split on that side, the other edge staying put", () => {
  // 1 | (2 | 3): drag 2's left edge left by 100: the outer split moves and 2's right edge stays.
  let tree = dwindle.insert(dwindle.insert(dwindle.insert(null, 1, null, area), 2, 1, area), 3, 2, { ...area, height: 400 });
  const before = boxes(tree);
  const current = dwindle.layout(tree, area, { gap: 0, outer: 0 }).get(2);
  tree = dwindle.resizeTo(tree, 2, { ...current, x: current.x - 100, width: current.width + 100 }, current, { left: true }, area);
  const after = boxes(tree);
  assert.equal(after[2].x, before[2].x - 100);
  assert.equal(after[2].x + after[2].width, before[2].x + before[2].width);
  assert.equal(after[1].width, before[1].width - 100);
});

test("closing a window promotes its sibling; swap exchanges two leaves", () => {
  let tree = dwindle.fromOrder([1, 2, 3], area);
  tree = dwindle.remove(tree, 2);
  assert.deepEqual(dwindle.leaves(tree), [1, 3]);
  assert.deepEqual(boxes(tree)[3], { x: 965, y: 10, width: 945, height: 1180 });
  tree = dwindle.swap(tree, 1, 3);
  assert.deepEqual(dwindle.leaves(tree), [3, 1]);
  assert.equal(dwindle.remove(dwindle.remove(tree, 1), 3), null);
});

test("the reducer splits the most recently focused tile, and a moved window joins at the focused tile there", () => {
  const sync = (state, windows, recent) => hyprReducer(state, { type: "sync", windows, workspace: 1, instance: "i", recent, area });
  let state = sync(initialHyprState, [1], []);
  state = sync(state, [1, 2], [1]);
  state = sync(state, [1, 2, 3], [2, 1]);
  // Focus 1, open 4: 4 splits 1.
  state = sync(state, [1, 2, 3, 4], [1, 3, 2]);
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 4, 2, 3]);
  // Floating takes a window out of the tree; tiling it again splits the focused window.
  state = hyprReducer(state, { type: "float", window: 4, box: { x: 0, y: 0, width: 100, height: 100 } });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 2, 3]);
  state = hyprReducer(state, { type: "float", window: 4, box: null, recent: [4, 3], area });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 2, 3, 4]);
  assert.deepEqual(state.lastFloating[4], { x: 0, y: 0, width: 100, height: 100 });
  // To workspace 2 and back.
  state = hyprReducer(state, { type: "move", window: 2, workspace: 2, area });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 3, 4]);
  assert.deepEqual(dwindle.leaves(state.trees[2]), [2]);
  state = hyprReducer(state, { type: "move", window: 2, workspace: 1, recent: [1], area });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 2, 3, 4]);
  // Closing goes from the tree; new windows that the rules float never join it.
  state = sync(state, [1, 3, 4], [3]);
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 3, 4]);
  state = hyprReducer(state, { type: "sync", windows: [1, 3, 4, 9], workspace: 1, instance: "i", area, float: { 9: { x: 1, y: 1, width: 5, height: 5 } } });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [1, 3, 4]);
  assert.ok(state.floating[9]);
});

test("a session saved before trees tiles in its saved order, each window splitting the one before", () => {
  const saved = {
    workspaces: { 1: 1, 12: 1, 14: 1, 20: 2 },
    shown: {},
    order: [12, 1, 14, 20],
    floating: { 14: { x: 5, y: 5, width: 50, height: 50 } },
    layouts: {},
    fullscreen: null,
    scratchpad: [],
    active: null,
    instance: "i",
  };
  const state = normalizeHypr(saved);
  assert.deepEqual(dwindle.leaves(state.trees[1]), [12, 1]);
  assert.deepEqual(dwindle.leaves(state.trees[2]), [20]);
  assert.equal(state.maximized, null);
  assert.deepEqual(state.pinned, []);
  // And it acts on as any other.
  const next = hyprReducer(saved, { type: "sync", windows: [1, 12, 14, 20, 21], workspace: 1, instance: "i", recent: [1], area });
  assert.deepEqual(dwindle.leaves(next.trees[1]), [12, 1, 21]);
  assert.equal(normalizeHypr(next), next);
});
