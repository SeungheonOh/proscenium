// Tests for proscenium/ui native engine upgrades:
// decay motion, rounded boxes, blur and shadows, unified focus engine,
// Pressable, TextField (editing, Undo/Redo, Pango queryText), ScrollView physics,
// controls keyboard activation, Menu and Dialog.

import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { Container, createRoot, reconciler } from "../dist/host.js";
import { decay, spring } from "../dist/motion.js";
import { backdropBlur, boxPaint, boxShadow } from "../dist/shader.js";
import {
  addDockTab,
  blurAll,
  Button,
  Checkbox,
  CommandPalette,
  computeDockDropZone,
  computeSplitRects,
  computeVirtualWindow,
  createPane,
  crispLightTheme,
  darkTheme,
  Dialog,
  DockLayout,
  DragOverlay,
  DragProvider,
  dropDockTab,
  findDockPane,
  findTabPane,
  focusNext,
  focusPrevious,
  FocusScope,
  fuzzyMatchCommand,
  Kbd,
  layoutDockTree,
  lightTheme,
  listDockPanes,
  mergeAllDockPanes,
  Menu,
  obsidianTheme,
  paperTheme,
  Pressable,
  ProgressBar,
  removeDockTab,
  reorderDockTab,
  ScrollView,
  SegmentedControl,
  SelectableText,
  setDockActiveTab,
  slateTheme,
  toggleDockSplitOrientation,
  VirtualList,
  Slider,
  SplitPane,
  StatusBar,
  StatusBarItem,
  Surface,
  Switch,
  TabBar,
  TextField,
  ThemeProvider,
  useDraggable,
  useDropZone,
  useFocusable,
  withDensity,
} from "../dist/ui/index.js";
import { dispatchFocusInput, dispatchFocusKey, getFocusedId, resetFocusForTest } from "../dist/ui/focus.js";

function mount() {
  const commits = [];
  const container = new Container({ send: (ops) => commits.push(ops) });
  const root = createRoot(container, (error) => { throw error; });
  const flush = () => {
    reconciler.flushSyncWork();
    reconciler.flushPassiveEffects?.();
    container.flush();
  };
  const render = (element) => {
    reconciler.updateContainerSync(element, root, null, null);
    flush();
    return commits.at(-1);
  };
  const act = (fn) => {
    let result;
    reconciler.flushSyncFromReconciler(() => {
      result = fn();
    });
    flush();
    return result;
  };
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    flush();
  };
  const unmount = () => {
    reconciler.updateContainerSync(null, root, null, null);
    flush();
  };
  return { container, commits, render, act, settle, flush, unmount };
}

function keyEvent(key, extra = {}) {
  return {
    key,
    text: key.length === 1 ? key : "",
    code: 0,
    pressed: true,
    repeat: false,
    modifiers: [],
    ...extra,
  };
}

function findNodes(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) findNodes(child, predicate, out);
  return out;
}

test("decay() encodes wire decay motion", () => {
  assert.deepEqual(decay(0.4, { rest: 0.25 }), { type: "decay", duration: 0.4, delay: undefined, rest: 0.25 });
  assert.equal(decay(0).duration, 0.01);
});

test("box, backdrop and shadow use the same continuous corners", () => {
  assert.match(boxPaint.op.source, /stage_box_layers\(point, half_size, corner, border, pixel\)/);
  assert.match(backdropBlur.op.source, /stage_box_coverage\(position - half_size, half_size, corner, pixel\)/);
  assert.ok(backdropBlur.op.source.includes("mix(vec3(luma), col, 1.45)"), "backdropBlur boosts vibrancy");
  assert.ok(backdropBlur.op.source.includes("gl_FragCoord.xy"), "backdropBlur dithers to prevent banding");
  assert.match(boxShadow.op.source, /stage_box_exponent\(hs, r\)/);
  assert.match(boxShadow.op.source, /stage_box_coverage\(point, hs, r, pixel\)/);
  assert.deepEqual(boxShadow.op.extent.uniforms, {
    blur: 1.5, spread: 1, x: [-1, 0, 1, 0], y: [0, -1, 0, 1],
  });
});

test("focus engine handles Tab/Shift+Tab, modality focusVisible, FocusScope trap, and Escape", () => {
  resetFocusForTest();
  const { render, act, unmount } = mount();
  const seen = [];
  let escaped = false;

  function Item({ id, trapChild }) {
    const f = useFocusable({ disabled: id === "disabled" });
    seen.push({ id, focused: f.focused, focusVisible: f.focusVisible, trapChild });
    return null;
  }

  function App({ showTrap }) {
    return h("group", null,
      h(Item, { id: "a" }),
      h(Item, { id: "disabled" }),
      h(Item, { id: "b" }),
      showTrap && h(FocusScope, { trap: true, autoFocus: true, onEscape: () => { escaped = true; } },
        h(Item, { id: "m1", trapChild: true }),
        h(Item, { id: "m2", trapChild: true })));
  }

  render(h(App, { showTrap: false }));
  assert.equal(getFocusedId(), null);

  assert.equal(act(() => focusNext()), true);
  assert.equal(seen.findLast((x) => x.id === "a").focusVisible, true);

  // Tab skips disabled and goes to "b"
  assert.equal(act(() => dispatchFocusKey(keyEvent("Tab"))), true);
  assert.equal(seen.findLast((x) => x.id === "b").focused, true);
  assert.equal(seen.findLast((x) => x.id === "b").focusVisible, true);

  // Shift+Tab goes back to "a"
  assert.equal(act(() => dispatchFocusKey(keyEvent("Tab", { modifiers: ["shift"] }))), true);
  const aId = getFocusedId();
  assert.equal(seen.findLast((x) => x.id === "a").focused, true);

  // Opening trapped FocusScope auto-focuses "m1" and traps Tab inside m1/m2
  act(() => render(h(App, { showTrap: true })));
  assert.equal(seen.findLast((x) => x.id === "m1").focused, true);
  act(() => dispatchFocusKey(keyEvent("Tab")));
  assert.equal(seen.findLast((x) => x.id === "m2").focused, true);
  act(() => dispatchFocusKey(keyEvent("Tab")));
  assert.equal(seen.findLast((x) => x.id === "m1").focused, true, "Tab wraps within trapped scope");

  // Escape calls onEscape on trapped scope
  assert.equal(act(() => dispatchFocusKey(keyEvent("Escape"))), true);
  assert.equal(escaped, true);

  // Closing trap restores focus to "a"
  act(() => render(h(App, { showTrap: false })));
  assert.equal(getFocusedId(), aId, "focus restores to previous control when trap unmounts");

  act(() => blurAll());
  assert.equal(getFocusedId(), null);
  unmount();
  resetFocusForTest();
});

test("static Pressable leaves pointer feedback to the compositor and reflects keyboard focus", () => {
  resetFocusForTest();
  const { container, commits, render, act, unmount } = mount();
  let count = 0;
  const props = { width: 100, height: 32, whileHover: { opacity: 0.8 }, whilePress: { opacity: 0.6 },
    whileFocus: { radius: 12 }, onPress: () => count++ };
  render(h(Pressable, props));
  const box = container.children[0];
  const hit = box.children.at(-1);
  assert.deepEqual(box.wire.interaction.hover, { opacity: 0.8 });
  assert.equal(hit.handlers.has("pointerenter"), false);
  const before = commits.length;
  for (const name of ["pointerdown", "pointerup"]) {
    act(() => container.dispatch({ type: "event", node: hit.id, name, button: 272, "local-x": 5, "local-y": 5 }));
    assert.equal(hit.handlers.has("pointermove"), false);
  }
  assert.equal(count, 1);
  assert.equal(commits.length, before);
  render(h(Pressable, { ...props, focusable: true }));
  act(() => focusNext());
  assert.equal(box.wire.interaction.focused, true);
  act(() => dispatchFocusKey(keyEvent("space")));
  assert.equal(box.wire.interaction.pressed, true);
  act(() => blurAll());
  assert.equal(box.wire.interaction.pressed, undefined);
  assert.equal(box.wire.interaction.focused, undefined);
  render(h(Pressable, { ...props, disabled: true }));
  assert.equal(box.wire.interaction, undefined);
  unmount();
  resetFocusForTest();
});

test("Pressable finishes tracking an active press when its children turn static", () => {
  const { container, render, act, unmount } = mount();
  let state, presses = 0;
  const props = { width: 100, height: 32, onPress: () => presses++ };
  const child = (next) => { state = next; return null; };
  render(h(Pressable, props, child));
  const hit = container.children[0].children.at(-1);
  const send = (name) => act(() => container.dispatch({
    type: "event", node: hit.id, name, button: 272, "local-x": 5, "local-y": 5,
  }));
  send("pointerenter");
  send("pointerdown");
  assert.ok(state.hovered && state.pressed);
  render(h(Pressable, props));
  send("pointerup");
  send("pointerleave");
  assert.equal(presses, 1);
  assert.equal(hit.handlers.has("pointermove"), false);
  assert.equal(hit.handlers.has("pointerleave"), false);
  render(h(Pressable, props, child));
  assert.equal(state.pressed, false);
  assert.equal(state.hovered, false);
  unmount();
});

test("Pressable supports keyboard Space/Return, double-click, secondary press, and focusVisible", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();
  let presses = 0;
  let doubles = 0;
  let rightClicks = 0;
  let lastState = null;

  render(h(Pressable, {
    focusable: true,
    onPress: () => presses++,
    onDoublePress: () => doubles++,
    onSecondaryPress: () => rightClicks++,
    style: (s) => { lastState = s; return { width: 100, height: 32 }; },
  }));

  act(() => focusNext());
  assert.equal(lastState.focused, true);
  assert.equal(lastState.focusVisible, true);

  // Space press + release activates onPress
  act(() => dispatchFocusKey(keyEvent("space", { pressed: true })));
  assert.equal(lastState.pressed, true);
  assert.equal(presses, 0);
  act(() => dispatchFocusKey(keyEvent("space", { pressed: false })));
  assert.equal(lastState.pressed, false);
  assert.equal(presses, 1);

  const hitNode = findNodes(container.children[0], (n) => n.handlers.has("pointerdown")).at(-1);
  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerdown", button: 272, "click-count": 2, "local-x": 10, "local-y": 10 }));
  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerup", button: 272, "local-x": 10, "local-y": 10 }));
  assert.equal(doubles, 1);
  assert.equal(presses, 2);
  assert.equal(lastState.focusVisible, false, "pointer click switches modality so focusVisible turns off");

  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerdown", button: 273, "click-count": 1, "local-x": 10, "local-y": 10 }));
  assert.equal(rightClicks, 1);

  unmount();
  resetFocusForTest();
});

test("TextField edits, selects, scrolls, and coalesces Undo/Redo without caret-text hack", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();
  let current = "hello";

  function Wrapper() {
    return h(TextField, {
      value: current,
      autoFocus: true,
      onChangeText: (next) => {
        current = next;
        render(h(Wrapper));
      },
    });
  }

  render(h(Wrapper));
  // Ensure there is only ONE text node (no invisible duplicate caret <Text>)
  const texts = findNodes(container.children[0], (n) => n.type === "text");
  assert.equal(texts.length, 1, "TextField uses a crisp Rect caret instead of a duplicate Text node");

  // Type "!" then " " -> coalesced/edited
  act(() => dispatchFocusKey(keyEvent("!", { text: "!" })));
  assert.equal(current, "hello!");

  // Select all & BackSpace
  act(() => dispatchFocusKey(keyEvent("a", { modifiers: ["control"] })));
  act(() => dispatchFocusKey(keyEvent("BackSpace")));
  assert.equal(current, "");

  // Undo restores "hello!", Undo again restores "hello"
  act(() => dispatchFocusKey(keyEvent("z", { modifiers: ["control"] })));
  assert.equal(current, "hello!");
  act(() => dispatchFocusKey(keyEvent("z", { modifiers: ["control"] })));
  assert.equal(current, "hello");

  // Redo brings back "hello!"
  act(() => dispatchFocusKey(keyEvent("z", { modifiers: ["control", "shift"] })));
  assert.equal(current, "hello!");

  // Outside click blurs TextField cleanly
  act(() => dispatchFocusInput({ kind: "button", button: 272 }));
  unmount();
  resetFocusForTest();
});

test("TextField predictive caret tracks rapid typing and backspace synchronously", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();
  let current = "hello";

  function Wrapper() {
    return h(TextField, {
      value: current,
      autoFocus: true,
      onChangeText: (next) => {
        current = next;
        render(h(Wrapper));
      },
    });
  }

  render(h(Wrapper));
  const caretRect = () => findNodes(container.children[0], (n) => n.type === "rect" && n.wire.width === 2)[0];
  let prevX = caretRect()?.wire.x ?? -1;
  assert.ok(prevX > 0, "caret starts at end of initial text");

  // Rapid burst without waiting for async queryText: caret must stay ahead of every typed char
  for (const ch of " world123") {
    act(() => dispatchFocusKey(keyEvent(ch, { text: ch })));
    const nextX = caretRect()?.wire.x ?? -1;
    assert.ok(nextX > prevX, `caret x should advance synchronously after typing '${ch}' (${prevX} -> ${nextX})`);
    prevX = nextX;
  }
  assert.equal(current, "hello world123");

  // Backspace synchronously moves caret left
  act(() => dispatchFocusKey(keyEvent("BackSpace")));
  const afterBsX = caretRect()?.wire.x ?? -1;
  assert.ok(afterBsX < prevX, `caret x should retreat synchronously on BackSpace (${prevX} -> ${afterBsX})`);

  // Clearing returns caret to x=0
  act(() => dispatchFocusKey(keyEvent("a", { modifiers: ["control"] })));
  act(() => dispatchFocusKey(keyEvent("BackSpace")));
  assert.equal(current, "");
  assert.equal(caretRect()?.wire.x, 0, "caret returns to x=0 when cleared");

  unmount();
  resetFocusForTest();
});

test("TextField long single-line text stays unconstrained and visible while scrolling horizontally", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();
  let current = "a".repeat(120);

  function Wrapper() {
    return h(TextField, {
      value: current,
      width: 180,
      autoFocus: true,
      onChangeText: (next) => {
        current = next;
        render(h(Wrapper));
      },
    });
  }

  render(h(Wrapper));
  // Trigger another char at the end so viewport layout + horizontal scrollX settle
  act(() => dispatchFocusKey(keyEvent("x", { text: "x" })));

  const field = container.children[0];
  const viewport = field.children[0];
  const scroller = viewport.children[0];
  const textNode = findNodes(scroller, (n) => n.type === "text")[0];
  const caretNode = findNodes(scroller, (n) => n.type === "rect" && n.wire.width === 2)[0];

  assert.ok(viewport.wire.width <= 180, `viewport stays constrained (${viewport.wire.width})`);
  assert.ok(textNode.wire.width > 400, `single-line text keeps full unconstrained width (${textNode.wire.width}) instead of wrapping`);
  assert.ok(scroller.wire.x < -200, `scroller shifts left to reveal tail (${scroller.wire.x})`);
  const visibleCaretX = caretNode.wire.x + scroller.wire.x;
  assert.ok(
    visibleCaretX >= 0 && visibleCaretX <= viewport.wire.width,
    `caret remains inside viewport (${visibleCaretX} in 0..${viewport.wire.width})`,
  );

  unmount();
  resetFocusForTest();
});

test("ScrollView handles wheel scroll, touchpad decay/rubber-band, and keyboard scrolling", async () => {
  resetFocusForTest();
  const { container, render, act, settle, unmount } = mount();
  let scrolledTo = null;
  let atEndState = true;

  render(h(ScrollView, {
    width: 200,
    height: 150,
    focusable: true,
    onScroll: (y) => { scrolledTo = y; },
    onAtEndChange: (next) => { atEndState = next; },
  }, h("box", { width: 200, height: 600 })));

  const viewport = container.children[0];
  const content = viewport.children[0];
  assert.ok(viewport.handlers.has("wheel"));

  // One standard Wayland mouse wheel detent (discrete: 120) scrolls down 72px (not 120 * 72!)
  act(() => container.dispatch({
    type: "event",
    node: viewport.id,
    name: "wheel",
    orientation: "vertical",
    delta: 15,
    discrete: 120,
    source: "wheel",
  }));
  await settle();
  assert.equal(scrolledTo, 72);
  assert.equal(content.wire.y, -72);

  // High-res mouse wheel micro-tick (discrete: 30 = 1/4 detent) scrolls smoothly by 24px
  act(() => container.dispatch({
    type: "event",
    node: viewport.id,
    name: "wheel",
    orientation: "vertical",
    delta: 3.75,
    discrete: 30,
    source: "wheel",
  }));
  await settle();
  assert.equal(scrolledTo, 96);
  assert.equal(content.wire.y, -96);

  // Touchpad drag past top triggers rubber-band (< 0 offset -> positive y)
  act(() => container.dispatch({
    type: "event",
    node: viewport.id,
    name: "wheel",
    orientation: "vertical",
    delta: -120,
    discrete: 0,
    source: "finger",
  }));
  await settle();
  assert.ok(scrolledTo < 0 && scrolledTo > -120, "overscroll applies rubber-band resistance");

  // axis_stop (delta: 0) snaps back to 0 with rubber spring
  act(() => container.dispatch({
    type: "event",
    node: viewport.id,
    name: "wheel",
    orientation: "vertical",
    delta: 0,
    discrete: 0,
    source: "finger",
  }));
  await settle();
  assert.equal(scrolledTo, 0);
  assert.equal(content.wire.y, 0);

  // Keyboard End / Home
  act(() => focusNext());
  act(() => dispatchFocusKey(keyEvent("End")));
  await settle();
  assert.equal(scrolledTo, 450);
  assert.equal(atEndState, true, "onAtEndChange reports true at End");
  act(() => dispatchFocusKey(keyEvent("Home")));
  await settle();
  assert.equal(scrolledTo, 0);
  assert.equal(atEndState, false, "onAtEndChange reports false away from End");

  unmount();
  resetFocusForTest();
});

test("Controls (Switch, Slider, SegmentedControl, Checkbox, ProgressBar) respond to keyboard & render cleanly", () => {
  resetFocusForTest();
  const { render, act, unmount } = mount();
  let sw = false;
  let cb = false;
  let slider = 0.5;
  let seg = "a";

  function Panel() {
    return h("box", { flexDirection: "column" },
      h(Switch, { value: sw, onValueChange: (v) => { sw = v; render(h(Panel)); } }),
      h(Checkbox, { value: cb, onValueChange: (v) => { cb = v; render(h(Panel)); }, label: "Check" }),
      h(Slider, { value: slider, min: 0, max: 1, step: 0.1, onValueChange: (v) => { slider = Math.round(v * 10) / 10; render(h(Panel)); } }),
      h(SegmentedControl, {
        value: seg,
        options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
        onChange: (v) => { seg = v; render(h(Panel)); },
      }),
      h(ProgressBar, { value: null, width: 200 }));
  }

  render(h(Panel));
  act(() => focusNext()); // Switch
  act(() => dispatchFocusKey(keyEvent("space", { pressed: true })));
  act(() => dispatchFocusKey(keyEvent("space", { pressed: false })));
  assert.equal(sw, true);

  act(() => focusNext()); // Checkbox
  act(() => dispatchFocusKey(keyEvent("Return", { pressed: true })));
  act(() => dispatchFocusKey(keyEvent("Return", { pressed: false })));
  assert.equal(cb, true);

  act(() => focusNext()); // Slider
  act(() => dispatchFocusKey(keyEvent("Right")));
  assert.equal(slider, 0.6);
  act(() => dispatchFocusKey(keyEvent("End")));
  assert.equal(slider, 1);

  act(() => focusNext()); // SegmentedControl
  act(() => dispatchFocusKey(keyEvent("Right")));
  assert.equal(seg, "b");

  unmount();
  resetFocusForTest();
});

test("Menu and Dialog support keyboard navigation, destructive confirmation, and focus restore", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();
  let picked = null;
  let menuClosed = false;
  let dialogClosed = false;

  render(h(Menu, {
    open: true,
    x: 100,
    y: 100,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    title: "Actions",
    onClose: () => { menuClosed = true; },
    items: [
      { label: "Copy", keys: "Ctrl+C", onSelect: () => { picked = "copy"; } },
      "separator",
      { label: "Delete", confirm: "Confirm Delete", onSelect: () => { picked = "delete"; } },
    ],
  }));

  // Down moves from Copy to Delete; first Enter arms confirm-in-place, second executes
  act(() => dispatchFocusKey(keyEvent("Down")));
  act(() => dispatchFocusKey(keyEvent("Return")));
  assert.equal(picked, null, "first activation of confirm item asks in-place");
  assert.equal(menuClosed, false);
  const texts = findNodes(container.children[0], (n) => n.type === "text").map((n) => n.wire.text);
  assert.ok(texts.includes("Confirm Delete"));

  act(() => dispatchFocusKey(keyEvent("Return")));
  assert.equal(picked, "delete");
  assert.equal(menuClosed, true);

  render(h(Dialog, {
    open: true,
    title: "Confirm",
    description: "Are you sure?",
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    onClose: () => { dialogClosed = true; },
    actions: [{ label: "OK", onPress: () => {} }],
  }));
  act(() => dispatchFocusKey(keyEvent("Escape")));
  assert.equal(dialogClosed, true);

  unmount();
  resetFocusForTest();
});


test("Controls keep identical layout width/height on hover, press, and focusVisible across themes", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();

  assert.equal(slateTheme.surfaceBlur, 0);
  assert.equal(slateTheme.radii.lg, 8);
  assert.equal(paperTheme.surfaceBlur, 12);
  assert.equal(paperTheme.radii.lg, 18);
  assert.ok(lightTheme.surfaceBlur > 0 && darkTheme.surfaceBlur > 0);

  for (const theme of [lightTheme, darkTheme, slateTheme, paperTheme]) {
    render(h(ThemeProvider, { theme },
      h("box", { flexDirection: "row", gap: 10 },
        h(Surface, { variant: "glass" }, h(Button, { label: "Hover Me", variant: "secondary" })),
        h(Button, { label: "Action", variant: "filled" }),
        h(Switch, { value: false }),
        h(Checkbox, { value: false, label: "Option" }),
        h(SegmentedControl, {
          value: "a",
          options: [{ value: "a", label: "One" }, { value: "b", label: "Two" }],
        }))));

    const boxes = container.children[0].children;
    const secondaryBtn = boxes[0].children[0];
    const filledBtn = boxes[1];
    const swNode = boxes[2];
    const cbNode = boxes[3];
    const segNode = boxes[4];
    const before = {
      sec: { ...secondaryBtn.layout },
      fil: { ...filledBtn.layout },
      sw: { ...swNode.layout },
      cb: { ...cbNode.layout },
      seg: { ...segNode.layout },
    };

    // Hover secondary button -> identical dimensions
    act(() => container.dispatch({ type: "event", node: secondaryBtn.id, name: "pointerenter", from: 0, "local-x": 5, "local-y": 5 }));
    assert.deepEqual({ w: secondaryBtn.layout.width, h: secondaryBtn.layout.height }, { w: before.sec.width, h: before.sec.height });
    act(() => container.dispatch({ type: "event", node: secondaryBtn.id, name: "pointerleave", to: 0, "local-x": 5, "local-y": 5 }));

    // Press filled button -> identical layout dimensions
    act(() => container.dispatch({ type: "event", node: filledBtn.id, name: "pointerdown", button: 272, "click-count": 1, "local-x": 5, "local-y": 5 }));
    assert.deepEqual({ w: filledBtn.layout.width, h: filledBtn.layout.height }, { w: before.fil.width, h: before.fil.height });
    act(() => container.dispatch({ type: "event", node: filledBtn.id, name: "pointerup", button: 272, "local-x": 5, "local-y": 5 }));

    // Keyboard focus across controls -> identical layout dimensions
    for (let i = 0; i < 5; i++) {
      act(() => focusNext());
      assert.deepEqual({ w: secondaryBtn.layout.width, h: secondaryBtn.layout.height }, { w: before.sec.width, h: before.sec.height });
      assert.deepEqual({ w: swNode.layout.width, h: swNode.layout.height }, { w: before.sw.width, h: before.sw.height });
      assert.deepEqual({ w: cbNode.layout.width, h: cbNode.layout.height }, { w: before.cb.width, h: before.cb.height });
      assert.deepEqual({ w: segNode.layout.width, h: segNode.layout.height }, { w: before.seg.width, h: before.seg.height });
    }
    act(() => blurAll());
  }

  unmount();
  resetFocusForTest();
});

test("GPUI/Rune themes, withDensity cache, Pressable clearHoverOnPress, Kbd, StatusBar, and CommandPalette", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();

  assert.equal(obsidianTheme.density, "compact");
  assert.equal(obsidianTheme.surfaceBlur, 0);
  assert.equal(crispLightTheme.density, "compact");
  assert.equal(crispLightTheme.surfaceBlur, 0);
  assert.equal(withDensity(obsidianTheme, "compact"), obsidianTheme);
  const comfyObsidian = withDensity(obsidianTheme, "comfortable");
  assert.equal(comfyObsidian.density, "comfortable");
  assert.equal(withDensity(obsidianTheme, "comfortable"), comfyObsidian);

  // fuzzyMatchCommand scoring
  const sampleCmd = { id: "a", title: "Toggle Theme Preset", category: "Appearance", keywords: ["dark", "slate"], onSelect: () => {} };
  assert.equal(fuzzyMatchCommand("", sampleCmd), 0);
  assert.ok(fuzzyMatchCommand("toggle", sampleCmd) > fuzzyMatchCommand("ttp", sampleCmd));
  assert.ok(fuzzyMatchCommand("slate", sampleCmd) > 0);
  assert.equal(fuzzyMatchCommand("zzzz", sampleCmd), -1);

  // Pressable clearHoverOnPress clears hover state when pressed
  const hoverHistory = [];
  let fired = 0;
  render(h(Pressable, {
    clearHoverOnPress: true,
    onHoverChange: (v) => hoverHistory.push(v),
    onPress: () => fired++,
    style: { width: 80, height: 24 },
  }));
  const hitNode = findNodes(container.children[0], (n) => n.handlers.has("pointerdown")).at(-1);
  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerenter", from: 0, "local-x": 5, "local-y": 5 }));
  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerdown", button: 272, "click-count": 1, "local-x": 5, "local-y": 5 }));
  act(() => container.dispatch({ type: "event", node: hitNode.id, name: "pointerup", button: 272, "local-x": 5, "local-y": 5 }));
  assert.equal(fired, 1);
  assert.deepEqual(hoverHistory, [true, false]);

  // Kbd + StatusBar + StatusBarItem
  let barClicked = false;
  render(h(ThemeProvider, { theme: obsidianTheme },
    h(StatusBar, {
      left: h(StatusBarItem, { dot: "#10b981", label: "main", detail: "+4 -1", onPress: () => { barClicked = true; } }),
      right: h(Kbd, { keys: "Super+Shift+P" }),
    })));
  const barTexts = findNodes(container.children[0], (n) => n.type === "text").map((n) => n.wire.text);
  assert.ok(barTexts.includes("main"));
  assert.ok(barTexts.includes("⌘"));
  assert.ok(barTexts.includes("⇧"));
  assert.ok(barTexts.includes("P"));
  const barHit = findNodes(container.children[0], (n) => n.handlers.has("pointerup")).at(0);
  act(() => container.dispatch({ type: "event", node: barHit.id, name: "pointerdown", button: 272, "click-count": 1, "local-x": 5, "local-y": 5 }));
  act(() => container.dispatch({ type: "event", node: barHit.id, name: "pointerup", button: 272, "local-x": 5, "local-y": 5 }));
  assert.equal(barClicked, true);

  // CommandPalette keyboard navigation and execution
  let ran = null;
  let closed = false;
  render(h(ThemeProvider, { theme: obsidianTheme },
    h(CommandPalette, {
      open: true,
      bounds: { x: 0, y: 0, width: 900, height: 600 },
      onClose: () => { closed = true; },
      commands: [
        { id: "first", title: "First Command", shortcut: "Super+1", onSelect: () => { ran = "first"; } },
        { id: "second", title: "Second Command", subtitle: "Workspace action", onSelect: () => { ran = "second"; } },
      ],
    })));
  act(() => dispatchFocusKey(keyEvent("Down")));
  act(() => dispatchFocusKey(keyEvent("Return")));
  assert.equal(ran, "second");
  assert.equal(closed, true);

  // computeSplitRects & SplitPane
  const hLayout = computeSplitRects({ x: 10, y: 20, width: 1001, height: 500 }, "horizontal", 0.5, { minFirst: 200, minSecond: 200 });
  assert.equal(hLayout.first.width, 500);
  assert.equal(hLayout.divider.x, 510);
  assert.equal(hLayout.second.x, 511);
  assert.equal(hLayout.second.width, 500);

  const clampedV = computeSplitRects({ x: 0, y: 0, width: 400, height: 301 }, "vertical", 0.01, { minFirst: 100, minSecond: 120 });
  assert.equal(clampedV.first.height, 100);
  assert.equal(clampedV.second.height, 200);

  let updatedRatio = null;
  render(h(ThemeProvider, { theme: obsidianTheme },
    h(SplitPane, {
      bounds: { x: 0, y: 0, width: 801, height: 400 },
      ratio: 0.5,
      onRatioChange: (r) => { updatedRatio = r; },
      renderFirst: (rect) => h("box", { ...rect }),
      renderSecond: (rect) => h("box", { ...rect }),
    })));
  assert.equal(updatedRatio, null);
  assert.equal(container.children[0].wire.width, 400);
  assert.equal(container.children[1].wire.x, 401);

  unmount();
  resetFocusForTest();
});

test("Dock tree operations (layout, drop zones, split, merge, reorder, prune) & DragProvider/TabBar", () => {
  resetFocusForTest();
  const { container, render, act, unmount } = mount();

  // 1. Pure Dock tree operations
  let tree = createPane("p1", ["code", "a", "b"], "code");
  tree = reorderDockTab(tree, "p1", "code", 3);
  assert.deepEqual(findDockPane(tree, "p1").tabs, ["a", "b", "code"]);

  // Split right with "code" -> p1 keeps ["a", "b"], new pane holds ["code"]
  tree = dropDockTab(tree, "code", "p1", "right");
  const panesAfterRight = listDockPanes(tree);
  assert.equal(panesAfterRight.length, 2);
  assert.equal(tree.type, "split");
  assert.equal(tree.orientation, "horizontal");
  assert.deepEqual(panesAfterRight[0].tabs, ["a", "b"]);
  assert.deepEqual(panesAfterRight[1].tabs, ["code"]);

  // Split bottom on second pane using "b" from first pane -> 3 panes
  const secondPaneId = panesAfterRight[1].id;
  tree = dropDockTab(tree, "b", secondPaneId, "bottom");
  assert.equal(listDockPanes(tree).length, 3);
  assert.equal(findTabPane(tree, "b").activeTab, "b");

  // Drop last remaining tab "a" into center of "code" pane -> p1 becomes empty and is pruned back to 2 panes
  tree = dropDockTab(tree, "a", secondPaneId, "center", 0);
  assert.equal(listDockPanes(tree).length, 2);
  assert.deepEqual(findDockPane(tree, secondPaneId).tabs, ["a", "code"]);

  // Drop-zone geometry check (outer 26% edge vs center)
  const zoneBox = { x: 100, y: 50, width: 400, height: 200 };
  assert.equal(computeDockDropZone(zoneBox, 110, 150).zone, "left");
  assert.equal(computeDockDropZone(zoneBox, 490, 150).zone, "right");
  assert.equal(computeDockDropZone(zoneBox, 300, 60).zone, "top");
  assert.equal(computeDockDropZone(zoneBox, 300, 240).zone, "bottom");
  assert.equal(computeDockDropZone(zoneBox, 300, 150).zone, "center");

  // Narrow mobile width skips left/right edge zones and still permits top/bottom/center
  const narrowMobileBox = { x: 0, y: 44, width: 412, height: 600 };
  assert.equal(
    computeDockDropZone(narrowMobileBox, 10, 344, { minSplitWidth: 420, minSplitHeight: 260 }).zone,
    "center",
  );
  assert.equal(
    computeDockDropZone(narrowMobileBox, 206, 590, { minSplitWidth: 420, minSplitHeight: 260 }).zone,
    "bottom",
  );

  // Landscape top/bottom split: wide short pane keeps a generous center merge zone under left-aligned tabs
  const landscapeBottomPane = { x: 0, y: 380, width: 933, height: 268 };
  assert.equal(
    computeDockDropZone(landscapeBottomPane, 120, 460, { minSplitWidth: 420, minSplitHeight: 320 }).zone,
    "center",
  );
  assert.equal(
    computeDockDropZone(landscapeBottomPane, 32, 460, { minSplitWidth: 420, minSplitHeight: 320 }).zone,
    "left",
  );

  // Moving last tab from top pane into bottom pane collapses vertical split back to single view
  const stacked = {
    type: "split",
    id: "split-v",
    orientation: "vertical",
    ratio: 0.5,
    first: createPane("pane-top", ["code"], "code"),
    second: createPane("pane-bottom", ["win:1"], "win:1"),
  };
  const mergedViaDrop = dropDockTab(stacked, "code", "pane-bottom", "center");
  assert.equal(mergedViaDrop.type, "pane");
  assert.deepEqual(mergedViaDrop.tabs, ["win:1", "code"]);
  assert.equal(mergedViaDrop.activeTab, "code");

  const mergedViaHelper = mergeAllDockPanes(stacked, "pane-bottom");
  assert.equal(mergedViaHelper.type, "pane");
  assert.equal(mergedViaHelper.id, "pane-bottom");
  assert.deepEqual(mergedViaHelper.tabs, ["code", "win:1"]);
  assert.equal(mergedViaHelper.activeTab, "win:1");

  // Vertical mode allows both horizontal (side-by-side) and vertical splits; only ultra-narrow rects auto-stack
  const sideBySide = {
    type: "split",
    id: "split-h",
    orientation: "horizontal",
    ratio: 0.5,
    first: createPane("pane-left", ["code"], "code"),
    second: createPane("pane-right", ["win:1"], "win:1"),
  };
  const portraitLayout = layoutDockTree(sideBySide, { x: 0, y: 42, width: 704, height: 837 });
  assert.equal(portraitLayout.dividers[0].orientation, "horizontal");
  assert.ok(portraitLayout.panes[1].rect.x > portraitLayout.panes[0].rect.x);

  const flipped = toggleDockSplitOrientation(sideBySide);
  const flippedLayout = layoutDockTree(flipped, { x: 0, y: 42, width: 704, height: 837 });
  assert.equal(flippedLayout.dividers[0].orientation, "vertical");
  assert.ok(flippedLayout.panes[1].rect.y > flippedLayout.panes[0].rect.y);

  const ultraNarrowLayout = layoutDockTree(sideBySide, { x: 0, y: 42, width: 240, height: 600 });
  assert.equal(ultraNarrowLayout.dividers[0].orientation, "vertical");

  const landscapeLayout = layoutDockTree(sideBySide, { x: 0, y: 38, width: 933, height: 611 });
  assert.equal(landscapeLayout.dividers[0].orientation, "horizontal");
  assert.ok(landscapeLayout.panes[1].rect.x > landscapeLayout.panes[0].rect.x);

  // Layout produces rects and dividers cleanly
  const layoutRes = layoutDockTree(tree, { x: 0, y: 0, width: 1001, height: 600 });
  assert.equal(layoutRes.panes.length, 2);
  assert.equal(layoutRes.dividers.length, 1);

  // Removing tabs prunes until root pane remains
  tree = removeDockTab(tree, "b");
  assert.equal(listDockPanes(tree).length, 1);
  tree = addDockTab(tree, "x", undefined, undefined, true);
  tree = setDockActiveTab(tree, listDockPanes(tree)[0].id, "a");
  assert.equal(findTabPane(tree, "a").activeTab, "a");

  // 2. DragProvider threshold gating: <6px fires onPress; >=6px drags and drops cleanly onto DropZone
  let clicked = 0;
  let dropped = null;

  function DragScene() {
    const { dragging, handlers } = useDraggable({
      kind: "dock-tab",
      id: "drag-1",
      label: "Dragged Item",
      payload: { tabId: "tab-x", paneId: "left" },
      onPress: () => { clicked++; },
    });
    useDropZone({
      id: "drop-target",
      rect: { x: 200, y: 0, width: 200, height: 100 },
      accepts: (d) => d.kind === "dock-tab",
      onDrop: (d, m) => { dropped = { id: d.id, relX: m.relX, relY: m.relY }; },
    });
    return h("box", { width: 400, height: 100 },
      h("box", { width: 100, height: 30, opacity: dragging ? 0.5 : 1, ...handlers }),
      h(DragOverlay, { bounds: { x: 0, y: 0, width: 400, height: 100 } }));
  }

  render(h(ThemeProvider, { theme: obsidianTheme }, h(DragProvider, null, h(DragScene))));
  const srcNode = findNodes(container.children[0], (n) => n.handlers.has("pointerdown")).at(0);

  // Short click (<6px) -> fires onPress, does not drop
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointerdown", button: 272, "screen-x": 20, "screen-y": 15, "local-x": 20, "local-y": 15 }));
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointermove", "screen-x": 22, "screen-y": 15, "local-x": 22, "local-y": 15 }));
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointerup", button: 272, "screen-x": 22, "screen-y": 15, "local-x": 22, "local-y": 15 }));
  assert.equal(clicked, 1);
  assert.equal(dropped, null);

  // Real drag (>=6px into drop-target bounds) -> triggers onDrop, does NOT fire onPress
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointerdown", button: 272, "screen-x": 20, "screen-y": 15, "local-x": 20, "local-y": 15 }));
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointermove", "screen-x": 250, "screen-y": 40, "local-x": 250, "local-y": 40 }));
  act(() => container.dispatch({ type: "event", node: srcNode.id, name: "pointerup", button: 272, "screen-x": 250, "screen-y": 40, "local-x": 250, "local-y": 40 }));
  assert.equal(clicked, 1);
  assert.deepEqual(dropped, { id: "drag-1", relX: 50, relY: 40 });

  // 3. TabBar & DockLayout render cleanly
  render(h(ThemeProvider, { theme: obsidianTheme },
    h(DragProvider, null,
      h(TabBar, {
        paneId: "main",
        bounds: { x: 0, y: 0, width: 400, height: 30 },
        tabs: [{ id: "t1", label: "Code", closable: false }, { id: "t2", label: "Shell", closable: true }],
        activeId: "t1",
        onSelect: () => {},
      }),
      h(DockLayout, {
        root: createPane("main", ["t1", "t2"], "t1"),
        bounds: { x: 0, y: 30, width: 400, height: 300 },
        getTabItem: (id) => ({ id, label: id }),
        renderPaneContent: () => null,
        onChange: () => {},
      }))));

  unmount();
  resetFocusForTest();
});

test("VirtualList and SelectableText windowing and rendering", () => {
  resetFocusForTest();
  const { container, render, unmount } = mount();

  // 1. VirtualList fixed-height O(1) windowing on 100,000 items
  const fixedWin = computeVirtualWindow({
    count: 100_000,
    itemHeight: 32,
    gap: 2,
    paddingY: 8,
    scrollOffset: 34_000,
    viewportHeight: 340,
    overscan: 3,
  });
  assert.equal(fixedWin.startIndex, 996);
  assert.equal(fixedWin.endIndex, 1013);
  assert.equal(fixedWin.offsets.length, 18);
  assert.equal(fixedWin.totalHeight, 16 + 100_000 * 32 + 99_999 * 2);

  // Variable-height binary search windowing
  const varWin = computeVirtualWindow({
    count: 100,
    itemHeight: (i) => (i % 2 === 0 ? 20 : 40),
    scrollOffset: 300,
    viewportHeight: 120,
    overscan: 1,
  });
  assert.ok(varWin.startIndex >= 8 && varWin.startIndex <= 10);
  assert.ok(varWin.endIndex >= 14 && varWin.endIndex <= 16);
  assert.equal(varWin.totalHeight, 50 * 20 + 50 * 40);

  // 2. Render VirtualList and SelectableText cleanly
  const bigItems = Array.from({ length: 5000 }, (_, i) => ({ id: `row-${i}`, title: `Row ${i}` }));
  render(
    h(ThemeProvider, { theme: obsidianTheme },
      h(VirtualList, {
        width: 300,
        height: 200,
        items: bigItems,
        itemHeight: 28,
        getKey: (it) => it.id,
        renderItem: (it) => h("text", { size: 12 }, it.title),
      }),
      h(SelectableText, { size: 13 }, "Selectable native GPU text")),
  );
  // Confirm VirtualList mounted only ~20 windowed rows out of 5,000 items
  const textNodes = findNodes(container.children[0], (n) => n.type === "text" && String(n.wire.text ?? "").startsWith("Row "));
  assert.ok(textNodes.length > 0 && textNodes.length < 40, `Expected <40 windowed rows, got ${textNodes.length}`);

  unmount();
  resetFocusForTest();
});
