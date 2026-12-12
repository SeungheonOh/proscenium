// Reconciler host: what a React tree sends to the compositor.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { Background, Box, GestureBinding, Group, Image, Instances, Mirror, Rect, Shortcut, Text, Window } from "../dist/components.js";
import { Session } from "../dist/session.js";
import { Container, createRoot, reconciler } from "../dist/host.js";
import { encodeInstances, normalizeProps, packInstances, parseChord } from "../dist/props.js";
import { useSessionLock } from "../dist/hooks.js";
import { ease, spring, tween } from "../dist/motion.js";
import { backdropBlur, boxPaint, boxShadow, dimFilter, effectShader, filterShader, paintShader, planePaint } from "../dist/shader.js";
import { perspective, rotate, rotateY, scale, translate } from "../dist/transform.js";

function mount(measure) {
  const commits = [];
  const container = new Container({ send: (ops) => commits.push(ops), measure });
  const root = createRoot(container, (error) => { throw error; });
  const render = (element) => {
    reconciler.updateContainerSync(element, root, null, null);
    reconciler.flushSyncWork();
    container.flush();
    return commits.at(-1);
  };
  return { container, commits, render };
}

test("a first commit resets the scene and sends canonical props", () => {
  const { render } = mount();
  const ops = render(h(Group, { x: 10, transform: [perspective(800), rotateY(90), scale(2)] },
    h(Rect, { width: 20, height: 10, fill: "#ff000080", shadow: { blur: 8, y: 2 },
              transition: { default: spring(), fill: { type: "instant" } },
              onPointerDown: () => {} })));
  assert.deepEqual(ops.map((op) => op.op),
                   ["shader", "shader", "reset", "create", "create", "insert", "insert"]);
  const [shadow, box, , group, rect] = ops;
  assert.deepEqual([shadow.id, box.id], [boxShadow.id, boxPaint.id],
                   "shaders are defined before the commit that uses them");
  assert.equal(group.type, "group");
  assert.equal(rect.type, "group", "a Rect is a group drawing a box");
  assert.deepEqual(group.props.transform,
    [["perspective", 800], ["rotate", 0, 1, 0, Math.PI / 2], ["scale", 2, 2, 1]]);
  const red = [1, 0, 0, 128 / 255], clear = [0, 0, 0, 0];
  assert.deepEqual(JSON.parse(JSON.stringify(rect.props.shaders)), [{
    id: "shadow", shader: boxShadow.id,
    uniforms: { color: clear, blur: 8, spread: 0, x: 0, y: 2 },
  }, {
    id: "box", shader: boxPaint.id,
    uniforms: { fill: red, fillEnd: red, fillAngle: 0, border: 0, outset: 0, borderColor: clear,
                borderColorEnd: clear, borderAngle: 0 },
    transition: { fill: { type: "instant" }, fillEnd: { type: "instant" }, fillAngle: { type: "instant" } },
  }], "the shadow comes first; uses without a motion of their own move with the node's default");
  assert.deepEqual(rect.props.handlers, ["pointerdown"]);
  assert.deepEqual(rect.props.transition, { default: spring() });
  assert.deepEqual(ops.slice(5), [
    { op: "insert", parent: group.id, id: rect.id, before: null },
    { op: "insert", parent: 0, id: group.id, before: null },
  ]);
});

test("updates send only changes, and removed props restore their defaults", () => {
  const { render } = mount();
  render(h(Window, { window: 7, x: 1, y: 2, radius: 4 }));
  const ops = render(h(Window, { window: 7, x: 5, y: 2 }));
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, "set");
  assert.deepEqual(ops[0].props, { x: 5, radius: null });
});

test("native interaction props reuse target encoding and install a paint even when only hovered", () => {
  const { render } = mount();
  const targets = { fill: "#f00", transform: scale(0.95) };
  const ops = render(h(Rect, { whileHover: targets, whilePress: { opacity: 0.85 },
    progress: { id: "shelf", to: { x: 200 } }, transition: spring() }));
  const { props } = ops.find((op) => op.op === "create");
  assert.equal(props.handlers, undefined);
  assert.deepEqual(props.interaction, {
    hover: { transform: [["scale", 0.95, 0.95, 1]], shaders: { box: { fill: [1, 0, 0, 1], fillEnd: [1, 0, 0, 1] } } },
    press: { opacity: 0.85 }, progress: { id: "shelf", to: { x: 200 } },
  });
  assert.deepEqual(props.shaders[0].uniforms.fill, [0, 0, 0, 0]);
  const update = render(h(Rect, { whileHover: { ...targets, fill: "#00f" }, transition: spring() }));
  assert.deepEqual(Object.keys(update[0].props), ["interaction"]);
  const binding = normalizeProps("gesture-binding", { gesture: "swipe", progress: "shelf",
    axis: "y", distance: -200, transition: spring() }).wire;
  assert.deepEqual(binding.interaction, { id: "shelf", axis: "y", distance: -200 });
  assert.deepEqual(binding.transition, { default: spring() });
  assert.throws(() => normalizeProps("pointer-binding", { progress: "shelf", distance: 0 }), /distance/);
  assert.throws(() => normalizeProps("pointer-binding", { progress: "" }), /progress id/);
  assert.throws(() => normalizeProps("rect", { progress: { id: "é".repeat(61), to: { x: 12 } } }), /progress id/);
});

test("a snap rule can change independently and serializes only its declared fields", () => {
  const { render } = mount();
  const binding = (snap) => h(GestureBinding, { gesture: "swipe", progress: "panel", snap });
  const first = render(binding(undefined)).find(op => op.op === "create");
  const rule = { points: [0, .38, 1], threshold: .45, projection: 0 };
  const update = render(binding(rule))[0];
  assert.equal(update.op, "set");
  assert.deepEqual(update.props, { interaction: { ...first.props.interaction, snap: rule } });
  assert.deepEqual(render(binding(undefined))[0].props, { interaction: first.props.interaction });
  const drag = snap => normalizeProps("pointer-binding", { progress: "panel", snap }).wire.interaction;
  assert.deepEqual(drag({ projection: 0 }).snap, { projection: 0 });
  for (const snap of [{ points: [0] }, { points: [0, .6, .4, 1] }, { points: [0, .5] },
    { points: [0, NaN, 1] }, { points: [0, .5, .5, 1] }, { threshold: 0 }, { threshold: 1 },
    { projection: -1 }, { projection: Infinity }]) assert.throws(() => drag(snap), /snap/i);
  assert.throws(() => normalizeProps("pointer-binding", { snap: { projection: 0 } }), /progress/);
});

test("the binding reports a release decision without subscribing to motion events", () => {
  const { container, render } = mount();
  const snaps = [];
  const [op] = render(h(GestureBinding, { gesture: "swipe", progress: "panel",
    onSnap: ({ value, destination }) => snaps.push([value, destination]) })).filter(op => op.op === "create");
  assert.deepEqual(op.props.handlers, ["snap"]);
  container.dispatch({ type: "event", node: op.id, name: "snap", value: .3, destination: .5 });
  assert.deepEqual(snaps, [[.3, .5]]);
});

test("keyed reordering moves nodes without recreating them", () => {
  const { container, render } = mount();
  const rects = (keys) => h(Group, null, keys.map((key) => h(Rect, { key, width: key })));
  render(rects([1, 2, 3]));
  const ops = render(rects([3, 1, 2]));
  assert.ok(ops.length > 0 && ops.every((op) => op.op === "insert"));
  assert.deepEqual(container.children[0].children.map((rect) => rect.wire.width), [3, 1, 2]);
});

test("events reach the latest handler, and a reconnect replays the tree", () => {
  const { container, commits, render } = mount();
  const seen = [];
  render(h(Background, { onPointerDown: () => seen.push("old") }));
  const sent = commits.length;
  render(h(Background, { onPointerDown: (event) => seen.push(event.worldX) }));
  assert.equal(commits.length, sent, "a changed handler function is not a scene change");
  container.dispatch({ type: "event", node: 1, name: "pointerdown", "world-x": 42 });
  assert.deepEqual(seen, [42]);

  render(h(Shortcut, { keys: "Super+Shift+Enter", onPress: () => seen.push("press") }));
  container.dispatch({ type: "event", node: 1, name: "pointerdown", "world-x": 0 });
  assert.deepEqual(seen, [42], "removed nodes receive nothing");

  container.requestResync();
  container.flush();
  const [reset, create, insert] = commits.at(-1);
  assert.deepEqual(reset, { op: "reset" });
  assert.deepEqual(create, { op: "create", id: 2, type: "shortcut",
                             props: { key: "Return", modifiers: ["logo", "shift"], handlers: ["press"] } });
  assert.deepEqual(insert, { op: "insert", parent: 0, id: 2, before: null });
});

test("a Box lays out its children once their text is measured", () => {
  const requests = [];
  const { container, commits, render } = mount((batch) => requests.push(...batch));
  const layouts = [];
  render(h(Box, { x: 50, width: 200, style: [{ padding: 8 }, false, { gap: 4 }], alignItems: "center" },
    h(Text, { size: 12 }, "Hello"),
    h(Rect, { flexGrow: 1, height: 10, onLayout: (box) => layouts.push(box) }),
    h(Rect, { width: 20, height: 20, display: "none" })));
  assert.equal(commits.length, 0, "the commit waits for its text");
  assert.deepEqual(requests.map((request) => request.props), [{ text: "Hello", fontSize: 12 }]);

  container.receiveMeasurements([{ key: requests[0].key, width: 30, height: 16 }]);
  const [, box, text, , rect, , hidden] = commits[0];
  assert.deepEqual(box.props, { x: 50, width: 200, height: 32 });
  assert.deepEqual(text.props, { text: "Hello", fontSize: 12, x: 8, y: 8, width: 30 });
  assert.deepEqual(rect.props, { x: 42, y: 11, width: 150, height: 10 });
  assert.equal(hidden.props.visible, false);
  assert.deepEqual(layouts, [{ x: 42, y: 11, width: 150, height: 10 }]);
});

test("text measured after its commit went out lays the scene out again, its estimate never kept", async () => {
  const requests = [];
  const { container, commits, render } = mount((batch) => requests.push(...batch));
  render(h(Box, { width: 100, flexDirection: "column" }, h(Text, { size: 10 }, "a long line that wraps")));
  assert.equal(commits.length, 0, "the commit waits for its text");
  // A slow compositor: the commit goes out with wrap-aware estimates, two lines high.
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(commits.length, 1);
  const box = commits[0].find((op) => op.op === "create" && op.props.width === 100);
  assert.equal(box.props.height, 26);
  // The answers come late, and lay it out again: the text wraps to three lines.
  container.receiveMeasurements(requests.splice(0).map((request) =>
    ({ key: request.key, width: request.props.width ?? 160, height: request.props.width ? 39 : 13 })));
  const height = commits.flat().filter((op) => op.id === box.id && op.props?.height !== undefined).at(-1).props.height;
  assert.equal(height, 39);
});

test("pointer events bubble, and enter and leave reach only the nodes crossed", () => {
  const { container, render } = mount();
  const seen = [];
  const handlers = (name, stop) => ({
    onPointerDown: (event) => {
      seen.push(`${name} down ${event.target.id}->${event.currentTarget.id}`);
      if (stop) event.stopPropagation();
    },
    onPointerEnter: (event) => seen.push(`${name} enter from ${event.relatedTarget?.id ?? "-"}`),
    onPointerLeave: () => seen.push(`${name} leave`),
  });
  render(h(Group, handlers("outer"),
    h(Rect, { width: 10, height: 10, ...handlers("inner", true) }, h(Rect, { width: 5, height: 5 })),
    h(Rect, { width: 10, height: 10 })));
  // Ids follow creation order: leaf 1, inner 2, sibling 3, outer 4.
  container.dispatch({ type: "event", node: 1, name: "pointerdown" });
  assert.deepEqual(seen.splice(0), ["inner down 1->2"]);
  container.dispatch({ type: "event", node: 3, name: "pointerdown" });
  assert.deepEqual(seen.splice(0), ["outer down 3->4"]);
  container.dispatch({ type: "event", node: 1, name: "pointerenter", from: null });
  assert.deepEqual(seen.splice(0), ["outer enter from -", "inner enter from -"]);
  container.dispatch({ type: "event", node: 1, name: "pointerleave", to: 3 });
  container.dispatch({ type: "event", node: 3, name: "pointerenter", from: 1 });
  assert.deepEqual(seen.splice(0), ["inner leave"]);
});

test("nested Texts style their part of the text as Pango markup", () => {
  const { render } = mount();
  const Count = ({ n }) => h(Text, { weight: "bold", color: "#ff8800" }, n);
  const [, text] = render(h(Text, { size: 14 }, "Saved ", h(Count, { n: 3 }), " files & <more>"));
  assert.deepEqual(text.props, {
    fontSize: 14, markup: true,
    text: 'Saved <span weight="700" foreground="#ff8800">3</span> files &amp; &lt;more&gt;',
  });
  const [update] = render(h(Text, { size: 14 }, "Saved ", h(Count, { n: 4 }), " files & <more>"));
  assert.match(update.props.text, />4</);
  const [plain] = render(h(Text, { size: 14 }, "Saved ", false, 4));
  assert.deepEqual(plain.props, { text: "Saved 4", markup: null });
});

test("keyframes, easing functions and effects reach the wire in canonical form", () => {
  const { render } = mount();
  const tint = effectShader({
    source: "vec4 effect(vec2 p) { return content(p) * tint; }",
    uniforms: { tint: 4, center: 2 }, extent: { pad: 4 }, reads: { local: true },
  });
  const tree = (n) => h(Group, {
    shaders: [{ id: "tint", shader: tint, uniforms: { tint: "#ff000080", center: [1, 2] } }],
    initial: { shaders: { tint: { center: [0, 0] } } },
    transition: { shaders: tween(0.5, ease.back()) },
  }, h(Rect, { width: n, animate: [{ transform: [rotate(0), rotate(90)], key: "spin" }, { x: (t) => t * 10, ease: ease.bounce }] }));
  const [define, , group, rect] = render(tree(10));
  assert.deepEqual(define, { op: "shader", id: tint.id, stage: "effect", source: tint.op.source,
                             uniforms: { tint: 4, center: 2 }, reads: { local: true }, extent: { pad: 4 } });
  const [use] = group.props.shaders;
  assert.deepEqual(use.uniforms, { tint: [1, 0, 0, 128 / 255], center: [1, 2] });
  assert.deepEqual(group.props.initial, { shaders: { tint: { center: [0, 0] } } });
  assert.equal(use.transition.type, "curve", "transition.shaders moves uses without their own");
  assert.equal(group.props.transition, undefined);
  const [spin, slide] = rect.props.animate;
  assert.deepEqual(spin, { property: "transform", keyframes: [[["rotate", 0, 0, 1, 0]], [["rotate", 0, 0, 1, Math.PI / 2]]],
                           duration: 0.5, id: "spin/transform" });
  assert.equal(slide.property, "x");
  assert.equal(slide.ease, undefined, "an easing function is baked into the keyframes");
  assert.equal(slide.keyframes.at(-1), 10);
  // The same animations keep their ids, so a re-render does not restart them.
  const [update] = render(tree(20));
  assert.deepEqual(update.props, { width: 20 });
});

test("shaders are defined once and their uses reach the wire with their motions", () => {
  const { container, commits, render } = mount();
  const definition = {
    source: "vec4 paint(vec2 p) { return tint * strength; }",
    uniforms: { tint: 4, strength: 1 },
    extent: { pad: 2, uniforms: { strength: [8, 8, 8, 8] } },
    gate: "strength",
  };
  const glow = paintShader(definition);
  assert.equal(paintShader({ ...definition }), glow, "equal definitions are one shader");
  const tree = (strength) => h(Rect, {
    width: 10, height: 10, shadow: { color: "#000", blur: 4 },
    shaders: [{ id: "glow", shader: glow, layer: "over", uniforms: { tint: "#00ff00", strength } }],
    transition: { shadow: tween(0.2), shaders: spring() },
    initial: { shadow: { blur: 0 }, shaders: { glow: { strength: 0 } } },
    exit: { shaders: { glow: { strength: 0 } } },
    animate: { shaders: { glow: { strength: [0, 1] } }, shadowBlur: [4, 8], key: "pulse" },
  });
  const ops = render(tree(1));
  const defines = ops.filter((op) => op.op === "shader");
  assert.deepEqual(defines.map((op) => op.id), [boxShadow.id, glow.id]);
  assert.deepEqual(defines[1].extent, { pad: 2, uniforms: { strength: [8, 8, 8, 8] } });
  assert.deepEqual(defines[1].gate, { uniform: "strength" });
  const rect = ops.find((op) => op.op === "create");
  const [shadow, paint] = rect.props.shaders;
  assert.equal(shadow.transition.type, "tween", "transition.shadow moves the shadow");
  assert.deepEqual(JSON.parse(JSON.stringify(paint)), { id: "glow", shader: glow.id, layer: "over",
                            uniforms: { tint: [0, 1, 0, 1], strength: 1 },
                            transition: { type: "spring", stiffness: 170, damping: 26, mass: 1 } });
  assert.deepEqual(rect.props.initial, { shaders: { shadow: { blur: 0 }, glow: { strength: 0 } } });
  assert.deepEqual(rect.props.exit, { shaders: { glow: { strength: 0 } } });
  assert.deepEqual(rect.props.animate.map((track) => track.property),
                   ["shaders.shadow.blur", "shaders.glow.strength"]);
  const [update] = render(tree(0.5));
  assert.equal(update.op, "set", "a known shader is not defined again");
  assert.equal(update.props.shaders[1].uniforms.strength, 0.5);
  container.requestResync();
  container.flush();
  assert.deepEqual(commits.at(-1).slice(0, 3).map((op) => op.op), ["shader", "shader", "reset"],
                   "a resync defines the shaders again");
});

test("decorations become standard shaders in the order they draw", () => {
  const { render } = mount();
  const ops = render(h(Group, null,
    h(Window, { window: 3, radius: 8, blur: 20, dim: 0.4,
                border: { width: 2, color: { from: "#fff", to: "#000", angle: 90 } },
                transition: { border: tween(0.3), borderAngle: { type: "instant" } },
                animate: { borderWidth: [2, 4], borderColor: ["#fff", "#f00"] } }),
    h(Image, { src: "/x.png", border: { width: 1, color: "#fff" } }),
    h(Background, { fill: "#123", grid: { kind: "lines", spacing: 40 }, exit: { fill: "#0000" } })));
  const [window, image, background] = ops.filter((op) => op.op === "create" && op.type !== "group");
  assert.deepEqual(window.props.shaders.map((use) => [use.id, use.shader]),
    [["box", boxPaint.id], ["blur", backdropBlur.id], ["dim", dimFilter.id]],
    "a frame's border goes before the blur inside it");
  const [frame] = window.props.shaders;
  assert.equal(frame.uniforms.outset, 2, "a window's border lies outside it");
  assert.equal(frame.uniforms.borderAngle, Math.PI / 2);
  assert.equal(frame.transition.border.type, "tween");
  assert.deepEqual(frame.transition.borderAngle, { type: "instant" });
  assert.deepEqual(window.props.animate.map((track) => track.property),
    ["shaders.box.border", "shaders.box.outset", "shaders.box.borderColor", "shaders.box.borderColorEnd"]);
  assert.deepEqual(image.props.shaders.map((use) => [use.id, use.layer]), [["box", "over"]],
                   "an image's border is drawn over it");
  const tint = filterShader({ source: "vec4 filter(vec4 color, vec2 p) { return color; }" });
  assert.throws(() => normalizeProps("window", { window: 4, dim: 0.5, shaders: [{ id: "tint", shader: tint }] }),
                /one filter/, "a window's dim is its one filter");
  assert.throws(() => normalizeProps("rect", { fill: "#fff", shaders: [{ id: "box", shader: boxShadow }] }),
                /share id "box"/, "decorations' ids are taken");
  const [plane] = background.props.shaders;
  assert.equal(plane.shader, planePaint.id);
  assert.deepEqual(plane.uniforms.lines, 1);
  assert.deepEqual(background.props.exit, { shaders: { plane: { color: [0, 0, 0, 0] } } });
});

test("mirrors draw a window again with its decorations", () => {
  const { render } = mount();
  const ops = render(h(Mirror, { window: 7, width: 160, height: 90, dim: 0.5,
                                 border: { width: 2, color: "#fff" } }));
  const mirror = ops.find((op) => op.op === "create" && op.type === "mirror");
  assert.deepEqual([mirror.props.window, mirror.props.width, mirror.props.height], [7, 160, 90]);
  assert.deepEqual(mirror.props.shaders.map((use) => use.id), ["box", "dim"],
                   "a mirror's border is a frame outside its box, and dim its filter");
  assert.equal(mirror.props.shaders[0].uniforms.outset, 2);
});

test("the latest keyboard grab hears keys until it lets go, and watchers hear input", () => {
  const session = new Session({ socket: "/nonexistent", onError: (error) => { throw error; } });
  try {
    const heard = [];
    const releaseFirst = session.grabKeyboard((event) => heard.push(`first ${event.key}`));
    const releaseSecond = session.grabKeyboard((event) => heard.push(`second ${event.key}`));
    const stopWatching = session.watchInput((event) => heard.push(`watch ${event.kind}`));
    const key = (name) => ({ type: "key", key: name, text: "", code: 1, pressed: true, repeat: false,
                             modifiers: [] });
    session.receive(key("a"));
    releaseSecond();
    session.receive(key("b"));
    session.receive({ type: "input", kind: "button", button: 272 });
    stopWatching();
    releaseFirst();
    session.receive(key("c"));
    session.receive({ type: "input", kind: "wheel" });
    assert.deepEqual(heard, ["second a", "first b", "watch button"]);
  } finally {
    session.stop();
  }
});

test("initial starts props a node leaves at their defaults", () => {
  // The compositor starts from `initial` only props the node sets: unset ones are set to what they show.
  const { wire } = normalizeProps("box", { initial: { opacity: 0, transform: [translate(0, 6), scale(0.9)] } });
  assert.equal(wire.opacity, 1);
  assert.deepEqual(wire.transform, normalizeProps("box", { transform: [translate(0, 0), scale(1)] }).wire.transform);
  // Props the node sets keep their own values.
  assert.equal(normalizeProps("box", { opacity: 0.5, initial: { opacity: 0 } }).wire.opacity, 0.5);
  assert.equal(normalizeProps("box", { initial: { x: 4 } }).wire.opacity, undefined);
});

test("an exit may leave on a transition of its own", () => {
  const { wire } = normalizeProps("window", { window: 1, transition: { opacity: { type: "instant" } },
                                              exit: { opacity: 0, transition: tween(0.12, "linear") } });
  assert.deepEqual(wire.transition, { opacity: { type: "instant" } });
  assert.equal(wire.exit.opacity, 0);
  assert.equal(wire.exit.transition.default.type, "tween");
  assert.equal(wire.exit.transition.default.duration, 0.12);
  assert.equal(normalizeProps("window", { window: 1, exit: { opacity: 0 } }).wire.exit.transition, undefined);
});

test("shortcut keys name keysyms, punctuation spelled out, and code:N keycodes", () => {
  const key = (keys) => normalizeProps("shortcut", { keys }).wire;
  assert.deepEqual(key("Super+Shift+-"), { key: "minus", modifiers: ["logo", "shift"] });
  assert.equal(key("Super+=").key, "equal");
  assert.equal(key("Super+`").key, "grave");
  assert.equal(key("Ctrl+Alt+Del").key, "Delete");
  assert.equal(key("Super+Code:20").key, "code:20");
  assert.equal(key("Super+Shift+Tab").key, "Tab");
});

test("a window resizes natively, on request, and from a border band", () => {
  const native = normalizeProps("window", { window: 1, resizable: true, resizeBorder: 10 }).wire;
  assert.equal(native.resizable, true);
  assert.equal(native.resizeBorder, 10);
  assert.equal(native.resizeRequest, undefined);
  assert.deepEqual(native.handlers, ["resizeend"], "the host hears native resizes end to settle them");
  const request = normalizeProps("window", { window: 1, resizable: "request", resizeBorder: 10 }).wire;
  assert.equal(request.resizeRequest, true);
  assert.equal(request.resizable, undefined);
  assert.equal(request.handlers, undefined, "asked-for resizes move nothing to settle");
});

test("a spring may start at a velocity of its own", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(spring({ stiffness: 800, damping: 56, velocity: -1200 }))),
                   { type: "spring", stiffness: 800, damping: 56, mass: 1, velocity: -1200 });
  const { wire } = normalizeProps("group", { x: 3, transition: spring({ velocity: 40 }) });
  assert.equal(wire.transition.default.velocity, 40);
});

test("scrollAxis normalizes onto group, box, and rect wire props", () => {
  assert.equal(normalizeProps("box", { scrollAxis: "vertical" }).wire.scrollAxis, "vertical");
  assert.equal(normalizeProps("box", { scrollAxis: "horizontal" }).wire.scrollAxis, "horizontal");
  assert.equal(normalizeProps("group", { scrollAxis: "none" }).wire.scrollAxis, "none");
  assert.equal(normalizeProps("rect", { scrollAxis: "both" }).wire.scrollAxis, "both");
  assert.equal(normalizeProps("box", {}).wire.scrollAxis, undefined);
});

test("Instances packs Float32Array to wire base64 and visual nodes support Semantic Zoom LOD + cull", () => {
  const packed = packInstances([
    { x: 10, y: 20, width: 100, height: 60, fill: "#ff0000", radius: 8, borderWidth: 1, phase: 1.5, meta: 0.5 },
    { x: 130, y: 20, width: 100, height: 60, fill: "#00ff8880" },
  ]);
  assert.equal(packed.length, 24);
  assert.equal(packed[0], 10);
  assert.equal(packed[4], 1);
  assert.equal(packed[8], 8);
  const b64 = encodeInstances(packed);
  assert.equal(Buffer.from(b64, "base64").byteLength, 24 * 4);

  const { render } = mount();
  const ops = render(h(Group, { minZoom: 0.4, maxZoom: 2.5, lodFade: 0.3, cull: true, width: 800, height: 600 },
    h(Instances, { data: b64, width: 800, height: 600, borderColor: "#ffffff44", pulse: 1.4 }),
  ));
  const grp = ops.find((op) => op.op === "create" && op.type === "group");
  assert.equal(grp.props.minZoom, 0.4);
  assert.equal(grp.props.maxZoom, 2.5);
  assert.equal(grp.props.lodFade, 0.3);
  assert.equal(grp.props.cull, true);
  const inst = ops.find((op) => op.op === "create" && op.type === "instances");
  assert.equal(inst.props.data, b64);
  assert.equal(inst.props.pulse, 1.4);
  assert.equal(inst.props.color[0], 1);
});

test("multiplayer remote peers mirror cleanly into Store for usePeers() and useRemote()", () => {
  const session = new Session("/nonexistent", () => {});
  assert.equal(session.store.remote().connected, false);
  assert.equal(session.store.remote().posture, "desktop");

  session.receive({
    type: "peers",
    peers: [
      {
        id: 1,
        name: "Sho",
        color: "#ff4f00",
        x: 960,
        y: 540,
        normX: 0.5,
        normY: 0.5,
        hasCursor: true,
        pressing: false,
        isController: true,
        posture: "mobile-cover",
        touchMode: "direct",
        compact: true,
        keyboardOpen: true,
        keyboardHeight: 380,
        foldSplitY: 0,
      },
      {
        id: 2,
        name: "Maya",
        color: "#0ea5e9",
        x: 480,
        y: 270,
        normX: 0.25,
        normY: 0.25,
        hasCursor: true,
        pressing: true,
        isController: false,
        posture: "desktop",
        touchMode: "trackpad",
        compact: false,
        keyboardOpen: false,
        keyboardHeight: 0,
        foldSplitY: 0,
      },
    ],
  });
  const peers = session.store.peers();
  assert.equal(peers.length, 2);
  assert.equal(peers[0].name, "Sho");
  assert.equal(peers[0].posture, "mobile-cover");
  assert.equal(peers[0].keyboardOpen, true);
  assert.equal(peers[0].keyboardHeight, 380);
  assert.equal(peers[1].pressing, true);
  assert.equal(peers[1].color, "#0ea5e9");

  const r1 = session.store.remote();
  assert.equal(r1.connected, true);
  assert.equal(r1.viewers, 2);
  assert.equal(r1.controllerId, 1);
  assert.equal(r1.posture, "mobile-cover");
  assert.equal(r1.compact, true);
  assert.equal(r1.keyboardOpen, true);
  assert.equal(r1.keyboardHeight, 380);
  assert.equal(r1.foldSplitY, null);

  // Pointer-only cursor moves preserve remote() identity so useRemote() readers skip re-renders
  session.receive({
    type: "peers",
    peers: [
      { ...peers[0], x: 100, y: 200, normX: 0.1, normY: 0.2 },
      peers[1],
    ],
  });
  assert.strictEqual(session.store.remote(), r1);

  // Welcome snapshot restores peers/remote state immediately on director hot-reload
  session.receive({
    type: "welcome",
    protocol: 3,
    instance: "inst-1",
    display: "wayland-0",
    outputs: [],
    windows: [],
    cameras: [],
    focus: [],
    shares: [],
    modifiers: [],
    peers: [
      {
        id: 3,
        name: "Fold",
        color: "#10b981",
        x: 0,
        y: 0,
        normX: 0,
        normY: 0,
        hasCursor: false,
        pressing: false,
        isController: true,
        posture: "fold-tabletop",
        touchMode: "trackpad",
        compact: false,
        keyboardOpen: false,
        keyboardHeight: 0,
        foldSplitY: 430,
      },
    ],
  });
  const r2 = session.store.remote();
  assert.equal(r2.posture, "fold-tabletop");
  assert.equal(r2.touchMode, "trackpad");
  assert.equal(r2.foldSplitY, 430);
  session.stop();
});

test("the store mirrors idle thresholds, idle inhibition and window processes", () => {
  const session = new Session("/nonexistent", () => {});
  const store = session.store;
  store.apply({ type: "welcome", protocol: 3, instance: "1", display: "wayland-1", outputs: [], cameras: [],
                focus: [], shares: [], modifiers: [], "idle-inhibited": true,
                windows: [{ id: 4, title: "", app: "foot", mapped: true, width: 10, height: 10, parent: null,
                            "min-width": 0, "min-height": 0, "max-width": 0, "max-height": 0, pid: 77 }] });
  assert.equal(store.idleInhibited(), true);
  assert.deepEqual([store.window(4).pid, store.window(4).xwayland], [77, false]);
  store.apply({ type: "idle", seconds: 150, idle: true });
  assert.deepEqual([store.idle(150), store.idle(300)], [true, false]);
  store.apply({ type: "idle", seconds: 150, idle: false });
  store.apply({ type: "idle-inhibited", inhibited: false });
  assert.deepEqual([store.idle(150), store.idleInhibited()], [false, false]);
  session.stop();
});

test("ops leave out what a compositor without the feature would reject", () => {
  const session = new Session("/nonexistent", () => {});
  const welcome = { type: "welcome", protocol: 3, instance: "1", display: "wayland-1", outputs: [], cameras: [],
                    focus: [], shares: [], modifiers: [], windows: [] };
  const ops = [
    { op: "create", id: 1, type: "window", props: { window: 3, resizeRequest: true, resizeBorder: 8,
                                                   exit: { opacity: 0, transition: { default: { type: "instant" } } } } },
    { op: "set", id: 2, props: { resizable: true, resizeBorder: null } },
    { op: "insert", parent: 0, id: 1, before: null },
  ];
  session.store.apply(welcome);
  assert.equal(session.store.hasFeature("resize-border"), false);
  const old = session["supported"](ops);
  assert.deepEqual(session["supported"]([{ op: "create", id: 5, type: "shortcut", props: { key: "F9", whileLocked: true } }])[0].props,
                   { key: "F9" }, "a whileLocked shortcut runs as any other where there is no lock");
  assert.deepEqual(session["supported"]([{ op: "create", id: 6, type: "image", props: { src: "/a.svg", preload: true } }])[0].props,
                   { src: "/a.svg" }, "preload is left out where pictures cannot be kept");
  assert.deepEqual(session["supported"]([{ op: "set", id: 7, props: { width: 300, frameFit: "anchor" } }])[0].props,
                   { width: 300 }, "a frame fit is left out where frames are fitted as ever");
  const feedback = [{ op: "set", id: 8, props: { x: 12, interaction: { hover: { x: 40 } } } }];
  assert.deepEqual(session["supported"](feedback)[0].props, { x: 12 });
  const typeset = [{ op: "set", id: 9, props: {
    fontSize: 24, fontVariations: "wdth=80", fontFeatures: "tnum=1", letterSpacing: 2,
    opticalSize: 0, hinting: "slight", contrast: 1.1, subpixel: true,
  } }];
  assert.deepEqual(session["supported"](typeset)[0].props, { fontSize: 24 });
  assert.deepEqual(old[0].props, { window: 3, exit: { opacity: 0 } });
  assert.deepEqual(old[1].props, { resizable: true });
  assert.equal(old[2], ops[2]);
  assert.equal(ops[0].props.resizeBorder, 8, "the ops themselves stay whole, for a later compositor");
  session.store.apply({ ...welcome, features: ["resize-border", "exit-transition", "session-lock", "image-preload", "scroll-settings"] });
  const fitted = [{ op: "set", id: 7, props: { frameFit: "anchor" } }];
  assert.deepEqual(session["supported"](fitted)[0].props, {}, "frame-fit has a feature of its own");
  session.store.apply({ ...welcome, features: ["resize-border", "exit-transition", "session-lock", "image-preload", "scroll-settings",
                                               "frame-fit", "effect-velocity", "interactions", "typography",
                                               "progress-snap", "box-geometry"] });
  assert.equal(session["supported"](typeset), typeset);
  assert.equal(session["supported"](feedback), feedback);
  assert.equal(session["supported"](ops), ops);
  assert.equal(session["supported"](fitted), fitted);
  session.stop();
});

/** A session whose connection records what it sends, welcomed with FEATURES (and LOCKED). */
function connectedSession(features, locked) {
  const session = new Session({ socket: "/nonexistent", onError: (error) => { throw error; } });
  const sent = [];
  session["connection"].stop();
  session["connection"] = { connected: true, send: (message) => { sent.push(message); return true; }, stop() {} };
  session.receive({ type: "welcome", protocol: 3, instance: "1", display: "wayland-1", outputs: [], cameras: [], focus: [],
                    shares: [], modifiers: [], windows: [], features, ...(locked === undefined ? {} : { locked }) });
  return { session, sent };
}

test("baseline queries opt in and fall back across v3 connections", async () => {
  const props = Object.freeze({ text: "123", letterSpacing: .5, fontFeatures: "tnum=1" });
  const query = Object.freeze({ lines: true, baselines: true });
  for (const supported of [false, true]) {
    const { session, sent } = connectedSession(supported ? ["typography"] : []);
    try {
      const pending = session.queryText(props, query);
      const request = sent.at(-1);
      assert.deepEqual(request, { type: "text-query", id: request.id, props: supported ? props : { text: "123" },
        lines: true, ...(supported ? { baselines: true } : {}) });
      session.receive({ type: "text-queried", id: request.id, width: 24, height: 16,
        ...(supported ? { baseline: 12 } : {}) });
      assert.equal((await pending).baseline, supported ? 12 : undefined);
    } finally {
      session.stop();
    }
  }
});

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("the lock goes before the commit that draws it, outlasts its component, and only its holder opens it", async () => {
  const { session, sent } = connectedSession(["session-lock"], false);
  try {
    function Lock({ locked }) {
      useSessionLock(locked);
      return locked ? h(Rect, { width: 10, height: 10 }) : null;
    }
    const render = async (element) => {
      reconciler.updateContainerSync(element, session["root"], null, null);
      reconciler.flushSyncWork();
      await turn();
    };
    await render(h(Lock, { locked: true }));
    const types = sent.map((message) => message.type === "commit" ? "commit" : `${message.type} ${message.locked}`);
    assert.deepEqual(types, ["session-lock true", "commit"], "locked before the commit that shows the lock");
    assert.equal(session.store.locked(), true);
    sent.length = 0;
    await render(null);
    assert.ok(!sent.some((message) => message.type === "session-lock"), "unmounting the lock does not unlock");
    await render(h(Lock, { locked: false }));
    assert.deepEqual(sent.filter((message) => message.type === "session-lock"), [{ type: "session-lock", locked: false }]);
    assert.equal(session.store.locked(), false);
  } finally {
    session.stop();
  }
});

test("a director finding the session locked opens nothing it did not lock, and replays its scene when it locks", async () => {
  const { session, sent } = connectedSession(["session-lock"], true);
  try {
    assert.equal(session.store.locked(), true);
    session.setLocked(false);
    await turn();
    assert.deepEqual(sent, [], "a lock this director does not hold is not its to open");
    session["container"].committed = true;
    session.setLocked(true);
    await turn();
    assert.deepEqual(sent.map((message) => message.type), ["session-lock", "commit"]);
    assert.deepEqual(sent[1].ops[0], { op: "reset" }, "what it committed before it locked was set aside: it replays all");
    sent.length = 0;
    // A reconnect takes the lock again before the scene is replayed.
    session.receive({ type: "welcome", protocol: 3, instance: "2", display: "wayland-1", outputs: [], cameras: [], focus: [],
                      shares: [], modifiers: [], windows: [], features: ["session-lock"], locked: true });
    assert.deepEqual(sent.map((message) => message.type).slice(0, 2), ["session-lock", "commit"]);
  } finally {
    session.stop();
  }
});

test("without session-lock and send-keys nothing is sent, and sendKeys answers false", async () => {
  const { session, sent } = connectedSession(undefined);
  try {
    session.setLocked(true);
    assert.equal(await session.sendKeys("Shift+Insert"), false);
    await turn();
    assert.deepEqual(sent, []);
    assert.equal(session.store.locked(), false);
  } finally {
    session.stop();
  }
});

test("sendKeys sends the chord's key and modifiers, after this turn's messages, and answers with keys-sent", async () => {
  const { session, sent } = connectedSession(["send-keys"]);
  try {
    assert.deepEqual(parseChord("Super+ctrl+Insert"), { key: "Insert", modifiers: ["control", "logo"] });
    assert.deepEqual(parseChord("Ctrl+V"), { key: "v", modifiers: ["control"] }, "a letter names its key");
    assert.deepEqual(parseChord("Ctrl+Shift+V"), { key: "v", modifiers: ["control", "shift"] });
    assert.deepEqual(parseChord("ctrl+shift+v"), { key: "v", modifiers: ["control", "shift"] });
    assert.deepEqual(parseChord("exclam"), { key: "exclam", modifiers: [] }, "a symbol's own Shift is the compositor's");
    const pasted = session.sendKeys("Shift+Insert");
    session.focus(3);
    await turn();
    assert.deepEqual(sent.map((message) => message.type), ["focus", "send-keys"], "a focus of the same turn comes first");
    const request = sent[1];
    assert.deepEqual({ ...request, id: 0 }, { type: "send-keys", id: 0, key: "Insert", modifiers: ["shift"], window: undefined });
    session.receive({ type: "keys-sent", id: request.id });
    assert.equal(await pasted, true);
    const missing = session.sendKeys("ctrl+NoSuchKey", 4);
    await turn();
    const errors = [];
    const log = console.error;
    console.error = (text) => errors.push(text);
    session.receive({ type: "keys-sent", id: sent.at(-1).id, error: "Unknown key NoSuchKey." });
    console.error = log;
    assert.equal(await missing, false);
    assert.equal(sent.at(-1).window, 4);
    assert.match(errors[0], /NoSuchKey/);
  } finally {
    session.stop();
  }
});

test("the world's idle inhibit is sent while any holds it, again on reconnect, and not without idle-inhibit", async () => {
  const { session, sent } = connectedSession(["idle-inhibit"]);
  try {
    const first = session.inhibitIdle();
    const second = session.inhibitIdle();
    first();
    first();
    assert.deepEqual(sent, [{ type: "idle-inhibit", inhibit: true }], "sent when the first holds it, not as one of two lets go");
    second();
    assert.deepEqual(sent.at(-1), { type: "idle-inhibit", inhibit: false });
    const again = session.inhibitIdle();
    sent.length = 0;
    session.receive({ type: "welcome", protocol: 3, instance: "2", display: "wayland-1", outputs: [], cameras: [], focus: [],
                      shares: [], modifiers: [], windows: [], features: ["idle-inhibit"] });
    assert.deepEqual(sent.filter((message) => message.type === "idle-inhibit"), [{ type: "idle-inhibit", inhibit: true }]);
    again();
  } finally {
    session.stop();
  }
  const old = connectedSession(undefined);
  try {
    old.session.inhibitIdle()();
    assert.deepEqual(old.sent, []);
  } finally {
    old.session.stop();
  }
});

test("setInput sends touchpad and mouse scrolling only where the compositor has scroll-settings", () => {
  const settings = { scrollFactor: 0.4, touchpad: { naturalScroll: false, scrollFactor: 0.4 }, mouse: { scrollFactor: 2 } };
  const { session, sent } = connectedSession(["set-input", "scroll-settings"]);
  try {
    session.setInput(settings);
    const message = sent.at(-1);
    assert.deepEqual([message.touchpad, message.mouse, message["scroll-factor"]],
                     [{ "natural-scroll": false, "scroll-factor": 0.4 }, { "natural-scroll": undefined, "scroll-factor": 2 }, 0.4]);
    assert.deepEqual(session["supported"]([{ op: "set", id: 3, props: { scrollTouchpad: 1.5 } }])[0].props, { scrollTouchpad: 1.5 });
  } finally {
    session.stop();
  }
  const old = connectedSession(["set-input"]);
  try {
    old.session.setInput(settings);
    assert.equal("touchpad" in old.sent.at(-1) || "mouse" in old.sent.at(-1), false, "an old compositor hears the flat fields alone");
    assert.deepEqual(old.session["supported"]([{ op: "set", id: 3, props: { scrollTouchpad: 1.5, scrollMouse: 1 } }])[0].props, {});
  } finally {
    old.session.stop();
  }
});

test("setOutputPower sends output-power where the compositor has it, and outputs report power", () => {
  const output = { name: "DP-1", x: 0, width: 800, height: 600, scale: 1, "work-area": { x: 0, y: 0, width: 800, height: 600 } };
  const { session, sent } = connectedSession(["output-power"]);
  try {
    assert.equal(session.setOutputPower(undefined, false), true);
    assert.equal(session.setOutputPower("DP-1", true, false), true);
    assert.deepEqual(sent, [
      { type: "output-power", output: null, on: false, "wake-on-input": true },
      { type: "output-power", output: "DP-1", on: true, "wake-on-input": false },
    ]);
    session.receive({ type: "output", output: { ...output, power: false } });
    assert.equal(session.store.outputs()[0].power, false);
  } finally {
    session.stop();
  }
  const old = connectedSession(undefined);
  try {
    assert.equal(old.session.setOutputPower(undefined, false), false);
    assert.deepEqual(old.sent, []);
    old.session.receive({ type: "output", output });
    assert.equal(old.session.store.outputs()[0].power, true, "an older compositor's outputs are on");
    assert.equal(old.session.store.outputs()[0].enabled, true);
    assert.equal(old.session.store.outputs()[0].y, 0);
    assert.equal(old.session.store.outputs()[0].transform, "normal");
  } finally {
    old.session.stop();
  }
});

test("configureOutputs sends configure-output where supported and store parses rich output fields", () => {
  const wireOut = {
    name: "DP-1",
    x: 1920,
    y: 120,
    width: 2560,
    height: 1440,
    scale: 1,
    "work-area": { x: 0, y: 0, width: 2560, height: 1440 },
    power: true,
    enabled: true,
    refresh: 144000,
    transform: "90",
    make: "LG",
    model: "UltraFine",
    serial: "1234",
    description: "LG Electronics UltraFine",
    "physical-width": 600,
    "physical-height": 340,
    "current-mode": { width: 2560, height: 1440, refresh: 144000 },
    modes: [{ width: 2560, height: 1440, refresh: 144000, preferred: true }],
  };
  const { session, sent } = connectedSession(["output-config"]);
  try {
    session.receive({ type: "output", output: wireOut });
    const out = session.store.outputs()[0];
    assert.equal(out.y, 120);
    assert.equal(out.enabled, true);
    assert.equal(out.refresh, 144000);
    assert.equal(out.transform, "90");
    assert.equal(out.make, "LG");
    assert.equal(out.modes.length, 1);
    assert.equal(out.modes[0].preferred, true);
    assert.equal(
      session.configureOutputs([{ output: "DP-1", x: 0, y: 0, scale: 1.25, mode: { width: 2560, height: 1440, refresh: 144000 } }]),
      true,
    );
    assert.deepEqual(sent, [
      {
        type: "configure-output",
        outputs: [{ output: "DP-1", x: 0, y: 0, scale: 1.25, mode: { width: 2560, height: 1440, refresh: 144000 } }],
      },
    ]);
  } finally {
    session.stop();
  }
  const legacy = connectedSession(undefined);
  try {
    assert.equal(legacy.session.configureOutput({ output: "DP-1", x: 0, y: 0 }), false);
    assert.deepEqual(legacy.sent, []);
  } finally {
    legacy.session.stop();
  }
});

test("Store topics isolate unrelated updates and patchProps skips equal inline transform objects", async () => {
  const { session, sent } = connectedSession(["output-config"]);
  try {
    let windowsHits = 0;
    let peersHits = 0;
    let remoteHits = 0;
    const unsubWin = session.store.subscribeTopic("windows", () => { windowsHits++; });
    const unsubPeers = session.store.subscribeTopic("peers", () => { peersHits++; });
    const unsubRemote = session.store.subscribeTopic("remote", () => { remoteHits++; });

    session.receive({ type: "modifiers", seat: "seat0", modifiers: ["shift"] });
    session.receive({ type: "modifiers", seat: "seat0", modifiers: ["shift"] });
    session.receive({ type: "peers", peers: [{ id: 1, name: "Phone", controller: true, controlling: true,
                                               touch: false, posture: "phone", inset: 0, width: 400, height: 800,
                                               x: 10, y: 20, normX: 0.1, normY: 0.2, visible: true }] });
    session.receive({ type: "peers", peers: [{ id: 1, name: "Phone", controller: true, controlling: true,
                                               touch: false, posture: "phone", inset: 0, width: 400, height: 800,
                                               x: 12, y: 22, normX: 0.2, normY: 0.3, visible: true }] });
    assert.equal(windowsHits, 0);
    assert.equal(peersHits, 2);
    assert.equal(remoteHits, 1);
    unsubWin();
    unsubPeers();
    unsubRemote();

    function BoxView({ x }) {
      return h(Rect, { width: 20, height: 20, transform: translate(x, 0) });
    }
    const render = async (element) => {
      reconciler.updateContainerSync(element, session["root"], null, null);
      reconciler.flushSyncWork();
      await turn();
    };
    await render(h(BoxView, { x: 5 }));
    sent.length = 0;
    await render(h(BoxView, { x: 5 }));
    assert.deepEqual(sent, [], "equal inline transform object should emit no wire commit");
  } finally {
    session.stop();
  }
});
