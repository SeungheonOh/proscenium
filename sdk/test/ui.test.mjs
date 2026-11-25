// Tests for proscenium/ui native engine upgrades:
// decay motion, squircle/vibrancy/dual-shadow shaders, unified focus engine,
// Pressable, TextField (editing, Undo/Redo, Pango queryText), ScrollView physics,
// controls keyboard activation, Menu and Dialog.

import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { Container, createRoot, reconciler } from "../dist/host.js";
import { decay, spring } from "../dist/motion.js";
import { backdropBlur, boxPaint, boxShadow } from "../dist/shader.js";
import {
  blurAll,
  Button,
  Checkbox,
  darkTheme,
  Dialog,
  focusNext,
  focusPrevious,
  FocusScope,
  lightTheme,
  Menu,
  paperTheme,
  Pressable,
  ProgressBar,
  ScrollView,
  SegmentedControl,
  slateTheme,
  Slider,
  Surface,
  Switch,
  TextField,
  ThemeProvider,
  useFocusable,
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

test("decay() encodes wire decay motion and shaders use squircle/vibrancy/dual-shadow", () => {
  assert.deepEqual(decay(0.4, { rest: 0.25 }), { type: "decay", duration: 0.4, delay: undefined, rest: 0.25 });
  assert.equal(decay(0).duration, 0.01);
  assert.ok(boxPaint.op.source.includes("exp_p"), "boxPaint uses continuous squircle corners");
  assert.ok(backdropBlur.op.source.includes("mix(vec3(luma), col, 1.45)"), "backdropBlur boosts vibrancy");
  assert.ok(backdropBlur.op.source.includes("gl_FragCoord.xy"), "backdropBlur dithers to prevent banding");
  assert.ok(boxShadow.op.source.includes("shadow_eval") && boxShadow.op.source.includes("contact_sigma"),
    "boxShadow combines ambient contact and key shadow passes");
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

test("ScrollView handles wheel scroll, touchpad decay/rubber-band, and keyboard scrolling", async () => {
  resetFocusForTest();
  const { container, render, act, settle, unmount } = mount();
  let scrolledTo = null;

  render(h(ScrollView, {
    width: 200,
    height: 150,
    focusable: true,
    onScroll: (y) => { scrolledTo = y; },
  }, h("box", { width: 200, height: 600 })));

  const viewport = container.children[0];
  const content = viewport.children[0];
  assert.ok(viewport.handlers.has("wheel"));

  // Wheel notch scrolls down 56px
  act(() => container.dispatch({
    type: "event",
    node: viewport.id,
    name: "wheel",
    orientation: "vertical",
    delta: 15,
    discrete: 1,
    source: "wheel",
  }));
  await settle();
  assert.equal(scrolledTo, 56);
  assert.equal(content.wire.y, -56);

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
  act(() => dispatchFocusKey(keyEvent("Home")));
  await settle();
  assert.equal(scrolledTo, 0);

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
