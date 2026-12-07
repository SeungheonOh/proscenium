// The hypr world's dwindle tree and the reducer that keeps it, as Hyprland's dwindle behaves with Omarchy's
// preserve_split and force_split = 2. Run: node --test examples/hypr/dwindle.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "../../sdk/node_modules/esbuild/lib/main.js";

// The SDK's names, read from its built declarations: it is never loaded, so no test can reach a compositor.
const sdkDir = new URL("../../sdk/dist/", import.meta.url);
const sdkNames = [...new Set(
  readdirSync(sdkDir)
    .filter((file) => file.endsWith(".d.ts"))
    .flatMap((file) => [...readFileSync(new URL(file, sdkDir), "utf8").matchAll(/export (?:declare )?(?:function|const|let|class|enum) (\w+)/g)])
    .map((match) => match[1]),
)];

// The sources are TypeScript importing each other as .js: bundle them for node.
async function load(file) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    // The meta world's state reaches the deck's provider, and so React; the SDK it reaches is never called here,
    // so it is a stand-in.
    nodePaths: [fileURLToPath(new URL("../../sdk/node_modules", import.meta.url))],
    jsx: "automatic",
    plugins: [{
      name: "no-sdk",
      setup(build) {
        build.onResolve({ filter: /^proscenium$/ }, () => ({ path: "proscenium", namespace: "stub" }));
        // A file imported for its path (`?url`), as the Omarchy world's rules reach: a path is all it gives.
        build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: "url" }));
        build.onLoad({ filter: /.*/, namespace: "url" }, (args) => ({ contents: `export default ${JSON.stringify(args.path)};`, loader: "js" }));
        // Every name it exports, each a function giving nothing.
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "const none = () => ({});\n" + sdkNames.map((name) => `export const ${name} = none;`).join("\n"),
          loader: "js",
        }));
      },
    }],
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

test("a minimized window leaves its room and its tree, and comes back into the room it is restored to", async () => {
  const { metaReducer, initialMetaState, minimizedRoom } = await load("../meta/state.ts");
  const { roomInfo } = await load("../meta/worlds.ts");
  const room = roomInfo({ width: 1920, height: 1200 }, area);
  const info = (parent = null) => ({ width: 800, height: 600, minWidth: 0, minHeight: 0, maxWidth: 0, maxHeight: 0, parent, appId: "foot", title: "" });
  const env = { outputs: [], windows: { 1: info(), 2: info(), 3: info(2) }, room };
  const step = (state, action) => metaReducer(state, { ...action, env });
  let state = step(initialMetaState, { type: "addRoom", x: 2000, y: 0, size: { width: 1920, height: 1200 } });
  state = step(state, { type: "sync", windows: [1, 2, 3], room: 1, instance: "a" });
  const tiled = (state, id) => dwindle.leaves(state.worlds[id].state.trees[1] ?? null);
  assert.deepEqual(tiled(state, 1).sort(), [1, 2]);

  // Its dialog goes with it, and the tree closes over the gap.
  state = step(state, { type: "minimize", window: 2 });
  assert.equal(state.roomOf[2], minimizedRoom);
  assert.equal(state.roomOf[3], minimizedRoom);
  assert.deepEqual(tiled(state, 1), [1]);
  assert.deepEqual(state.minimized, [{ window: 2, room: 1 }]);
  // A sync with every window still there keeps it waiting.
  state = step(state, { type: "sync", windows: [1, 2, 3], room: 1, instance: "a" });
  assert.equal(state.roomOf[2], minimizedRoom);

  // Restored to the workspace on screen, not the one it left.
  state = step(state, { type: "restore", window: 2, room: 2 });
  assert.equal(state.roomOf[2], 2);
  assert.equal(state.roomOf[3], 2);
  assert.deepEqual(tiled(state, 2), [2]);
  assert.deepEqual(state.minimized, []);
});

test("a tile's border finds its split and moves it, kept to the windows' smallest sizes", () => {
  // 1 | (2 over 3): 2's left edge is the root's line, its bottom edge the line between 2 and 3.
  let tree = dwindle.insert(null, 1, null, area);
  tree = dwindle.insert(tree, 2, 1, area);
  tree = dwindle.insert(tree, 3, 2, area);
  assert.equal(dwindle.dividerAt(tree, 2, "top", area), null);
  assert.equal(dwindle.dividerAt(tree, 1, "left", area), null);
  const left = dwindle.dividerAt(tree, 2, "left", area);
  assert.deepEqual({ stacked: left.stacked, position: left.position }, { stacked: false, position: 960 });
  assert.equal(dwindle.dividerAt(tree, 1, "right", area).position, 960);
  assert.deepEqual(dwindle.dividerAt(tree, 2, "bottom", area).position, 600);

  tree = dwindle.moveEdge(tree, 2, "left", 1200, area);
  assert.equal(boxes(tree)[1].width, 1200 - 10 - 5);
  tree = dwindle.moveEdge(tree, 3, "top", 300, area);
  assert.equal(boxes(tree)[2].height, 300 - 10 - 5);
  // Past Hyprland's bounds, or a window's smallest size, it stops.
  tree = dwindle.moveEdge(tree, 1, "right", 5, area);
  assert.equal(dwindle.dividerAt(tree, 1, "right", area).position, 96);
  const minimum = (window) => (window === 1 ? { width: 400, height: 0 } : { width: 0, height: 0 });
  tree = dwindle.moveEdge(tree, 1, "right", 1000, area, minimum);
  tree = dwindle.moveEdge(tree, 1, "right", 5, area, minimum);
  assert.equal(dwindle.dividerAt(tree, 1, "right", area).position, 400);
});

test("every split's line is found by its path, and moves as a drag of it asks, kept in its bounds", () => {
  // 1 | (2 over 3)
  let tree = dwindle.fromOrder([1, 2, 3], area);
  const lines = dwindle.splitLines(tree, area);
  assert.deepEqual(lines.map(({ path, stacked, position }) => ({ path, stacked, position })), [
    { path: "", stacked: false, position: 960 },
    { path: "b", stacked: true, position: 600 },
  ]);
  // The line between 2 and 3 spans 2 and 3's half only.
  assert.deepEqual(lines[1].box, { x: 960, y: 0, width: 960, height: 1200 });
  tree = dwindle.moveSplit(tree, "", 1300.5, area);
  assert.ok(Math.abs(dwindle.splitLines(tree, area)[0].position - 1300.5) < 1e-9);
  assert.equal(boxes(tree)[2].x, Math.round(1300.5 + 5));
  // Past the ratio's bound it stops dead, and comes back from where the pointer is, not from where it stopped.
  tree = dwindle.moveSplit(tree, "", 1919, area);
  assert.ok(Math.abs(dwindle.splitLines(tree, area)[0].position - 960 * 1.9) < 1e-9);
  tree = dwindle.moveSplit(tree, "", 1000, area);
  assert.ok(Math.abs(dwindle.splitLines(tree, area)[0].position - 1000) < 1e-9);
  // A window's smallest size keeps it from going further, and no path is no change.
  const minimum = (window) => (window === 3 ? { width: 0, height: 500 } : { width: 0, height: 0 });
  tree = dwindle.moveSplit(tree, "b", 1100, area, minimum);
  assert.ok(Math.abs(dwindle.splitLines(tree, area, minimum)[1].position - 700) < 1e-9);
  assert.equal(dwindle.moveSplit(tree, "ab", 10, area), tree);
});

test("a dropped tile goes beside the one under the pointer, on the half it was let go over", () => {
  // 1 | (2 over 3); 3 dropped on 1's first half. 1 is taller than wide, so they stack, 3 above.
  let tree = dwindle.fromOrder([1, 2, 3], area);
  let moved = dwindle.insertBeside(tree, 3, 1, true, area);
  assert.deepEqual(dwindle.leaves(moved), [3, 1, 2]);
  assert.deepEqual(boxes(moved)[3], { x: 10, y: 10, width: 945, height: 585 });
  assert.deepEqual(boxes(moved)[2], { x: 965, y: 10, width: 945, height: 1180 });
  // Over 2, which alone takes 960 by 1200 once 3 has left, second: below it.
  moved = dwindle.insertBeside(tree, 1, 2, false, area);
  assert.deepEqual(dwindle.leaves(moved), [2, 1, 3]);
  // A wide tile splits side by side.
  tree = dwindle.fromOrder([1, 2], area);
  moved = dwindle.insertBeside(dwindle.insertBeside(tree, 2, 1, false, area), 2, 1, true, area);
  assert.deepEqual(dwindle.leaves(moved), [2, 1]);
  assert.equal(moved.stacked, false);
  // On itself, or on a window not there, nothing changes.
  assert.equal(dwindle.insertBeside(tree, 1, 1, true, area), tree);
  assert.equal(dwindle.insertBeside(tree, 1, 9, true, area), tree);
});

test("the reducer moves a split by its path and drops a tile beside another", () => {
  let state = hyprReducer(initialHyprState, { type: "sync", windows: [1, 2, 3], workspace: 1, instance: "a", area });
  state = hyprReducer(state, { type: "moveSplit", workspace: 1, path: "", position: 700, area });
  assert.ok(Math.abs(dwindle.splitLines(state.trees[1], area)[0].position - 700) < 1e-9);
  state = hyprReducer(state, { type: "insertBeside", window: 1, at: 3, first: false, area });
  assert.deepEqual(dwindle.leaves(state.trees[1]), [2, 3, 1]);
  // A floating window is not dropped into the tree.
  state = hyprReducer(state, { type: "float", window: 2, box: { x: 0, y: 0, width: 100, height: 100 } });
  assert.equal(hyprReducer(state, { type: "insertBeside", window: 2, at: 3, first: true, area }), state);
});

const master = await load("./master.ts");

test("master: the master's line is its share, and a line between stacked windows shares out just their two heights", () => {
  const tiled = [1, 2, 3, 4];
  let sizes = {};
  let lines = master.masterLines(tiled, area, sizes);
  assert.deepEqual(lines.map(({ index, stacked, position }) => ({ index, stacked, position })), [
    { index: -1, stacked: false, position: 1920 * 0.55 },
    { index: 0, stacked: true, position: 400 },
    { index: 1, stacked: true, position: 800 },
  ]);
  sizes = master.moveMasterLine(tiled, area, sizes, -1, 960);
  assert.equal(sizes.ratio, 0.5);
  sizes = master.moveMasterLine(tiled, area, sizes, 0, 300);
  const nodes = master.masterNodes(tiled, area, sizes);
  assert.deepEqual([2, 3, 4].map((id) => Math.round(nodes.get(id).height)), [300, 500, 400]);
  // Bounds: mfact 0.05 to 0.95, and windows' smallest sizes.
  sizes = master.moveMasterLine(tiled, area, sizes, -1, 0);
  assert.equal(sizes.ratio, 0.05);
  const minimum = (window) => (window === 3 ? { width: 0, height: 450 } : { width: 0, height: 0 });
  sizes = master.moveMasterLine(tiled, area, sizes, 0, 600, minimum);
  assert.equal(Math.round(master.masterNodes(tiled, area, sizes).get(3).height), 450);
  // One window alone has no line.
  assert.deepEqual(master.masterLines([1], area), []);
});

test("the floating mode floats each tile where it is, takes new windows centered, and tiles all again", () => {
  const area = { x: 0, y: 0, width: 1000, height: 600 };
  const gaps = { gap: 10, outer: 10 };
  const sync = (state, windows) => hyprReducer(state, { type: "sync", windows, workspace: 1, instance: "i", area });
  let state = sync(initialHyprState, [1, 2]);
  state = hyprReducer(state, { type: "setLayout", workspace: 1, layout: "floating", area, gaps });
  assert.deepEqual(state.floating[1], { x: 10, y: 10, width: 485, height: 580 });
  assert.deepEqual(state.floating[2], { x: 505, y: 10, width: 485, height: 580 });
  assert.equal(state.trees[1] ?? null, null);
  state = sync(state, [1, 2, 3]);
  assert.deepEqual(state.floating[3], { x: 63, y: 0, width: 875, height: 600 });
  state = hyprReducer(state, { type: "setLayout", workspace: 1, layout: "dwindle", area, gaps });
  assert.deepEqual(Object.keys(state.floating), []);
  assert.deepEqual(dwindle.leaves(state.trees[1]).sort(), [1, 2, 3]);
});

test("Omarchy's scroll rules: terminals by class, TUIs launched from them by their first title", async () => {
  const { resolveRules } = await load("../omarchy/rules.ts");
  assert.equal(resolveRules({ appId: "foot", title: "~" }).scrollTouchpad, 1.5);
  assert.equal(resolveRules({ appId: "kitty", title: "~" }).scrollTouchpad, 1.5);
  assert.equal(resolveRules({ appId: "com.mitchellh.ghostty", title: "~" }).scrollTouchpad, 0.2);
  assert.equal(resolveRules({ appId: "firefox", title: "foot" }).scrollTouchpad, undefined);
  // A TUI under its own app id matches by the title it first showed, not the one it shows later.
  assert.equal(resolveRules({ id: 7, appId: "org.omarchy.btop", title: "Ghostty" }).scrollTouchpad, 0.2);
  assert.equal(resolveRules({ id: 7, appId: "org.omarchy.btop", title: "btop" }).scrollTouchpad, 0.2);
  assert.equal(resolveRules({ id: 8, appId: "org.omarchy.btop", title: "btop" }).scrollTouchpad, undefined);
  assert.equal(resolveRules({ id: 9, appId: "TUI.float", title: "foot" }).scrollTouchpad, 1.5);
});
