// Web elements: what <div>, <span> and <img> with inline styles send to the compositor.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { Container, createRoot, reconciler } from "../dist/host.js";

function mount() {
  const commits = [];
  const container = new Container({ send: (ops) => commits.push(ops) });
  const root = createRoot(container, (error) => { throw error; });
  const render = (element) => {
    reconciler.updateContainerSync(element, root, null, null);
    reconciler.flushSyncWork();
    container.flush();
    return commits.at(-1);
  };
  return { container, render };
}

const creates = (ops) => ops.filter((op) => op.op === "create");

test("a div is a block of its children, sized as border-box", () => {
  const { render } = mount();
  const ops = render(h("div", { style: { width: 200, padding: "10px 20px", border: "2px solid #000",
                                         backgroundColor: "#ff0000", borderRadius: 8 } },
    h("div", { style: { height: 30 } }),
    h("div", { style: { height: 50, width: 40 } })));
  const [outer, first, second] = creates(ops);
  assert.equal(outer.type, "group");
  assert.deepEqual([outer.props.width, outer.props.height, outer.props.radius], [200, 104, 8]);
  assert.deepEqual([first.props.x, first.props.y, first.props.width, first.props.height], [22, 12, 156, 30],
                   "a block child is as wide as its parent's content box");
  assert.deepEqual([second.props.x, second.props.y, second.props.width], [22, 42, 40]);
});

test("a block's children keep their heights; a flex row shares its width", () => {
  const { render } = mount();
  const ops = render(h("div", { style: { width: 100, height: 40 } },
    h("div", { style: { height: 30 } }),
    h("div", { style: { display: "flex", gap: 10, height: 30 } },
      h("div", { style: { flex: 1 } }), h("div", { style: { flex: 1 } }))));
  const [, first, row, left, right] = creates(ops);
  assert.deepEqual([first.props.height, row.props.y, row.props.height], [30, 30, 30]);
  assert.deepEqual([left.props.width, right.props.x, right.props.width], [45, 55, 45]);
});

test("text styles are inherited, and nested text elements style their part", () => {
  const { render } = mount();
  const ops = render(h("div", { style: { color: "#ff0000", fontSize: 20, fontFamily: "Noto Sans" } },
    "plain",
    h("div", null, h("p", { style: { fontWeight: 600 } }, "Hello ", h("b", { style: { color: "#00f" } }, "there")))));
  const [, plain, , paragraph] = creates(ops);
  assert.equal(plain.type, "text");
  assert.deepEqual([plain.props.text, plain.props.fontSize, plain.props.font, plain.props.color],
                   ["plain", 20, "Noto Sans", [1, 0, 0, 1]]);
  assert.deepEqual([paragraph.props.fontSize, paragraph.props.fontWeight, paragraph.props.markup], [20, 600, true]);
  assert.equal(paragraph.props.text, 'Hello <span weight="700" foreground="#0000ff">there</span>');
});

test("a change of an inherited style reaches the text below", () => {
  const { render } = mount();
  const tree = (color) => h("div", { style: { color } }, h("div", null, h("span", null, "label")));
  render(tree("#000000"));
  const ops = render(tree("#00ff00"));
  // Instances are numbered as React makes them, innermost first: 1 is the span.
  assert.deepEqual(ops, [{ op: "set", id: 1, props: { color: [0, 1, 0, 1] } }]);
});

test("handlers hear DOM events, and a click when a press ends where it began", () => {
  const { container, render } = mount();
  const heard = [];
  render(h("button", { onClick: (event) => heard.push([event.type, event.button, event.clientX]),
                       onMouseEnter: (event) => heard.push([event.type]) }, "Go"));
  const pointer = { type: "event", node: 2, output: "o", "screen-x": 5, "screen-y": 6, "local-x": 1, "local-y": 1,
                    modifiers: [] };
  container.dispatch({ ...pointer, name: "pointerenter", from: null });
  container.dispatch({ ...pointer, name: "pointerdown", button: 272 });
  container.dispatch({ ...pointer, name: "pointerup", button: 272 });
  container.dispatch({ ...pointer, name: "pointerdown", button: 272 });
  container.dispatch({ ...pointer, name: "pointerup", button: 272, "local-x": -40 });
  assert.deepEqual(heard, [["mouseenter"], ["click", 0, 5]]);
});

test("css decorations become the node's own", () => {
  const { render } = mount();
  const ops = render(h("div", { style: {
    width: 10, height: 10, opacity: 0.5, transform: "translate(4px, 2px) rotate(90deg)", overflow: "hidden",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.5)", background: "linear-gradient(90deg, #f00, #00f)",
    transition: "opacity 0.2s ease-out",
  } }));
  const [box] = creates(ops);
  assert.equal(box.props.opacity, 0.5);
  assert.equal(box.props.clip, true);
  assert.deepEqual(box.props.transform, [["translate", 4, 2, 0], ["rotate", 0, 0, 1, Math.PI / 2]]);
  assert.deepEqual(Object.keys(box.props.transition), ["opacity"]);
  assert.deepEqual(box.props.shaders.map((use) => use.id), ["shadow", "box"]);
  assert.equal(box.props.shaders[1].uniforms.fillAngle, 0);
});
