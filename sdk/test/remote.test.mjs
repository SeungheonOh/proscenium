import assert from "node:assert/strict";
import test from "node:test";
import {
  EVDEV_KEYS,
  GESTURE_PHASE,
  IME_SENTINEL,
  INITIAL_ADAPTIVE_BITRATE_STATE,
  INPUT_OP,
  ImeTextBridge,
  MOUSE_BUTTONS,
  ModifierDeck,
  PointerInputController,
  ProsceniumRemote,
  TOUCH_PHASE,
  computeAdaptedBitrate,
  computeKeyboardPanOffset,
  computeLogicalKeyboardHeight,
  computeMenuPlacement,
  computeSoftKeyboardLayout,
  computeViewportRequest,
  deriveConnectionUiView,
  detectPosture,
  diffTextDelta,
  formatRetryDelay,
  needsDecoderReconfigure,
  resolveEffectivePosture,
  encodeButton,
  encodeMotion,
  encodeScroll,
  encodeTouch,
  loadRemotePrefs,
  parseVideoFrame,
  quantizeScale,
  resolveHudRect,
  resolveQualityCap,
  resolveRemoteUrls,
  saveRemotePrefs,
  shouldAutoOpenKeyboardOnTap,
  snapHudToEdge,
  stepAdaptiveBitrate,
} from "../dist/remote/index.js";

test("resolveRemoteUrls handles remote HTTPS/HTTP hosts, WS subpaths, and tokens safely", () => {
  const withToken = resolveRemoteUrls("https://desktop.example.ts.net:8443/proscenium", "secret_123");
  assert.equal(withToken.httpBase, "https://desktop.example.ts.net:8443/proscenium");
  assert.equal(withToken.infoUrl, "https://desktop.example.ts.net:8443/proscenium/api/info");
  assert.equal(withToken.wsUrl, "wss://desktop.example.ts.net:8443/proscenium/ws");
  assert.deepEqual(withToken.wsProtocols, ["proscenium.v2", "auth.secret_123"]);
  assert.equal(withToken.queryAuthUsed, false);

  const oddToken = resolveRemoteUrls("192.168.1.42:8443/ws", "tok with space", "https://viewer.site/");
  assert.equal(oddToken.wsUrl, "wss://192.168.1.42:8443/ws?token=tok+with+space");
  assert.deepEqual(oddToken.wsProtocols, ["proscenium.v2"]);
  assert.equal(oddToken.queryAuthUsed, true);
});

test("wire packet encoders and parseVideoFrame match compositor framing", () => {
  const m = new DataView(encodeMotion(0.25, 0.75));
  assert.equal(m.getUint8(0), INPUT_OP.MOTION);
  assert.equal(m.getFloat32(4, true), 0.25);
  assert.equal(m.getFloat32(8, true), 0.75);

  const b = new DataView(encodeButton(true, MOUSE_BUTTONS[2]));
  assert.equal(b.getUint8(0), INPUT_OP.BUTTON);
  assert.equal(b.getUint8(1), 1);
  assert.equal(b.getUint32(4, true), MOUSE_BUTTONS[2]);

  const s = new DataView(encodeScroll(false, -12.5, 44, 16));
  assert.equal(s.getUint8(0), INPUT_OP.SCROLL);
  assert.equal(s.getUint8(1), 0);
  assert.equal(s.getUint16(2, true), 16);
  assert.equal(s.getFloat32(4, true), -12.5);
  assert.equal(s.getFloat32(8, true), 44);

  const t = new DataView(encodeTouch(TOUCH_PHASE.MOTION, 3, 0.25, 0.75, 14));
  assert.equal(t.getUint8(0), INPUT_OP.TOUCH);
  assert.equal(t.getUint8(1), TOUCH_PHASE.MOTION);
  assert.equal(t.getUint8(2), 3);
  assert.equal(t.getUint8(3), 14);
  assert.equal(t.getFloat32(4, true), 0.25);
  assert.equal(t.getFloat32(8, true), 0.75);

  // Build synthetic server binary frame: [1][key=1][server=125 (12.5ms)][float64 ms=42.5][nal...]
  const pkt = new ArrayBuffer(16);
  const v = new DataView(pkt);
  v.setUint8(0, 1);
  v.setUint8(1, 1);
  v.setUint16(2, 125, true);
  v.setFloat64(4, 42.5, true);
  new Uint8Array(pkt, 12).set([0, 0, 0, 1]);
  const parsed = parseVideoFrame(pkt);
  assert.ok(parsed);
  assert.equal(parsed.key, true);
  assert.equal(parsed.serverMs, 12.5);
  assert.equal(parsed.timestampUs, 42500);
  assert.deepEqual([...parsed.payload], [0, 0, 0, 1]);
});

test("detectPosture distinguishes desktop, Galaxy Fold 8 cover, unfolded inner, and tabletop flex", () => {
  const desktop = detectPosture({ width: 1440, height: 900, dpr: 2, coarsePointer: false });
  assert.equal(desktop.posture, "desktop");
  assert.equal(desktop.compact, false);

  const foldCover = detectPosture({ width: 412, height: 915, dpr: 2.6, coarsePointer: true });
  assert.equal(foldCover.posture, "mobile-cover");
  assert.equal(foldCover.compact, true);

  const foldUnfolded = detectPosture({ width: 884, height: 744, dpr: 2.5, coarsePointer: true });
  assert.equal(foldUnfolded.posture, "mobile-unfolded");
  assert.equal(foldUnfolded.compact, false);

  const foldTabletop = detectPosture({
    width: 744,
    height: 884,
    dpr: 2.5,
    coarsePointer: true,
    segments: [
      { left: 0, top: 0, width: 744, height: 430 },
      { left: 0, top: 454, width: 744, height: 430 },
    ],
  });
  assert.equal(foldTabletop.posture, "fold-tabletop");
  assert.equal(foldTabletop.foldSplitY, 430);

  assert.equal(resolveEffectivePosture(foldCover, "auto").posture, "mobile-cover");
  assert.equal(resolveEffectivePosture(foldCover, "desktop").posture, "desktop");
  assert.equal(resolveEffectivePosture(desktop, "mobile").posture, "mobile-unfolded");
});

test("computeViewportRequest scales DPR cleanly within H.264 encoder limits", () => {
  assert.equal(quantizeScale(2.625, 2.5), 2.5);
  assert.equal(quantizeScale(1.85, 2.0), 1.75);

  // Galaxy Fold 8 cover screen at 412x915 @ 2.6x under crisp preset (max 1600 height):
  // 915 * 1.75 = 1601 (>1600) -> drops scale cleanly to 1.5x (618x1373 physical) so pixels match 1:1.
  const coverReq = computeViewportRequest({
    width: 412,
    height: 915,
    dpr: 2.6,
    quality: "crisp",
    fit: "match",
    posture: "mobile-cover",
  });
  assert.equal(coverReq.width, 412);
  assert.equal(coverReq.height, 915);
  assert.equal(coverReq.scale, 1.5);
  assert.ok(coverReq.height * coverReq.scale <= coverReq.maxHeight);

  // Galaxy Fold 8 unfolded inner screen at 884x744 @ 2.5x:
  // Fits 2.0x (1768x1488 <= 2560x1600).
  const innerReq = computeViewportRequest({
    width: 884,
    height: 744,
    dpr: 2.5,
    quality: "crisp",
    fit: "match",
    posture: "mobile-unfolded",
  });
  assert.equal(innerReq.scale, 2);

  // Contain mode sends only quality cap, no compositor resize.
  const containReq = computeViewportRequest({
    width: 412,
    height: 915,
    dpr: 2.6,
    quality: "auto",
    fit: "contain",
    posture: "mobile-cover",
    net: { effectiveType: "3g", saveData: false },
  });
  assert.equal(containReq.width, undefined);
  assert.equal(containReq.fps, 30);
  assert.equal(resolveQualityCap("cellular", "mobile-cover").bitrate, 2000);
  assert.equal(resolveQualityCap("auto", "mobile-cover", { downlinkMbps: 10 }).bitrate, 3500);
  assert.equal(resolveQualityCap("auto", "mobile-unfolded", { downlinkMbps: 10 }).bitrate, 4500);
  assert.equal(resolveQualityCap("auto", "desktop").bitrate, 16000);
});

test("PointerInputController trackpad, direct tap/long-press, 2-finger scroll/right-click, and ModifierDeck", async () => {
  const sent = [];
  const deck = new ModifierDeck((pressed, code) => {
    sent.push(`key:${pressed ? 1 : 0}:${code}`);
  });
  assert.equal(deck.cycle("ctrl"), "oneshot");
  assert.equal(deck.cycle("ctrl"), "locked");
  assert.equal(deck.cycle("ctrl"), "off");
  assert.equal(deck.cycle("alt"), "oneshot");
  deck.consumeOneshot();
  assert.deepEqual(sent, [
    `key:1:${EVDEV_KEYS.ControlLeft}`,
    `key:0:${EVDEV_KEYS.ControlLeft}`,
    `key:1:${EVDEV_KEYS.AltLeft}`,
    `key:0:${EVDEV_KEYS.AltLeft}`,
  ]);

  const events = [];
  const ctrl = new PointerInputController({
    mode: "trackpad",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: (x, y) => events.push(["motion", Number(x.toFixed(3)), Number(y.toFixed(3))]),
      sendButton: (pressed, code) => events.push(["button", pressed, code]),
      sendScroll: (discrete, dx, dy) => events.push(["scroll", discrete, Math.round(dx), Math.round(dy)]),
      sendKey: (pressed, code) => events.push(["key", pressed, code]),
      sendSwipe: (phase, fingers, dx, dy) => events.push(["swipe", phase, fingers, dx, dy]),
      sendPinch: (phase, fingers, scale) => events.push(["pinch", phase, fingers, scale]),
      sendRelease: () => events.push(["release"]),
    },
  });

  // Trackpad 1-finger relative drag + tap
  ctrl.handlePointerDown({ pointerId: 1, pointerType: "touch", button: 0, clientX: 100, clientY: 200, now: 10 });
  ctrl.handlePointerMove({ pointerId: 1, pointerType: "touch", clientX: 140, clientY: 220, now: 30 });
  ctrl.handlePointerUp({ pointerId: 1, pointerType: "touch", button: 0, clientX: 140, clientY: 220, now: 40 });
  assert.equal(events[0][0], "motion");
  assert.ok(events[0][1] > 0.5 && events[0][2] > 0.5);

  events.length = 0;
  ctrl.handlePointerDown({ pointerId: 2, pointerType: "touch", button: 0, clientX: 100, clientY: 200, now: 500 });
  ctrl.handlePointerUp({ pointerId: 2, pointerType: "touch", button: 0, clientX: 102, clientY: 201, now: 560 });
  assert.equal(events[0][0], "motion");
  assert.deepEqual(events.slice(1), [
    ["button", true, MOUSE_BUTTONS[0]],
    ["button", false, MOUSE_BUTTONS[0]],
  ]);

  // Two-finger quick tap -> right click
  events.length = 0;
  ctrl.handlePointerDown({ pointerId: 3, pointerType: "touch", button: 0, clientX: 100, clientY: 200, now: 1000 });
  ctrl.handlePointerDown({ pointerId: 4, pointerType: "touch", button: 0, clientX: 160, clientY: 200, now: 1010 });
  ctrl.handlePointerUp({ pointerId: 3, pointerType: "touch", button: 0, clientX: 101, clientY: 201, now: 1080 });
  ctrl.handlePointerUp({ pointerId: 4, pointerType: "touch", button: 0, clientX: 161, clientY: 201, now: 1090 });
  assert.deepEqual(events, [
    ["button", true, MOUSE_BUTTONS[2]],
    ["button", false, MOUSE_BUTTONS[2]],
  ]);

  // Switch to direct mode and verify tap, 1-finger natural scroll, long-press drag, and wheel zoom
  events.length = 0;
  ctrl.setMode("direct");
  // Quick tap -> motion + press + release on pointerup
  ctrl.handlePointerDown({ pointerId: 5, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 1500 });
  ctrl.handlePointerUp({ pointerId: 5, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 1550 });
  assert.deepEqual(events, [
    ["motion", 0.5, 0.5],
    ["motion", 0.5, 0.5],
    ["button", true, MOUSE_BUTTONS[0]],
    ["button", false, MOUSE_BUTTONS[0]],
  ]);

  // 1-finger swipe -> natural touch scroll (cancels tap)
  events.length = 0;
  ctrl.handlePointerDown({ pointerId: 6, pointerType: "touch", button: 0, clientX: 200, clientY: 500, now: 2000 });
  ctrl.handlePointerMove({ pointerId: 6, pointerType: "touch", clientX: 200, clientY: 460, now: 2030 });
  ctrl.handlePointerUp({ pointerId: 6, pointerType: "touch", button: 0, clientX: 200, clientY: 460, now: 2050, cancelled: true });
  assert.equal(events[0][0], "motion");
  assert.equal(events[1][0], "scroll");
  assert.equal(events[1][1], false);
  assert.ok(events[1][3] > 0);

  // 1-finger long-press (220ms+) -> hold-and-drag selection + touch feedback
  const feedbacks = [];
  const fbCtrl = new PointerInputController({
    mode: "direct",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: (x, y) => events.push(["motion", Number(x.toFixed(3)), Number(y.toFixed(3))]),
      sendButton: (pressed, code) => events.push(["button", pressed, code]),
      sendScroll: (discrete, dx, dy) => events.push(["scroll", discrete, Math.round(dx), Math.round(dy)]),
      sendKey: (pressed, code) => events.push(["key", pressed, code]),
      sendSwipe: (phase, fingers, dx, dy) => events.push(["swipe", phase, fingers, dx, dy]),
      sendPinch: (phase, fingers, scale) => events.push(["pinch", phase, fingers, scale]),
      sendRelease: () => events.push(["release"]),
      onTouchFeedback: (kind, x, y) => feedbacks.push([kind, Number(x.toFixed(2)), Number(y.toFixed(2))]),
    },
  });

  events.length = 0;
  fbCtrl.handlePointerDown({ pointerId: 7, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 3000 });
  await new Promise((r) => setTimeout(r, 250));
  fbCtrl.handlePointerMove({ pointerId: 7, pointerType: "touch", clientX: 240, clientY: 400, now: 3260 });
  fbCtrl.handlePointerUp({ pointerId: 7, pointerType: "touch", button: 0, clientX: 240, clientY: 400, now: 3280 });
  assert.deepEqual(events, [
    ["motion", 0.5, 0.5],
    ["motion", 0.5, 0.5],
    ["button", true, MOUSE_BUTTONS[0]],
    ["motion", 0.6, 0.5],
    ["button", false, MOUSE_BUTTONS[0]],
  ]);
  assert.deepEqual(feedbacks, [
    ["drag-start", 0.5, 0.5],
    ["drag-move", 0.6, 0.5],
    ["drag-end", 0.6, 0.5],
  ]);

  // Double-tap-and-hold engages direct drag immediately without waiting 220ms
  events.length = 0;
  feedbacks.length = 0;
  fbCtrl.handlePointerDown({ pointerId: 8, pointerType: "touch", button: 0, clientX: 100, clientY: 200, now: 4000 });
  fbCtrl.handlePointerUp({ pointerId: 8, pointerType: "touch", button: 0, clientX: 100, clientY: 200, now: 4040 });
  fbCtrl.handlePointerDown({ pointerId: 9, pointerType: "touch", button: 0, clientX: 104, clientY: 204, now: 4160 });
  fbCtrl.handlePointerMove({ pointerId: 9, pointerType: "touch", clientX: 180, clientY: 204, now: 4190 });
  fbCtrl.handlePointerUp({ pointerId: 9, pointerType: "touch", button: 0, clientX: 180, clientY: 204, now: 4210 });
  assert.ok(events.some((ev) => ev[0] === "button" && ev[1] === true && ev[2] === MOUSE_BUTTONS[0]));
  assert.equal(feedbacks[0][0], "tap");
  assert.equal(feedbacks[1][0], "drag-start");

  // Touch scroll locks dominant vertical axis, emits axis_stop on lift without JS fake inertia
  events.length = 0;
  fbCtrl.handlePointerDown({ pointerId: 10, pointerType: "touch", button: 0, clientX: 200, clientY: 600, now: 5000 });
  fbCtrl.handlePointerMove({ pointerId: 10, pointerType: "touch", clientX: 202, clientY: 590, now: 5012 });
  fbCtrl.handlePointerMove({ pointerId: 10, pointerType: "touch", clientX: 205, clientY: 540, now: 5024 });
  fbCtrl.handlePointerMove({ pointerId: 10, pointerType: "touch", clientX: 203, clientY: 460, now: 5036 });
  fbCtrl.handlePointerUp({ pointerId: 10, pointerType: "touch", button: 0, clientX: 203, clientY: 460, now: 5040 });
  const scrollEvents = events.filter((e) => e[0] === "scroll");
  assert.deepEqual(scrollEvents, [
    ["scroll", false, 0, 10],
    ["scroll", false, 0, 50],
    ["scroll", false, 0, 80],
    ["scroll", false, 0, 0],
  ]);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(events.filter((e) => e[0] === "scroll").length, scrollEvents.length);

  // Horizontal touch swipe locks horizontal axis (TabBar) + scales via getLogicalSize (clamped to 2.4x)
  const scaledEvents = [];
  const scaledCtrl = new PointerInputController({
    mode: "direct",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 1200, height: 2400 }),
    getLogicalSize: () => ({ width: 800, height: 2400 }),
    transport: {
      sendMotion: () => {},
      sendButton: () => {},
      sendScroll: (discrete, dx, dy) => scaledEvents.push(["scroll", discrete, Math.round(dx), Math.round(dy)]),
      sendKey: () => {},
      sendSwipe: () => {},
      sendPinch: () => {},
      sendRelease: () => {},
    },
  });
  scaledCtrl.handlePointerDown({ pointerId: 12, pointerType: "touch", button: 0, clientX: 300, clientY: 120, now: 6000 });
  scaledCtrl.handlePointerMove({ pointerId: 12, pointerType: "touch", clientX: 280, clientY: 123, now: 6012 });
  scaledCtrl.handlePointerMove({ pointerId: 12, pointerType: "touch", clientX: 250, clientY: 126, now: 6024 });
  scaledCtrl.handlePointerUp({ pointerId: 12, pointerType: "touch", button: 0, clientX: 250, clientY: 126, now: 6030 });
  assert.deepEqual(scaledEvents, [
    ["scroll", false, 40, 0],
    ["scroll", false, 60, 0],
    ["scroll", false, 0, 0],
  ]);

  // Vertical swipe with 3x ratio clamps logical gain to 2.4x
  scaledEvents.length = 0;
  scaledCtrl.handlePointerDown({ pointerId: 13, pointerType: "touch", button: 0, clientX: 200, clientY: 300, now: 6100 });
  scaledCtrl.handlePointerMove({ pointerId: 13, pointerType: "touch", clientX: 201, clientY: 290, now: 6112 });
  scaledCtrl.handlePointerUp({ pointerId: 13, pointerType: "touch", button: 0, clientX: 201, clientY: 290, now: 6120 });
  assert.deepEqual(scaledEvents, [
    ["scroll", false, 0, 24],
    ["scroll", false, 0, 0],
  ]);
  scaledCtrl.releaseAll();
  fbCtrl.releaseAll();

  events.length = 0;
  ctrl.handleWheel({ deltaX: 0, deltaY: -50, deltaMode: 0, ctrlKey: true });
  assert.equal(events[0][0], "pinch");
  assert.equal(events[0][1], GESTURE_PHASE.BEGIN);
  assert.equal(events[1][0], "pinch");
  assert.ok(events[1][3] > 1);
  ctrl.releaseAll();
});

test("PointerInputController direct mode emits native wl_touch slots, dtMs, and multi-finger promotion", () => {
  const events = [];
  const nativeCtrl = new PointerInputController({
    mode: "direct",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: (x, y) => events.push(["motion", x, y]),
      sendButton: (pressed, code) => events.push(["button", pressed, code]),
      sendScroll: (discrete, dx, dy, dt) => events.push(["scroll", discrete, dx, dy, dt]),
      sendTouch: (phase, id, x, y, dt) =>
        events.push(["touch", phase, id, Number(x.toFixed(2)), Number(y.toFixed(2)), dt]),
      sendKey: () => {},
      sendSwipe: (phase, fingers, dx, dy) => events.push(["swipe", phase, fingers, dx, dy]),
      sendPinch: () => {},
      sendRelease: () => events.push(["release"]),
    },
  });

  // Large Android Chrome pointerIds remap cleanly into 0..15 slots with accurate dtMs
  nativeCtrl.handlePointerDown({ pointerId: 1042, pointerType: "touch", button: 0, clientX: 200, clientY: 600, now: 1000 });
  nativeCtrl.handlePointerMove({ pointerId: 1042, pointerType: "touch", clientX: 200, clientY: 520, now: 1016 });
  nativeCtrl.handlePointerUp({ pointerId: 1042, pointerType: "touch", button: 0, clientX: 200, clientY: 520, now: 1030 });
  assert.deepEqual(events, [
    ["touch", TOUCH_PHASE.DOWN, 0, 0.5, 0.75, 0],
    ["touch", TOUCH_PHASE.MOTION, 0, 0.5, 0.65, 16],
    ["touch", TOUCH_PHASE.UP, 0, 0.5, 0.65, 14],
  ]);

  // 2-finger pinch/scroll passes both slots natively when !localZoomActive; 3rd finger cancels touches and starts swipe
  events.length = 0;
  nativeCtrl.handlePointerDown({ pointerId: 2001, pointerType: "touch", button: 0, clientX: 100, clientY: 400, now: 2000 });
  nativeCtrl.handlePointerDown({ pointerId: 2002, pointerType: "touch", button: 0, clientX: 300, clientY: 400, now: 2010 });
  nativeCtrl.handlePointerDown({ pointerId: 2003, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 2020 });
  assert.deepEqual(events.slice(0, 4), [
    ["touch", TOUCH_PHASE.DOWN, 0, 0.25, 0.5, 0],
    ["touch", TOUCH_PHASE.DOWN, 1, 0.75, 0.5, 10],
    ["touch", TOUCH_PHASE.CANCEL, 0, 0.25, 0.5, 10],
    ["touch", TOUCH_PHASE.CANCEL, 1, 0.75, 0.5, 1],
  ]);
  assert.equal(events[4][0], "swipe");
  assert.equal(events[4][1], GESTURE_PHASE.BEGIN);
  assert.equal(events[4][2], 3);
  nativeCtrl.releaseAll();

  // When localZoomActive is true, a 2nd finger cancels touch 0 and runs local pinch zoom instead
  events.length = 0;
  nativeCtrl.setLocalZoomActive(true);
  nativeCtrl.handlePointerDown({ pointerId: 3001, pointerType: "touch", button: 0, clientX: 120, clientY: 400, now: 3000 });
  nativeCtrl.handlePointerDown({ pointerId: 3002, pointerType: "touch", button: 0, clientX: 280, clientY: 400, now: 3012 });
  assert.equal(events[0][0], "touch");
  assert.equal(events[0][1], TOUCH_PHASE.DOWN);
  assert.equal(events[1][0], "touch");
  assert.equal(events[1][1], TOUCH_PHASE.CANCEL);
  nativeCtrl.releaseAll();
});

test("HUD edge snapping, menu adaptive placement, and preference storage stay within bounds", () => {
  // Snap to each of the 4 edges accurately
  const bottomRight = snapHudToEdge(1100, 680, 140, 38, 1280, 720, 10);
  assert.equal(bottomRight.edge, "bottom");
  assert.equal(bottomRight.left, 1100);
  assert.equal(bottomRight.top, 672);

  const topLeft = snapHudToEdge(18, 12, 140, 38, 1280, 720, 10);
  assert.equal(topLeft.edge, "top");
  assert.equal(topLeft.top, 10);

  const leftEdge = snapHudToEdge(12, 300, 140, 38, 1280, 720, 10);
  assert.equal(leftEdge.edge, "left");
  assert.equal(leftEdge.left, 10);

  const rightEdge = snapHudToEdge(1126, 300, 140, 38, 1280, 720, 10);
  assert.equal(rightEdge.edge, "right");
  assert.equal(rightEdge.left, 1130);

  // Round-trip anchor across resized viewport
  const resized = resolveHudRect(
    { edge: rightEdge.edge, ratio: rightEdge.ratio, hidden: false },
    140,
    38,
    800,
    500,
    10,
  );
  assert.equal(resized.left, 650);
  assert.ok(resized.top >= 10 && resized.top <= 452);

  // Menu opens above when pill is docked near bottom, below when docked near top
  const above = computeMenuPlacement({ left: 1130, top: 672, width: 140, height: 38 }, 300, 320, 1280, 720);
  assert.equal(above.placement, "above");
  assert.ok(above.top + 320 <= 672);
  assert.ok(above.left >= 10 && above.left + 300 <= 1270);

  const below = computeMenuPlacement({ left: 10, top: 10, width: 140, height: 38 }, 300, 320, 1280, 720);
  assert.equal(below.placement, "below");
  assert.ok(below.top >= 48);

  // Narrow phone viewport clamping keeps menu strictly inside margins
  const mobileMenu = computeMenuPlacement({ left: 220, top: 619, width: 145, height: 38 }, 300, 320, 375, 667);
  assert.ok(mobileMenu.left >= 10 && mobileMenu.left + 300 <= 365);
  assert.ok(mobileMenu.top >= 10 && mobileMenu.top + 320 <= 657);

  // Prefs persistence round-trip
  const backing = new Map();
  const mockStorage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => backing.set(k, v),
  };
  saveRemotePrefs(
    {
      quality: "crisp",
      fit: "contain",
      touchMode: "trackpad",
      swipeWheel: true,
      kbdMode: "ime",
      hud: { edge: "left", ratio: 0.4, hidden: true },
    },
    mockStorage,
  );
  const loaded = loadRemotePrefs(mockStorage);
  assert.equal(loaded.quality, "crisp");
  assert.equal(loaded.fit, "contain");
  assert.equal(loaded.touchMode, "trackpad");
  assert.equal(loaded.swipeWheel, true);
  assert.equal(loaded.kbdMode, "ime");
  assert.deepEqual(loaded.hud, { edge: "left", ratio: 0.4, hidden: true });

  // Soft-keyboard visualViewport regression: vvOffsetTop jumps on keypress must NOT dismiss keyboard
  const opened = computeSoftKeyboardLayout({
    innerHeight: 800,
    vvHeight: 480,
    vvOffsetTop: 0,
    wasSoftKeyboardOpen: false,
    keyboardRequested: true,
    isResize: true,
  });
  assert.equal(opened.softKeyboardOpen, true);
  assert.equal(opened.dismissedByUser, false);
  assert.equal(opened.stripBottom, 320);

  const scrolledScroll = computeSoftKeyboardLayout({
    innerHeight: 800,
    vvHeight: 480,
    vvOffsetTop: 320,
    wasSoftKeyboardOpen: true,
    keyboardRequested: true,
    isResize: false,
  });
  assert.equal(scrolledScroll.softKeyboardOpen, true);
  assert.equal(scrolledScroll.dismissedByUser, false);
  assert.equal(scrolledScroll.stripBottom, 0);

  const scrolledResize = computeSoftKeyboardLayout({
    innerHeight: 800,
    vvHeight: 480,
    vvOffsetTop: 320,
    wasSoftKeyboardOpen: true,
    keyboardRequested: true,
    isResize: true,
  });
  assert.equal(scrolledResize.softKeyboardOpen, true);
  assert.equal(scrolledResize.dismissedByUser, false);

  const scrollAlone = computeSoftKeyboardLayout({
    innerHeight: 800,
    vvHeight: 800,
    vvOffsetTop: 0,
    wasSoftKeyboardOpen: true,
    keyboardRequested: true,
    isResize: false,
  });
  assert.equal(scrollAlone.dismissedByUser, false);

  const userClosed = computeSoftKeyboardLayout({
    innerHeight: 800,
    vvHeight: 800,
    vvOffsetTop: 0,
    wasSoftKeyboardOpen: true,
    keyboardRequested: true,
    isResize: true,
  });
  assert.equal(userClosed.softKeyboardOpen, false);
  assert.equal(userClosed.dismissedByUser, true);
});

test("ImeTextBridge sentinel diffing, composition commits, latched chords, and Meta release-all", () => {
  const sent = [];
  const deck = new ModifierDeck((pressed, code) => {
    sent.push(["key", pressed, code]);
  });
  const bridge = new ImeTextBridge({
    sendText: (text) => sent.push(["text", text]),
    sendKey: (pressed, code) => sent.push(["key", pressed, code]),
    sendShortcut: (codes) => sent.push(["shortcut", codes]),
    hasNonShiftModifier: () => deck.hasNonShiftActive(),
    isShiftModifierActive: () => deck.isShiftActive(),
    isModifierActive: (mod) => deck.isActive(mod),
    consumeOneshot: () => deck.consumeOneshot(),
  });

  // Normal char input resets sentinel
  assert.equal(bridge.onInput(`${IME_SENTINEL}a`), IME_SENTINEL);
  assert.deepEqual(sent.splice(0), [["text", "a"]]);

  // Real-time incremental composition streams characters live and autocorrects cleanly with zero duplicates
  assert.deepEqual(diffTextDelta("teh", "the"), { backspaces: 2, insert: "he" });
  assert.deepEqual(diffTextDelta("hi😀", "hi🎉"), { backspaces: 1, insert: "🎉" });

  bridge.onCompositionStart();
  bridge.onCompositionUpdate(`${IME_SENTINEL}t`);
  assert.deepEqual(sent.splice(0), [["text", "t"]]);
  // Idempotent if browser fires both compositionupdate and input with the same value
  assert.equal(bridge.onInput(`${IME_SENTINEL}t`), null);
  assert.equal(sent.length, 0);
  bridge.onCompositionUpdate(`${IME_SENTINEL}teh`);
  assert.deepEqual(sent.splice(0), [["text", "eh"]]);
  // Gboard autocorrects "teh" -> "the" mid-composition
  bridge.onCompositionUpdate(`${IME_SENTINEL}the`);
  assert.deepEqual(sent.splice(0), [
    ["shortcut", ["Backspace"]],
    ["shortcut", ["Backspace"]],
    ["text", "he"],
  ]);
  // compositionend emits only trailing suffix (" ") once
  assert.equal(bridge.onCompositionEnd(`${IME_SENTINEL}the `), IME_SENTINEL);
  assert.deepEqual(sent.splice(0), [["text", " "]]);

  // Android Gboard Unidentified Backspace is NOT hijacked in keydown; sentinel diff emits Backspace once
  const kRes = bridge.onKeyDown({
    key: "Unidentified",
    code: "",
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
  });
  assert.equal(kRes.handled, false);
  assert.equal(bridge.onInput(IME_SENTINEL.slice(0, 1)), IME_SENTINEL);
  assert.deepEqual(sent.splice(0), [["shortcut", ["Backspace"]]]);

  // Hardware Backspace is intercepted in keydown
  const hwBack = bridge.onKeyDown({
    key: "Backspace",
    code: "Backspace",
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
  });
  assert.equal(hwBack.handled, true);
  assert.deepEqual(sent.splice(0), [["shortcut", ["Backspace"]]]);

  // beforeinput word delete + line break + forward delete + paste
  assert.equal(bridge.onBeforeInput("deleteWordBackward").handled, false);
  bridge.onInput(IME_SENTINEL.slice(0, 1));
  assert.deepEqual(sent.splice(0), [["shortcut", ["ControlLeft", "Backspace"]]]);

  assert.equal(bridge.onBeforeInput("insertLineBreak").handled, true);
  assert.equal(bridge.onBeforeInput("deleteContentForward").handled, true);
  assert.equal(bridge.onBeforeInput("insertFromPaste", "clip").handled, true);
  assert.deepEqual(sent.splice(0), [
    ["shortcut", ["Enter"]],
    ["shortcut", ["Delete"]],
    ["text", "clip"],
  ]);

  // Latched Ctrl + "c" on Gboard sends KeyC keydown/keyup then releases ControlLeft oneshot
  deck.cycle("ctrl");
  bridge.onInput(`${IME_SENTINEL}c`);
  assert.deepEqual(sent.splice(0), [
    ["key", true, EVDEV_KEYS.ControlLeft],
    ["key", true, EVDEV_KEYS.KeyC],
    ["key", false, EVDEV_KEYS.KeyC],
    ["key", false, EVDEV_KEYS.ControlLeft],
  ]);

  // Latched Shift + "a" -> uppercase "A" then releases ShiftLeft oneshot
  deck.cycle("shift");
  bridge.onInput(`${IME_SENTINEL}a`);
  assert.deepEqual(sent.splice(0), [
    ["key", true, EVDEV_KEYS.ShiftLeft],
    ["text", "A"],
    ["key", false, EVDEV_KEYS.ShiftLeft],
  ]);

  // PointerInputController releases keys held under MetaLeft when MetaLeft lifts (macOS stuck-key fix)
  const keyEvents = [];
  const kCtrl = new PointerInputController({
    getRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    getStreamSize: () => ({ width: 100, height: 100 }),
    transport: {
      sendMotion: () => {},
      sendButton: () => {},
      sendScroll: () => {},
      sendKey: (pressed, code) => keyEvents.push([pressed, code]),
      sendSwipe: () => {},
      sendPinch: () => {},
      sendRelease: () => {},
    },
  });
  kCtrl.handleKeyEvent("MetaLeft", true, false);
  kCtrl.handleKeyEvent("KeyK", true, false);
  kCtrl.handleKeyEvent("MetaLeft", false, false);
  assert.deepEqual(keyEvents, [
    [true, EVDEV_KEYS.MetaLeft],
    [true, EVDEV_KEYS.KeyK],
    [false, EVDEV_KEYS.KeyK],
    [false, EVDEV_KEYS.MetaLeft],
  ]);
});

test("ProsceniumRemote dispatches touch feedback events from server text frames", () => {
  const remote = new ProsceniumRemote({ autoReconnect: false });
  const received = [];
  remote.addEventListener("touch", (e) => received.push(e.detail.kind));
  remote.onTextMessage(JSON.stringify({ type: "touch", kind: "drag-start" }));
  remote.onTextMessage(JSON.stringify({ type: "touch", kind: "drag-end" }));
  assert.deepEqual(received, ["drag-start", "drag-end"]);
});

test("PointerInputController direct native-touch and trackpad double-tap-and-hold engage client BTN_LEFT drag", () => {
  const directEvents = [];
  const feedback = [];
  const haptics = [];
  const directCtrl = new PointerInputController({
    mode: "direct",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: (x, y) => directEvents.push(["motion", Number(x.toFixed(2)), Number(y.toFixed(2))]),
      sendButton: (pressed, code) => directEvents.push(["button", pressed, code]),
      sendScroll: () => {},
      sendTouch: (phase, id, x, y, dt) =>
        directEvents.push(["touch", phase, id, Number(x.toFixed(2)), Number(y.toFixed(2)), dt]),
      sendKey: () => {},
      sendSwipe: () => {},
      sendPinch: () => {},
      sendRelease: () => directEvents.push(["release"]),
      onHaptic: (kind) => haptics.push(kind),
      onTouchFeedback: (kind, x, y) => feedback.push([kind, Number(x.toFixed(2)), Number(y.toFixed(2))]),
    },
  });

  // Quick tap arms double-tap-and-hold; 2nd touch within 340ms emits BTN_LEFT drag instead of wl_touch
  directCtrl.handlePointerDown({ pointerId: 1, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 1000 });
  directCtrl.handlePointerUp({ pointerId: 1, pointerType: "touch", button: 0, clientX: 202, clientY: 402, now: 1060 });
  directEvents.length = 0;

  directCtrl.handlePointerDown({ pointerId: 2, pointerType: "touch", button: 0, clientX: 204, clientY: 404, now: 1250 });
  directCtrl.handlePointerMove({ pointerId: 2, pointerType: "touch", clientX: 280, clientY: 480, now: 1270 });
  directCtrl.handlePointerUp({ pointerId: 2, pointerType: "touch", button: 0, clientX: 280, clientY: 480, now: 1320 });

  assert.deepEqual(directEvents, [
    ["motion", 0.51, 0.51],
    ["button", true, MOUSE_BUTTONS[0]],
    ["motion", 0.7, 0.6],
    ["button", false, MOUSE_BUTTONS[0]],
  ]);
  assert.deepEqual(haptics, ["longpress"]);
  assert.deepEqual(feedback, [
    ["drag-start", 0.51, 0.51],
    ["drag-move", 0.7, 0.6],
    ["drag-end", 0.7, 0.6],
  ]);

  // A swipe (>12px) does NOT arm double-tap-and-hold; the next touch starts native wl_touch normally
  directEvents.length = 0;
  directCtrl.handlePointerDown({ pointerId: 3, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 2000 });
  directCtrl.handlePointerMove({ pointerId: 3, pointerType: "touch", clientX: 200, clientY: 360, now: 2020 });
  directCtrl.handlePointerUp({ pointerId: 3, pointerType: "touch", button: 0, clientX: 200, clientY: 360, now: 2040 });
  directEvents.length = 0;
  directCtrl.handlePointerDown({ pointerId: 4, pointerType: "touch", button: 0, clientX: 200, clientY: 360, now: 2150 });
  assert.deepEqual(directEvents, [["touch", TOUCH_PHASE.DOWN, 0, 0.5, 0.45, 0]]);
  directCtrl.releaseAll();

  // Trackpad mode allows 10px tap wobble and triggers drag feedback within 340ms
  const tpEvents = [];
  const tpFeedback = [];
  const tpHaptics = [];
  const tpCtrl = new PointerInputController({
    mode: "trackpad",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: (x, y) => tpEvents.push(["motion", Number(x.toFixed(2)), Number(y.toFixed(2))]),
      sendButton: (pressed, code) => tpEvents.push(["button", pressed, code]),
      sendScroll: () => {},
      sendKey: () => {},
      sendSwipe: () => {},
      sendPinch: () => {},
      sendRelease: () => tpEvents.push(["release"]),
      onHaptic: (kind) => tpHaptics.push(kind),
      onTouchFeedback: (kind, x, y) => tpFeedback.push([kind, Number(x.toFixed(2)), Number(y.toFixed(2))]),
    },
  });

  tpCtrl.handlePointerDown({ pointerId: 10, pointerType: "touch", button: 0, clientX: 100, clientY: 100, now: 1000 });
  tpCtrl.handlePointerMove({ pointerId: 10, pointerType: "touch", clientX: 110, clientY: 100, now: 1020 });
  tpCtrl.handlePointerUp({ pointerId: 10, pointerType: "touch", button: 0, clientX: 110, clientY: 100, now: 1060 });
  tpEvents.length = 0;

  tpCtrl.handlePointerDown({ pointerId: 11, pointerType: "touch", button: 0, clientX: 110, clientY: 100, now: 1360 });
  tpCtrl.handlePointerMove({ pointerId: 11, pointerType: "touch", clientX: 160, clientY: 120, now: 1390 });
  tpCtrl.handlePointerUp({ pointerId: 11, pointerType: "touch", button: 0, clientX: 160, clientY: 120, now: 1430 });

  assert.equal(tpEvents[0][0], "motion");
  assert.deepEqual(tpEvents[1], ["button", true, MOUSE_BUTTONS[0]]);
  assert.equal(tpEvents[2][0], "motion");
  assert.deepEqual(tpEvents[3], ["button", false, MOUSE_BUTTONS[0]]);
  assert.deepEqual(tpHaptics, ["tap", "longpress"]);
  assert.equal(tpFeedback[0][0], "drag-start");
  assert.equal(tpFeedback[1][0], "drag-move");
  assert.equal(tpFeedback[2][0], "drag-end");
});

test("deriveConnectionUiView models cold connect, live sync, connected bloom, and warm reconnect edge glow", () => {
  assert.equal(formatRetryDelay(500), "0.5s");
  assert.equal(formatRetryDelay(1600), "2s");
  assert.equal(formatRetryDelay(0), "");

  // 1. Cold connect: cool outer edge glow, canvas hidden
  const coldConnecting = deriveConnectionUiView({
    state: "connecting",
    hasRenderedFrame: false,
    frameReadyThisConnection: false,
    celebratingConnected: false,
    warmSession: false,
  });
  assert.equal(coldConnecting.phase, "connecting");
  assert.equal(coldConnecting.edgeGlow, "cool");
  assert.equal(coldConnecting.edgeVisible, true);
  assert.equal(coldConnecting.canvasVisible, false);
  assert.equal(coldConnecting.dotState, "connecting");

  // 2. Socket open, waiting for first decoded video frame -> syncing
  const coldSyncing = deriveConnectionUiView({
    state: "live",
    hasRenderedFrame: false,
    frameReadyThisConnection: false,
    celebratingConnected: false,
    warmSession: false,
  });
  assert.equal(coldSyncing.phase, "syncing");
  assert.equal(coldSyncing.edgeGlow, "cool");
  assert.equal(coldSyncing.edgeVisible, true);
  assert.equal(coldSyncing.dotState, "syncing");

  // 3. First frame arrives -> brief emerald edge bloom, canvas visible
  const coldConnected = deriveConnectionUiView({
    state: "live",
    hasRenderedFrame: true,
    frameReadyThisConnection: true,
    celebratingConnected: true,
    warmSession: false,
  });
  assert.equal(coldConnected.phase, "connected");
  assert.equal(coldConnected.edgeGlow, "emerald");
  assert.equal(coldConnected.edgeVisible, true);
  assert.equal(coldConnected.canvasVisible, true);
  assert.equal(coldConnected.canvasStale, false);
  assert.equal(coldConnected.dotState, "live");

  // 4. Settled live -> edge glow fades out completely
  const settledLive = deriveConnectionUiView({
    state: "live",
    hasRenderedFrame: true,
    frameReadyThisConnection: true,
    celebratingConnected: false,
    warmSession: true,
  });
  assert.equal(settledLive.phase, "live");
  assert.equal(settledLive.edgeGlow, "none");
  assert.equal(settledLive.edgeVisible, false);
  assert.equal(settledLive.canvasVisible, true);
  assert.equal(settledLive.canvasStale, false);

  // 5. Server drops / restarts -> warm amber-coral edge glow, stale dim canvas, retry chip
  const warmDisconnected = deriveConnectionUiView({
    state: "disconnected",
    hasRenderedFrame: true,
    frameReadyThisConnection: false,
    celebratingConnected: false,
    warmSession: true,
    attempt: 2,
    retryInMs: 1280,
  });
  assert.equal(warmDisconnected.phase, "reconnecting");
  assert.equal(warmDisconnected.edgeGlow, "warm");
  assert.equal(warmDisconnected.edgeVisible, true);
  assert.equal(warmDisconnected.canvasVisible, true);
  assert.equal(warmDisconnected.canvasStale, true);
  assert.equal(warmDisconnected.showRetry, true);
  assert.match(warmDisconnected.hudText, /2s/);

  // 6. Dialing during reconnect cycle stays cohesive in warm reconnecting glow
  const warmDialing = deriveConnectionUiView({
    state: "connecting",
    hasRenderedFrame: true,
    frameReadyThisConnection: false,
    celebratingConnected: false,
    warmSession: true,
    attempt: 2,
  });
  assert.equal(warmDialing.phase, "reconnecting");
  assert.equal(warmDialing.edgeGlow, "warm");
  assert.equal(warmDialing.canvasStale, true);
  assert.equal(warmDialing.showRetry, false);

  // 7. Auth / unsupported hides edge glow
  const auth = deriveConnectionUiView({
    state: "auth_required",
    hasRenderedFrame: false,
    frameReadyThisConnection: false,
    celebratingConnected: false,
    warmSession: false,
  });
  assert.equal(auth.phase, "hidden");
  assert.equal(auth.edgeVisible, false);
  assert.equal(auth.dotState, "down");
});

test("3-finger quick tap toggles keyboard, smart tap-to-type distinguishes text fields vs terminals, and input events dispatch", () => {
  // 1. Server input hint dispatch
  const remote = new ProsceniumRemote({ autoReconnect: false });
  const kinds = [];
  remote.addEventListener("input", (e) => kinds.push(e.detail.kind));
  remote.onTextMessage(JSON.stringify({ type: "input", kind: "terminal" }));
  remote.onTextMessage(JSON.stringify({ type: "input", kind: "text" }));
  remote.onTextMessage(JSON.stringify({ type: "input", kind: "none" }));
  assert.deepEqual(kinds, ["terminal", "text", "none"]);
  assert.equal(remote.getInputKind(), "none");

  // 2. Smart tap-to-type decision rules
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: true, keyboardAlreadyOpen: false, inputKind: "text", cursor: "default", tapCount: 1 }),
    true,
  );
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: true, keyboardAlreadyOpen: false, inputKind: "none", cursor: "text", tapCount: 1 }),
    true,
  );
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: true, keyboardAlreadyOpen: false, inputKind: "terminal", cursor: "text", tapCount: 1 }),
    false,
  );
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: true, keyboardAlreadyOpen: false, inputKind: "terminal", cursor: "text", tapCount: 2 }),
    true,
  );
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: false, keyboardAlreadyOpen: false, inputKind: "text", cursor: "text", tapCount: 2 }),
    false,
  );
  assert.equal(
    shouldAutoOpenKeyboardOnTap({ enabled: true, keyboardAlreadyOpen: true, inputKind: "text", cursor: "text", tapCount: 1 }),
    false,
  );

  // 3. 3-finger quick tap in direct native-touch mode fires onThreeFingerTap with zero stray clicks
  const events = [];
  let threeFingerTaps = 0;
  const taps = [];
  const ctrl = new PointerInputController({
    mode: "direct",
    getRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    getStreamSize: () => ({ width: 800, height: 1600 }),
    transport: {
      sendMotion: () => {},
      sendButton: (pressed, code) => events.push(["button", pressed, code]),
      sendScroll: () => {},
      sendTouch: (phase, id) => events.push(["touch", phase, id]),
      sendKey: () => {},
      sendSwipe: (phase, fingers) => events.push(["swipe", phase, fingers]),
      sendPinch: () => {},
      sendRelease: () => {},
      onThreeFingerTap: () => { threeFingerTaps++; },
      onTouchTap: (_x, _y, info) => taps.push(info.tapCount),
    },
  });

  ctrl.handlePointerDown({ pointerId: 1, pointerType: "touch", button: 0, clientX: 100, clientY: 400, now: 1000 });
  ctrl.handlePointerDown({ pointerId: 2, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 1010 });
  ctrl.handlePointerDown({ pointerId: 3, pointerType: "touch", button: 0, clientX: 300, clientY: 400, now: 1020 });
  // Small finger landing wobble (< 18px) should still count as a 3-finger tap
  ctrl.handlePointerMove({ pointerId: 2, pointerType: "touch", clientX: 205, clientY: 404, now: 1050 });
  ctrl.handlePointerUp({ pointerId: 3, pointerType: "touch", button: 0, clientX: 300, clientY: 400, now: 1090 });
  ctrl.handlePointerUp({ pointerId: 2, pointerType: "touch", button: 0, clientX: 205, clientY: 404, now: 1100 });
  ctrl.handlePointerUp({ pointerId: 1, pointerType: "touch", button: 0, clientX: 100, clientY: 400, now: 1110 });

  assert.equal(threeFingerTaps, 1);
  assert.equal(events.filter((e) => e[0] === "button").length, 0);
  assert.equal(taps.length, 0);

  // 4. 3-finger swipe (>= 18px travel) does NOT fire onThreeFingerTap
  ctrl.handlePointerDown({ pointerId: 11, pointerType: "touch", button: 0, clientX: 100, clientY: 400, now: 2000 });
  ctrl.handlePointerDown({ pointerId: 12, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 2010 });
  ctrl.handlePointerDown({ pointerId: 13, pointerType: "touch", button: 0, clientX: 300, clientY: 400, now: 2020 });
  ctrl.handlePointerMove({ pointerId: 11, pointerType: "touch", clientX: 140, clientY: 400, now: 2050 });
  ctrl.handlePointerUp({ pointerId: 13, pointerType: "touch", button: 0, clientX: 300, clientY: 400, now: 2090 });
  ctrl.handlePointerUp({ pointerId: 12, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 2100 });
  ctrl.handlePointerUp({ pointerId: 11, pointerType: "touch", button: 0, clientX: 140, clientY: 400, now: 2110 });
  assert.equal(threeFingerTaps, 1);

  // 5. Crisp single tap + quick double-tap fire tapCount 1 and 2 respectively
  ctrl.handlePointerDown({ pointerId: 21, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 3000 });
  ctrl.handlePointerUp({ pointerId: 21, pointerType: "touch", button: 0, clientX: 200, clientY: 400, now: 3050 });
  ctrl.handlePointerDown({ pointerId: 22, pointerType: "touch", button: 0, clientX: 202, clientY: 402, now: 3200 });
  ctrl.handlePointerUp({ pointerId: 22, pointerType: "touch", button: 0, clientX: 202, clientY: 402, now: 3260 });
  assert.deepEqual(taps, [1, 2]);
  ctrl.releaseAll();
});

test("stepAdaptiveBitrate backs off on congestion, respects cooldown, and recovers cleanly", () => {
  let st = { ...INITIAL_ADAPTIVE_BITRATE_STATE, cooldownSeconds: 0 };

  // Severe congestion (high RTT / drops) cuts bitrate multiplicatively and starts cooldown
  st = stepAdaptiveBitrate(st, { roundTripMs: 260, queueSize: 0, droppedDelta: 2, dtSeconds: 1 });
  assert.equal(st.scale, 0.72);
  assert.equal(st.cooldownSeconds, 3);
  assert.equal(computeAdaptedBitrate(4500, st.scale), 3200);

  // During cooldown, scale holds steady even if another spike hits
  st = stepAdaptiveBitrate(st, { roundTripMs: 280, queueSize: 4, droppedDelta: 3, dtSeconds: 1 });
  assert.equal(st.scale, 0.72);
  assert.equal(st.cooldownSeconds, 2);

  // Advance past cooldown under mild congestion -> gentle 0.85 step-down
  st = stepAdaptiveBitrate(st, { roundTripMs: 170, queueSize: 1, droppedDelta: 0, dtSeconds: 2 });
  assert.equal(st.scale, 0.61);

  // Healthy ticks accumulate and step smoothly back up after 6s
  st = { scale: 0.72, healthySeconds: 0, cooldownSeconds: 0 };
  for (let i = 0; i < 5; i++) {
    st = stepAdaptiveBitrate(st, { roundTripMs: 24, queueSize: 0, droppedDelta: 0, dtSeconds: 1 });
    assert.equal(st.scale, 0.72);
  }
  st = stepAdaptiveBitrate(st, { roundTripMs: 22, queueSize: 0, droppedDelta: 0, dtSeconds: 1 });
  assert.equal(st.scale, 0.87);

  // Floor clamping keeps bitrate usable even on very slow links
  assert.equal(computeAdaptedBitrate(1200, 0.35), 800);
});

test("ProsceniumRemote tracks multi-viewer session state and lockSize updates", () => {
  const remote = new ProsceniumRemote({ autoReconnect: false });
  const updates = [];
  remote.addEventListener("session", (e) => updates.push(e.detail));
  remote.onTextMessage(
    JSON.stringify({
      type: "session",
      viewers: 2,
      activeViewers: 2,
      sizeLocked: true,
      isController: false,
    }),
  );
  assert.deepEqual(updates, [
    { viewers: 2, activeViewers: 2, sizeLocked: true, sizeOwnerId: 0, isController: false },
  ]);
  assert.deepEqual(remote.getSession(), {
    viewers: 2,
    activeViewers: 2,
    sizeLocked: true,
    sizeOwnerId: 0,
    isController: false,
  });

  // Per-guest viewport owner lock
  const sent = [];
  remote.sendControl = (msg) => sent.push(msg);
  remote.setSizeOwner(2);
  assert.deepEqual(sent, [{ type: "lockSize", ownerId: 2 }]);
  remote.onTextMessage(
    JSON.stringify({
      type: "session",
      clientId: 1,
      viewers: 2,
      activeViewers: 2,
      sizeLocked: false,
      sizeOwnerId: 2,
      isController: true,
    }),
  );
  assert.deepEqual(remote.getSession(), {
    clientId: 1,
    viewers: 2,
    activeViewers: 2,
    sizeLocked: false,
    sizeOwnerId: 2,
    isController: true,
  });
});

test("needsDecoderReconfigure skips VideoDecoder resets on bitrate/metadata config updates", () => {
  const base = {
    type: "config",
    codec: "avc1.42e02a",
    width: 1280,
    height: 720,
    encoder: "h264_vaapi",
    fps: 60,
    bitrate: 8000,
    logicalWidth: 1280,
    logicalHeight: 720,
    scale: 1,
  };
  assert.equal(needsDecoderReconfigure(null, base, "configured"), true);
  assert.equal(needsDecoderReconfigure(base, { ...base, bitrate: 4800, fps: 30 }, "configured"), false);
  assert.equal(needsDecoderReconfigure(base, { ...base, scale: 1.5 }, "configured"), false);
  assert.equal(needsDecoderReconfigure(base, { ...base, width: 1920, height: 1080 }, "configured"), true);
  assert.equal(needsDecoderReconfigure(base, { ...base, codec: "avc1.64002a" }, "configured"), true);
  assert.equal(needsDecoderReconfigure(base, base, "closed"), true);

  // ProsceniumRemote keeps an active configured VideoDecoder alive on bitrate-only config updates
  const remote = new ProsceniumRemote({ autoReconnect: false });
  let closed = 0;
  remote.config = base;
  remote.decoder = { state: "configured", close: () => { closed++; } };
  const received = [];
  remote.addEventListener("config", (e) => received.push(e.detail));
  remote.onTextMessage(JSON.stringify({ ...base, bitrate: 3200 }));
  assert.equal(closed, 0);
  assert.equal(remote.getConfig().bitrate, 3200);
  assert.equal(received.length, 1);
  assert.equal(received[0].bitrate, 3200);
});

test("mobile soft-keyboard pan keeps focused input visible without resizing output, and viewer state deduplicates", () => {
  // Portrait match mode (412x915 canvas, 464px visible above keyboard + strip)
  assert.equal(
    computeKeyboardPanOffset({
      viewportHeight: 915,
      visibleHeight: 464,
      canvasHeight: 915,
      focusNormY: 0.2,
    }),
    0,
  );
  assert.equal(
    computeKeyboardPanOffset({
      viewportHeight: 915,
      visibleHeight: 464,
      canvasHeight: 915,
      focusNormY: 0.85,
    }),
    378,
  );
  // Clamped so bottom of canvas sits flush above the keyboard strip
  assert.equal(
    computeKeyboardPanOffset({
      viewportHeight: 915,
      visibleHeight: 464,
      canvasHeight: 915,
      focusNormY: 0.99,
    }),
    451,
  );
  // Landscape contain stream centered in portrait viewport shifts up just enough to clear keyboard
  assert.equal(
    computeKeyboardPanOffset({
      viewportHeight: 915,
      visibleHeight: 464,
      canvasHeight: 232,
      focusNormY: 0.5,
    }),
    110,
  );
  // Keyboard closed -> zero pan and zero logical inset
  assert.equal(
    computeKeyboardPanOffset({
      viewportHeight: 915,
      visibleHeight: 915,
      canvasHeight: 915,
      focusNormY: 0.9,
    }),
    0,
  );
  assert.equal(
    computeLogicalKeyboardHeight({
      viewportHeight: 915,
      visibleHeight: 464,
      canvasHeight: 915,
      logicalHeight: 915,
    }),
    451,
  );
  assert.equal(
    computeLogicalKeyboardHeight({
      viewportHeight: 915,
      visibleHeight: 915,
      canvasHeight: 915,
      logicalHeight: 915,
    }),
    0,
  );

  // Viewer state control message deduplicates identical snapshots
  const remote = new ProsceniumRemote({ autoReconnect: false });
  const sent = [];
  remote.socket = { readyState: 1, send: () => {} };
  remote.sendControl = (msg) => sent.push(msg);
  const state = {
    posture: "mobile-cover",
    touchMode: "direct",
    compact: true,
    keyboardOpen: true,
    keyboardHeight: 380,
    foldSplitY: 0,
  };
  remote.setViewerState(state);
  remote.setViewerState({ ...state });
  assert.deepEqual(sent, [{ type: "viewer", ...state }]);
  remote.setViewerState({ ...state, keyboardOpen: false, keyboardHeight: 0 });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].keyboardOpen, false);
});

test("ProsceniumRemote defers canvas resize until decoded frame arrives to avoid black flash", () => {
  const draws = [];
  const fakeCanvas = {
    width: 1280,
    height: 720,
    getContext: () => ({
      drawImage: (frame, x, y) => {
        draws.push({ canvasW: fakeCanvas.width, canvasH: fakeCanvas.height, frameW: frame.displayWidth, frameH: frame.displayHeight, x, y });
      },
    }),
  };
  const remote = new ProsceniumRemote({ canvas: fakeCanvas, autoReconnect: false });
  const frameSizes = [];
  remote.addEventListener("frame-size", (e) => frameSizes.push(e.detail));

  const prevDecoder = globalThis.VideoDecoder;
  globalThis.VideoDecoder = class {
    constructor() { this.state = "unconfigured"; this.decodeQueueSize = 0; }
    configure() { this.state = "configured"; }
    close() { this.state = "closed"; }
  };
  try {
    remote.onTextMessage(JSON.stringify({
      type: "config",
      codec: "avc1.42402a",
      width: 416,
      height: 896,
      encoder: "h264_vaapi",
    }));
    // Canvas must NOT be resized (wiped to black) before the first decoded frame of the new size arrives.
    assert.equal(fakeCanvas.width, 1280);
    assert.equal(fakeCanvas.height, 720);
    assert.equal(frameSizes.length, 0);

    let closed = false;
    remote.onFrameDecoded({
      displayWidth: 416,
      displayHeight: 896,
      codedWidth: 416,
      codedHeight: 896,
      timestamp: 1000,
      close() { closed = true; },
    });
    assert.equal(fakeCanvas.width, 416);
    assert.equal(fakeCanvas.height, 896);
    assert.equal(closed, true);
    assert.deepEqual(draws, [{ canvasW: 416, canvasH: 896, frameW: 416, frameH: 896, x: 0, y: 0 }]);
    assert.deepEqual(frameSizes, [{ width: 416, height: 896 }]);
  } finally {
    if (prevDecoder === undefined) delete globalThis.VideoDecoder;
    else globalThis.VideoDecoder = prevDecoder;
  }
});
