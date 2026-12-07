// Layout styles: what crosses into Yoga, and that leaving the rest unset lays out as setting it would.
import assert from "node:assert/strict";
import test from "node:test";
import { Align, Display, Edge, FlexDirection, Gutter, Justify, PositionType, Wrap } from "yoga-layout";
import { applyLayoutStyle, calculateLayout, createLayoutNode, TextMetrics } from "../dist/layout.js";

/** Sets every property a style leaves unset to its default, as a new node was once given them. */
function setDefaults(node) {
  node.setPositionType(PositionType.Relative);
  for (const edge of [Edge.Left, Edge.Top, Edge.Right, Edge.Bottom]) node.setPosition(edge, undefined);
  node.setBorder(Edge.All, undefined);
  node.setDisplay(Display.Flex);
  node.setWidth("auto");
  node.setHeight("auto");
  node.setMinWidth(undefined);
  node.setMinHeight(undefined);
  node.setMaxWidth(undefined);
  node.setMaxHeight(undefined);
  node.setAspectRatio(undefined);
  node.setFlexGrow(0);
  node.setFlexShrink(1);
  node.setFlexBasis("auto");
  node.setAlignSelf(Align.Auto);
  for (const edge of [Edge.All, Edge.Horizontal, Edge.Vertical, Edge.Top, Edge.Right, Edge.Bottom, Edge.Left]) {
    node.setMargin(edge, undefined);
    node.setPadding(edge, undefined);
  }
  node.setFlexDirection(FlexDirection.Row);
  node.setFlexWrap(Wrap.NoWrap);
  node.setJustifyContent(Justify.FlexStart);
  node.setAlignItems(Align.Stretch);
  node.setAlignContent(Align.Stretch);
  for (const gutter of [Gutter.All, Gutter.Row, Gutter.Column]) node.setGap(gutter, undefined);
}

const styles = [
  { width: 300, height: 200, padding: 10, gap: 4, flexDirection: "column" },
  { flexGrow: 1 },
  { height: 20, marginX: 6 },
  { width: "50%", alignSelf: "center", maxWidth: 120 },
  { position: "absolute", x: 5, y: 7, width: 30, height: 30 },
  { flexBasis: 0, flexGrow: 2, minHeight: 15, borderWidth: 1 },
  {},
  { aspectRatio: 2, width: 40, justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap" },
];

function build(prepare) {
  const nodes = styles.map((style) => {
    const node = createLayoutNode();
    prepare(node);
    applyLayoutStyle(node, style, true);
    return node;
  });
  const [root, ...children] = nodes;
  children.forEach((child, index) => root.insertChild(child, index));
  calculateLayout(root);
  const boxes = nodes.map((node) => node.getComputedLayout());
  root.freeRecursive();
  return boxes;
}

test("a new node given only the style's own properties lays out as one given every default too", () => {
  assert.deepEqual(build(() => undefined), build(setDefaults));
});

test("a style changed back to unset properties restores their defaults", () => {
  const changed = (node) => {
    applyLayoutStyle(node, { flexGrow: 3, margin: 9, flexDirection: "column", position: "absolute", x: 4 }, true);
  };
  const boxes = build(() => undefined);
  const nodes = styles.map((style) => {
    const node = createLayoutNode();
    changed(node);
    applyLayoutStyle(node, style, true, { flexGrow: 3, margin: 9, flexDirection: "column", position: "absolute", x: 4 });
    return node;
  });
  const [root, ...children] = nodes;
  children.forEach((child, index) => root.insertChild(child, index));
  calculateLayout(root);
  assert.deepEqual(nodes.map((node) => node.getComputedLayout()), boxes);
  root.freeRecursive();
});

test("pending text metrics estimate multi-line height when constrained by maxWidth", () => {
  const metrics = new TextMetrics();
  const unconstrained = metrics.measure({ text: "A".repeat(80), fontSize: 12 });
  const constrained = metrics.measure({ text: "A".repeat(80), fontSize: 12 }, 120);
  assert.ok(constrained.width <= 120);
  assert.ok(constrained.height > unconstrained.height);
});
