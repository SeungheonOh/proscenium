// Pointer, trackpad, direct-touch, S-Pen stylus, wheel/gesture, and sticky modifier state machine.

import { EVDEV_KEYS, GESTURE_PHASE, INPUT_OP, MOUSE_BUTTONS, TOUCH_PHASE } from "./protocol.js";

export type TouchMode = "trackpad" | "direct";
export type ModifierName = "ctrl" | "alt" | "super" | "shift";
export type ModifierLatch = "off" | "oneshot" | "locked";

export const MODIFIER_KEYCODES: Record<ModifierName, number> = {
  ctrl: EVDEV_KEYS.ControlLeft!,
  alt: EVDEV_KEYS.AltLeft!,
  super: EVDEV_KEYS.MetaLeft!,
  shift: EVDEV_KEYS.ShiftLeft!,
};

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface InputTransport {
  sendMotion(x: number, y: number): void;
  sendButton(pressed: boolean, code: number): void;
  sendScroll(discrete: boolean, dx: number, dy: number, dtMs?: number): void;
  sendTouch?(phase: number, id: number, x: number, y: number, dtMs?: number): void;
  sendKey(pressed: boolean, code: number): void;
  sendSwipe(phase: number, fingers: number, dx?: number, dy?: number): void;
  sendPinch(
    phase: number,
    fingers: number,
    scale?: number,
    rotation?: number,
    dx?: number,
    dy?: number,
  ): void;
  sendRelease(): void;
  onVirtualCursor?(x: number, y: number, active: boolean): void;
  onHaptic?(kind: "tap" | "longpress"): void;
  onTouchFeedback?(kind: "tap" | "drag-start" | "drag-move" | "drag-end", x: number, y: number): void;
  onLocalZoom?(scaleDelta: number, panDx: number, panDy: number): void;
  onThreeFingerTap?(): void;
  onTouchTap?(x: number, y: number, info: { tapCount: 1 | 2; now: number }): void;
}

export class ModifierDeck {
  private states: Record<ModifierName, ModifierLatch> = {
    ctrl: "off",
    alt: "off",
    super: "off",
    shift: "off",
  };
  private readonly sendKey: (pressed: boolean, code: number) => void;
  private readonly onChange?: (states: Record<ModifierName, ModifierLatch>) => void;

  constructor(
    sendKey: (pressed: boolean, code: number) => void,
    onChange?: (states: Record<ModifierName, ModifierLatch>) => void,
  ) {
    this.sendKey = sendKey;
    this.onChange = onChange;
  }

  getStates(): Record<ModifierName, ModifierLatch> {
    return { ...this.states };
  }

  hasActive(): boolean {
    return Object.values(this.states).some((v) => v !== "off");
  }

  hasNonShiftActive(): boolean {
    return this.states.ctrl !== "off" || this.states.alt !== "off" || this.states.super !== "off";
  }

  isShiftActive(): boolean {
    return this.states.shift !== "off";
  }

  isActive(mod: ModifierName): boolean {
    return this.states[mod] !== "off";
  }

  cycle(mod: ModifierName): ModifierLatch {
    const prev = this.states[mod];
    const next: ModifierLatch = prev === "off" ? "oneshot" : prev === "oneshot" ? "locked" : "off";
    this.states[mod] = next;
    const code = MODIFIER_KEYCODES[mod];
    if (prev === "off" && next !== "off") this.sendKey(true, code);
    else if (prev !== "off" && next === "off") this.sendKey(false, code);
    this.onChange?.(this.getStates());
    return next;
  }

  consumeOneshot(): void {
    let changed = false;
    for (const mod of Object.keys(this.states) as ModifierName[]) {
      if (this.states[mod] === "oneshot") {
        this.states[mod] = "off";
        this.sendKey(false, MODIFIER_KEYCODES[mod]);
        changed = true;
      }
    }
    if (changed) this.onChange?.(this.getStates());
  }

  clearAll(): void {
    let changed = false;
    for (const mod of Object.keys(this.states) as ModifierName[]) {
      if (this.states[mod] !== "off") {
        this.states[mod] = "off";
        this.sendKey(false, MODIFIER_KEYCODES[mod]);
        changed = true;
      }
    }
    if (changed) this.onChange?.(this.getStates());
  }
}

interface TouchPoint {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastT: number;
}

interface ActiveGesture {
  kind: "scroll" | "pinch" | "swipe";
  fingers: number;
  startDistance: number;
  lastDistance: number;
  lastAngle: number;
  lastCenterX: number;
  lastCenterY: number;
  accumSpread: number;
}

const DIRECT_HOLD_MS = 220;
const DIRECT_HOLD_SLOP = 8;
const DIRECT_DOUBLE_TAP_MS = 340;
const DIRECT_DOUBLE_TAP_RADIUS = 36;
const NATIVE_TAP_SLOP = 12;
const NATIVE_TAP_MAX_MS = 300;
const TRACKPAD_DOUBLE_TAP_MS = 340;
const TRACKPAD_TAP_SLOP = 14;
const THREE_FINGER_TAP_MAX_MS = 340;
const THREE_FINGER_TAP_SLOP = 18;
const DOUBLE_TAP_QUICK_MS = 220;
const DOUBLE_TAP_MOVE_SLOP = 12;
const MAX_TOUCH_SLOTS = 16;

type ScrollAxisLock = "none" | "vertical" | "horizontal" | "free";

export class PointerInputController {
  private mode: TouchMode = "trackpad";
  private swipeWheelMode = false;
  private localZoomActive = false;
  private readonly heldKeys = new Set<number>();
  private readonly metaHeldKeys = new Set<number>();
  private readonly touches = new Map<number, TouchPoint>();
  private readonly transport: InputTransport;
  private readonly getRect: () => RectLike;
  private readonly getStreamSize: () => { width: number; height: number };
  private readonly getLogicalSize?: () => { width: number; height: number };

  // Normalized virtual cursor [0..1] used in trackpad mode.
  private cursorX = 0.5;
  private cursorY = 0.5;

  // Touch interaction state.
  private gesture: ActiveGesture | null = null;
  private directButtonDown = false;
  private directScrolling = false;
  private directDragging = false;
  private directLongPressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDirectTap: { at: number; x: number; y: number } | null = null;
  private scrollAxisLock: ScrollAxisLock = "none";
  private scrollSent = false;
  private lastScrollAt = 0;
  private multiScrollOriginX = 0;
  private multiScrollOriginY = 0;
  private readonly touchSlots = new Map<number, number>();
  private lastTouchAt = 0;
  private nativeTouchDownAt = 0;
  private nativeTouchMoved = false;
  private nativeTouchMaxFingers = 0;
  private directDragPointerId: number | null = null;
  private directDragFromDoubleTap = false;
  private directDragStartedAt = 0;
  private directDragStartX = 0;
  private directDragStartY = 0;
  private directDragMoved = false;
  private trackpadDragging = false;
  private trackpadDragStartedAt = 0;
  private trackpadDragStartX = 0;
  private trackpadDragStartY = 0;
  private trackpadDragMoved = false;
  private lastTapAt = -Infinity;
  private singleTouchMoved = false;
  private multiTouchDownAt = 0;
  private multiTouchMaxFingers = 0;
  private multiTouchMoved = false;
  private threeFingerMoved = false;
  private wheelGesture: {
    type: typeof INPUT_OP.SWIPE | typeof INPUT_OP.PINCH;
    fingers: number;
    scale: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private safariAngle = 0;

  constructor(opts: {
    transport: InputTransport;
    getRect: () => RectLike;
    getStreamSize: () => { width: number; height: number };
    getLogicalSize?: () => { width: number; height: number };
    mode?: TouchMode;
  }) {
    this.transport = opts.transport;
    this.getRect = opts.getRect;
    this.getStreamSize = opts.getStreamSize;
    this.getLogicalSize = opts.getLogicalSize;
    if (opts.mode) this.mode = opts.mode;
  }

  getMode(): TouchMode {
    return this.mode;
  }

  setMode(mode: TouchMode): void {
    if (this.mode === mode) return;
    this.cancelTouches();
    this.mode = mode;
    this.transport.onVirtualCursor?.(this.cursorX, this.cursorY, mode === "trackpad");
  }

  setSwipeWheelMode(enabled: boolean): void {
    this.swipeWheelMode = enabled;
  }

  setLocalZoomActive(enabled: boolean): void {
    this.localZoomActive = enabled;
  }

  getVirtualCursor(): { x: number; y: number } {
    return { x: this.cursorX, y: this.cursorY };
  }

  private clamp01(v: number): number {
    return Math.min(1, Math.max(0, v));
  }

  private toNormalized(clientX: number, clientY: number): [number, number] {
    const rect = this.getRect();
    const x = this.clamp01((clientX - rect.left) / (rect.width || 1));
    const y = this.clamp01((clientY - rect.top) / (rect.height || 1));
    return [x, y];
  }

  private toStreamDelta(dx: number, dy: number): [number, number] {
    const rect = this.getRect();
    const stream = this.getStreamSize();
    const w = stream.width || rect.width || 1;
    const h = stream.height || rect.height || 1;
    return [(dx * w) / (rect.width || 1), (dy * h) / (rect.height || 1)];
  }

  private cancelGesture(cancelled: boolean): void {
    if (!this.gesture) return;
    const g = this.gesture;
    this.gesture = null;
    if (g.kind === "swipe") {
      this.transport.sendSwipe(
        cancelled ? GESTURE_PHASE.CANCEL : GESTURE_PHASE.END,
        g.fingers,
      );
    } else if (g.kind === "pinch" && !this.localZoomActive) {
      this.transport.sendPinch(
        cancelled ? GESTURE_PHASE.CANCEL : GESTURE_PHASE.END,
        g.fingers,
      );
    }
  }

  private measureTouches(): {
    x: number;
    y: number;
    distance: number;
    angle: number;
    fingers: number;
  } {
    const pts = [...this.touches.values()];
    const count = Math.max(1, pts.length);
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    const a = pts[0];
    const b = pts[1];
    const distance = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    const angle = a && b ? (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI : 0;
    return { x: sx / count, y: sy / count, distance, angle, fingers: pts.length };
  }

  private clearDirectTimer(): void {
    if (this.directLongPressTimer !== null) {
      clearTimeout(this.directLongPressTimer);
      this.directLongPressTimer = null;
    }
  }

  /** Map CSS touch deltas to Wayland surface logical pixels (smoothly scaled on mobile viewports). */
  private toLogicalScrollDelta(dxCss: number, dyCss: number): [number, number] {
    const rect = this.getRect();
    const logical = this.getLogicalSize?.();
    if (logical && logical.width > 0 && logical.height > 0 && rect.width > 0 && rect.height > 0) {
      const sx = Math.min(2.4, Math.max(1.0, logical.width / rect.width));
      const sy = Math.min(2.4, Math.max(1.0, logical.height / rect.height));
      return [dxCss * sx, dyCss * sy];
    }
    return [dxCss, dyCss];
  }

  /** Lock scrolling to the dominant axis when a swipe is clearly vertical or horizontal. */
  private resolveAxisLock(totalDx: number, totalDy: number): void {
    if (this.scrollAxisLock !== "none") return;
    const ax = Math.abs(totalDx);
    const ay = Math.abs(totalDy);
    if (Math.hypot(ax, ay) < DIRECT_HOLD_SLOP) return;
    if (ay >= ax * 1.35) this.scrollAxisLock = "vertical";
    else if (ax >= ay * 1.35) this.scrollAxisLock = "horizontal";
    else this.scrollAxisLock = "free";
  }

  private nextDt(prev: number, now: number, max: number): number {
    if (!prev) return 0;
    return Math.min(max, Math.max(1, Math.round(now - prev)));
  }

  private allocTouchSlot(pointerId: number): number | null {
    const existing = this.touchSlots.get(pointerId);
    if (existing !== undefined) return existing;
    const used = new Set(this.touchSlots.values());
    for (let slot = 0; slot < MAX_TOUCH_SLOTS; slot++) {
      if (!used.has(slot)) {
        this.touchSlots.set(pointerId, slot);
        return slot;
      }
    }
    return null;
  }

  private cancelNativeTouches(now: number): void {
    if (!this.transport.sendTouch || this.touchSlots.size === 0) return;
    for (const [pointerId, slot] of this.touchSlots) {
      const tp = this.touches.get(pointerId);
      const [x, y] = tp ? this.toNormalized(tp.x, tp.y) : [this.cursorX, this.cursorY];
      const dtMs = this.nextDt(this.lastTouchAt, now, 255);
      this.lastTouchAt = now;
      this.transport.sendTouch(TOUCH_PHASE.CANCEL, slot, x, y, dtMs);
    }
    this.touchSlots.clear();
    this.lastTouchAt = 0;
  }

  private emitTouchScroll(dxCss: number, dyCss: number, now: number): void {
    if (this.scrollAxisLock === "vertical") dxCss = 0;
    else if (this.scrollAxisLock === "horizontal") dyCss = 0;
    const [lx, ly] = this.toLogicalScrollDelta(dxCss, dyCss);
    const sdx = -lx || 0;
    const sdy = -ly || 0;
    // Never emit (0, 0) mid-drag: compositor interprets non-discrete (0, 0) as Wayland axis_stop.
    if (sdx === 0 && sdy === 0) return;
    const dtMs = this.nextDt(this.lastScrollAt, now, 65535);
    this.lastScrollAt = now;
    this.scrollSent = true;
    this.transport.sendScroll(false, sdx, sdy, dtMs);
  }

  private finishTouchScroll(now = performance.now()): void {
    if (this.scrollSent) {
      const dtMs = this.nextDt(this.lastScrollAt, now, 65535);
      this.scrollSent = false;
      this.transport.sendScroll(false, 0, 0, dtMs);
    }
    this.lastScrollAt = 0;
    this.scrollAxisLock = "none";
  }

  private startMultiTouch(now: number): void {
    this.clearDirectTimer();
    this.directScrolling = false;
    this.directDragging = false;
    this.finishTouchScroll();
    if (this.directButtonDown) {
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
      this.directButtonDown = false;
    }
    if (this.trackpadDragging) {
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
      this.trackpadDragging = false;
    }
    this.cancelGesture(true);
    const shape = this.measureTouches();
    this.multiScrollOriginX = shape.x;
    this.multiScrollOriginY = shape.y;
    this.multiTouchMaxFingers = Math.max(this.multiTouchMaxFingers, shape.fingers);
    if (this.multiTouchDownAt === 0) this.multiTouchDownAt = now;

    if (shape.fingers >= 3) {
      if (this.multiTouchMaxFingers === 3) {
        this.threeFingerMoved = false;
      }
      const fingers = Math.min(shape.fingers, 5);
      this.gesture = {
        kind: "swipe",
        fingers,
        startDistance: shape.distance,
        lastDistance: shape.distance,
        lastAngle: shape.angle,
        lastCenterX: shape.x,
        lastCenterY: shape.y,
        accumSpread: 0,
      };
      this.transport.sendSwipe(GESTURE_PHASE.BEGIN, fingers);
    } else {
      // 2 fingers begin in scroll mode and seamlessly promote to pinch if fingers spread/contract significantly.
      this.gesture = {
        kind: "scroll",
        fingers: 2,
        startDistance: shape.distance,
        lastDistance: shape.distance,
        lastAngle: shape.angle,
        lastCenterX: shape.x,
        lastCenterY: shape.y,
        accumSpread: 0,
      };
    }
  }

  private moveMultiTouch(now: number, _dtMs: number): void {
    const g = this.gesture;
    if (!g) return;
    const shape = this.measureTouches();
    const dxCss = shape.x - g.lastCenterX;
    const dyCss = shape.y - g.lastCenterY;
    const spreadDelta = shape.distance - g.lastDistance;
    g.accumSpread += Math.abs(spreadDelta);

    if (Math.hypot(dxCss, dyCss) > 2 || Math.abs(spreadDelta) > 2) {
      this.multiTouchMoved = true;
    }
    if (this.multiTouchMaxFingers === 3 && !this.threeFingerMoved) {
      for (const tp of this.touches.values()) {
        if (Math.hypot(tp.x - tp.startX, tp.y - tp.startY) >= THREE_FINGER_TAP_SLOP) {
          this.threeFingerMoved = true;
          break;
        }
      }
    }

    if (g.kind === "scroll") {
      // Promote 2-finger scroll to pinch when fingers clearly pinch/zoom (> 28px total spread change)
      // while center movement is smaller than spread change.
      if (Math.abs(shape.distance - g.startDistance) > 28 && g.accumSpread > Math.hypot(dxCss, dyCss) * 1.4) {
        this.finishTouchScroll(now);
        g.kind = "pinch";
        if (!this.localZoomActive) {
          this.transport.sendPinch(GESTURE_PHASE.BEGIN, 2);
        }
      } else {
        // Natural scrolling: axis-locked logical-pixel deltas trigger native Wayland fling on axis_stop.
        this.resolveAxisLock(shape.x - this.multiScrollOriginX, shape.y - this.multiScrollOriginY);
        this.emitTouchScroll(dxCss, dyCss, now);
      }
    }

    if (g.kind === "pinch") {
      if (this.localZoomActive) {
        const ratio = g.lastDistance > 1 ? shape.distance / g.lastDistance : 1;
        this.transport.onLocalZoom?.(ratio, dxCss, dyCss);
      } else {
        const [sdx, sdy] = this.toStreamDelta(dxCss, dyCss);
        let turn = shape.angle - g.lastAngle;
        if (turn > 180) turn -= 360;
        if (turn < -180) turn += 360;
        const scale = g.startDistance > 1 ? shape.distance / g.startDistance : 1;
        this.transport.sendPinch(GESTURE_PHASE.UPDATE, 2, scale, turn, sdx, sdy);
      }
    } else if (g.kind === "swipe") {
      const [sdx, sdy] = this.toStreamDelta(dxCss, dyCss);
      this.transport.sendSwipe(GESTURE_PHASE.UPDATE, g.fingers, sdx, sdy);
    }

    g.lastCenterX = shape.x;
    g.lastCenterY = shape.y;
    g.lastDistance = shape.distance;
    g.lastAngle = shape.angle;
  }

  // Handle relative trackpad touch motion with gentle velocity acceleration curve.
  private applyTrackpadDelta(dxCss: number, dyCss: number, dtMs: number): void {
    const dist = Math.hypot(dxCss, dyCss);
    if (dist === 0) return;
    const speed = dist / Math.max(4, dtMs); // CSS px/ms
    const gain = Math.min(2.6, Math.max(0.9, 0.95 + speed * 0.65));
    const rect = this.getRect();
    const normX = (dxCss * gain) / Math.max(320, rect.width || 640);
    const normY = (dyCss * gain) / Math.max(320, rect.height || 640);
    this.cursorX = this.clamp01(this.cursorX + normX);
    this.cursorY = this.clamp01(this.cursorY + normY);
    this.transport.sendMotion(this.cursorX, this.cursorY);
    this.transport.onVirtualCursor?.(this.cursorX, this.cursorY, true);
  }

  handlePointerDown(e: {
    pointerId: number;
    pointerType: string;
    button: number;
    clientX: number;
    clientY: number;
    now?: number;
    forceTrackpad?: boolean;
  }): void {
    const now = e.now ?? performance.now();
    this.scrollAxisLock = "none";
    if (e.pointerType !== "touch") {
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      this.transport.sendMotion(x, y);
      const code = MOUSE_BUTTONS[e.button];
      if (code) this.transport.sendButton(true, code);
      return;
    }

    this.touches.set(e.pointerId, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: now,
    });

    const useTrackpad = Boolean(e.forceTrackpad || this.mode === "trackpad");
    const useNativeTouch = !useTrackpad && Boolean(this.transport.sendTouch);
    if (useNativeTouch) {
      if (this.directDragging) {
        return;
      }
      if (this.touches.size >= 3 || (this.touches.size === 2 && this.localZoomActive)) {
        this.lastDirectTap = null;
        this.cancelNativeTouches(now);
        this.startMultiTouch(now);
        return;
      }
      if (this.touches.size === 1) {
        if (
          this.lastDirectTap &&
          now - this.lastDirectTap.at < DIRECT_DOUBLE_TAP_MS &&
          Math.hypot(e.clientX - this.lastDirectTap.x, e.clientY - this.lastDirectTap.y) <
            DIRECT_DOUBLE_TAP_RADIUS
        ) {
          this.lastDirectTap = null;
          this.directDragging = true;
          this.directButtonDown = true;
          this.directDragPointerId = e.pointerId;
          this.directDragFromDoubleTap = true;
          this.directDragStartedAt = now;
          this.directDragStartX = e.clientX;
          this.directDragStartY = e.clientY;
          this.directDragMoved = false;
          const [x, y] = this.toNormalized(e.clientX, e.clientY);
          this.cursorX = x;
          this.cursorY = y;
          this.transport.onHaptic?.("longpress");
          this.transport.onTouchFeedback?.("drag-start", x, y);
          this.transport.sendMotion(x, y);
          this.transport.sendButton(true, MOUSE_BUTTONS[0]);
          return;
        }
        this.nativeTouchDownAt = now;
        this.nativeTouchMoved = false;
        this.nativeTouchMaxFingers = 1;
      } else {
        this.nativeTouchMaxFingers = Math.max(this.nativeTouchMaxFingers, this.touches.size);
        this.lastDirectTap = null;
      }
      const slot = this.allocTouchSlot(e.pointerId);
      if (slot !== null) {
        const [x, y] = this.toNormalized(e.clientX, e.clientY);
        this.cursorX = x;
        this.cursorY = y;
        const dtMs = this.touchSlots.size === 1 ? 0 : this.nextDt(this.lastTouchAt, now, 255);
        this.lastTouchAt = now;
        this.transport.sendTouch!(TOUCH_PHASE.DOWN, slot, x, y, dtMs);
      }
      return;
    }

    if (this.touches.size >= 2) {
      this.startMultiTouch(now);
      return;
    }

    this.singleTouchMoved = false;
    this.multiTouchDownAt = 0;
    this.multiTouchMaxFingers = 1;
    this.multiTouchMoved = false;

    if (useTrackpad) {
      // Double-tap-and-hold within 340ms engages drag mode with the left button held.
      if (now - this.lastTapAt < TRACKPAD_DOUBLE_TAP_MS) {
        this.lastTapAt = -Infinity;
        this.trackpadDragging = true;
        this.trackpadDragStartedAt = now;
        this.trackpadDragStartX = e.clientX;
        this.trackpadDragStartY = e.clientY;
        this.trackpadDragMoved = false;
        this.transport.sendMotion(this.cursorX, this.cursorY);
        this.transport.sendButton(true, MOUSE_BUTTONS[0]);
        this.transport.onHaptic?.("longpress");
        this.transport.onTouchFeedback?.("drag-start", this.cursorX, this.cursorY);
      }
      this.transport.onVirtualCursor?.(this.cursorX, this.cursorY, true);
      return;
    }

    // Direct touch mode: move cursor to tap location; double-tap-and-hold grabs immediately,
    // while a single 220ms hold promotes to drag selection and quick swipes coast via inertia.
    this.clearDirectTimer();
    this.directScrolling = false;
    this.directDragging = false;
    const [x, y] = this.toNormalized(e.clientX, e.clientY);
    this.cursorX = x;
    this.cursorY = y;
    this.transport.sendMotion(x, y);

    if (
      this.lastDirectTap &&
      now - this.lastDirectTap.at < 260 &&
      Math.hypot(e.clientX - this.lastDirectTap.x, e.clientY - this.lastDirectTap.y) < 28
    ) {
      this.lastDirectTap = null;
      this.directDragging = true;
      this.directButtonDown = true;
      this.directDragFromDoubleTap = true;
      this.directDragStartedAt = now;
      this.directDragStartX = e.clientX;
      this.directDragStartY = e.clientY;
      this.directDragMoved = false;
      this.transport.onHaptic?.("longpress");
      this.transport.onTouchFeedback?.("drag-start", this.cursorX, this.cursorY);
      this.transport.sendButton(true, MOUSE_BUTTONS[0]);
      return;
    }

    this.directLongPressTimer = setTimeout(() => {
      this.directLongPressTimer = null;
      if (this.touches.size !== 1 || this.directScrolling || this.singleTouchMoved) return;
      this.directDragging = true;
      this.directButtonDown = true;
      this.directDragFromDoubleTap = false;
      this.transport.onHaptic?.("longpress");
      this.transport.onTouchFeedback?.("drag-start", this.cursorX, this.cursorY);
      this.transport.sendMotion(this.cursorX, this.cursorY);
      this.transport.sendButton(true, MOUSE_BUTTONS[0]);
    }, DIRECT_HOLD_MS);
  }

  handlePointerMove(e: {
    pointerId: number;
    pointerType: string;
    clientX: number;
    clientY: number;
    now?: number;
    forceTrackpad?: boolean;
  }): void {
    const now = e.now ?? performance.now();
    if (e.pointerType !== "touch") {
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      this.transport.sendMotion(x, y);
      return;
    }

    const tp = this.touches.get(e.pointerId);
    if (!tp) return;
    const dx = e.clientX - tp.lastX;
    const dy = e.clientY - tp.lastY;
    const dt = Math.max(1, now - tp.lastT);
    tp.x = e.clientX;
    tp.y = e.clientY;
    tp.lastX = e.clientX;
    tp.lastY = e.clientY;
    tp.lastT = now;

    if (this.touches.size >= 2 && this.gesture) {
      this.moveMultiTouch(now, dt);
      return;
    }

    const slot = this.touchSlots.get(e.pointerId);
    if (slot !== undefined && !e.forceTrackpad && this.mode === "direct" && this.transport.sendTouch) {
      if (Math.hypot(tp.x - tp.startX, tp.y - tp.startY) >= NATIVE_TAP_SLOP) {
        this.nativeTouchMoved = true;
      }
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      const dtMs = this.nextDt(this.lastTouchAt, now, 255);
      this.lastTouchAt = now;
      this.transport.sendTouch(TOUCH_PHASE.MOTION, slot, x, y, dtMs);
      return;
    }

    const useTrackpad = Boolean(e.forceTrackpad || this.mode === "trackpad");
    const totalTravel = Math.hypot(tp.x - tp.startX, tp.y - tp.startY);
    const tapSlop = useTrackpad ? TRACKPAD_TAP_SLOP : DIRECT_HOLD_SLOP;
    if (totalTravel >= tapSlop && !this.singleTouchMoved) {
      this.singleTouchMoved = true;
    }

    if (useTrackpad) {
      this.applyTrackpadDelta(dx, dy, dt);
      if (this.trackpadDragging) {
        if (Math.hypot(e.clientX - this.trackpadDragStartX, e.clientY - this.trackpadDragStartY) >= DOUBLE_TAP_MOVE_SLOP) {
          this.trackpadDragMoved = true;
        }
        this.transport.onTouchFeedback?.("drag-move", this.cursorX, this.cursorY);
      }
      return;
    }

    if (this.directDragging && this.directButtonDown) {
      if (this.directDragPointerId !== null && this.directDragPointerId !== e.pointerId) return;
      if (Math.hypot(e.clientX - this.directDragStartX, e.clientY - this.directDragStartY) >= DOUBLE_TAP_MOVE_SLOP) {
        this.directDragMoved = true;
      }
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      this.transport.onTouchFeedback?.("drag-move", x, y);
      this.transport.sendMotion(x, y);
      return;
    }

    if (!this.directScrolling && totalTravel >= DIRECT_HOLD_SLOP) {
      this.clearDirectTimer();
      this.directScrolling = true;
      this.resolveAxisLock(tp.x - tp.startX, tp.y - tp.startY);
      this.emitTouchScroll(dx, dy, now);
      return;
    }

    if (this.directScrolling) {
      this.emitTouchScroll(dx, dy, now);
    }
  }

  handlePointerUp(e: {
    pointerId: number;
    pointerType: string;
    button: number;
    clientX: number;
    clientY: number;
    cancelled?: boolean;
    now?: number;
    forceTrackpad?: boolean;
  }): void {
    const now = e.now ?? performance.now();
    if (e.pointerType !== "touch") {
      const code = MOUSE_BUTTONS[e.button];
      if (code) this.transport.sendButton(false, code);
      return;
    }

    const tp = this.touches.get(e.pointerId);
    this.touches.delete(e.pointerId);

    const slot = this.touchSlots.get(e.pointerId);
    if (slot !== undefined && !e.forceTrackpad && this.transport.sendTouch) {
      this.touchSlots.delete(e.pointerId);
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      const dtMs = this.nextDt(this.lastTouchAt, now, 255);
      this.lastTouchAt = this.touchSlots.size > 0 ? now : 0;
      this.transport.sendTouch(e.cancelled ? TOUCH_PHASE.CANCEL : TOUCH_PHASE.UP, slot, x, y, dtMs);
      if (this.touches.size === 0) {
        if (
          !e.cancelled &&
          this.nativeTouchMaxFingers === 1 &&
          !this.nativeTouchMoved &&
          now - this.nativeTouchDownAt < NATIVE_TAP_MAX_MS
        ) {
          this.lastDirectTap = { at: now, x: e.clientX, y: e.clientY };
          this.transport.onTouchTap?.(x, y, { tapCount: 1, now });
        } else {
          this.lastDirectTap = null;
        }
        this.nativeTouchDownAt = 0;
        this.nativeTouchMoved = false;
        this.nativeTouchMaxFingers = 0;
        this.multiTouchDownAt = 0;
        this.multiTouchMaxFingers = 0;
        this.multiTouchMoved = false;
        this.threeFingerMoved = false;
      }
      return;
    }

    if (this.gesture) {
      const pendingThreeFingerTap =
        !e.cancelled &&
        this.multiTouchMaxFingers === 3 &&
        !this.threeFingerMoved &&
        now - this.multiTouchDownAt < THREE_FINGER_TAP_MAX_MS;
      if (this.touches.size >= 2) {
        if (pendingThreeFingerTap) {
          // Cancel the 3-finger swipe cleanly and wait for remaining fingers to lift.
          this.cancelGesture(true);
          return;
        }
        this.startMultiTouch(now);
        return;
      }
      const wasTwoFingerTap =
        !e.cancelled &&
        this.multiTouchMaxFingers === 2 &&
        !this.multiTouchMoved &&
        now - this.multiTouchDownAt < 260;
      const wasScroll = this.gesture.kind === "scroll";
      this.cancelGesture(Boolean(e.cancelled) || pendingThreeFingerTap);
      if (wasTwoFingerTap) {
        this.transport.onHaptic?.("tap");
        this.transport.sendButton(true, MOUSE_BUTTONS[2]);
        this.transport.sendButton(false, MOUSE_BUTTONS[2]);
      } else if (wasScroll && this.touches.size === 0) {
        this.finishTouchScroll(now);
      }
      if (this.touches.size === 0) {
        if (pendingThreeFingerTap) {
          this.transport.onHaptic?.("tap");
          this.transport.onThreeFingerTap?.();
        }
        this.multiTouchDownAt = 0;
        this.multiTouchMaxFingers = 0;
        this.multiTouchMoved = false;
        this.threeFingerMoved = false;
      }
      return;
    }

    // Remaining fingers lifting after a multi-touch gesture (e.g., 3-finger tap completion).
    if (this.multiTouchMaxFingers >= 2) {
      if (this.touches.size === 0) {
        const wasThreeFingerTap =
          !e.cancelled &&
          this.multiTouchMaxFingers === 3 &&
          !this.threeFingerMoved &&
          now - this.multiTouchDownAt < THREE_FINGER_TAP_MAX_MS;
        this.multiTouchDownAt = 0;
        this.multiTouchMaxFingers = 0;
        this.multiTouchMoved = false;
        this.threeFingerMoved = false;
        if (wasThreeFingerTap) {
          this.transport.onHaptic?.("tap");
          this.transport.onThreeFingerTap?.();
        }
      }
      return;
    }

    if (this.trackpadDragging) {
      const wasQuickDoubleTap =
        !e.cancelled &&
        !this.trackpadDragMoved &&
        now - this.trackpadDragStartedAt < DOUBLE_TAP_QUICK_MS;
      this.trackpadDragging = false;
      this.trackpadDragMoved = false;
      this.transport.onTouchFeedback?.("drag-end", this.cursorX, this.cursorY);
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
      if (wasQuickDoubleTap) {
        this.transport.onTouchTap?.(this.cursorX, this.cursorY, { tapCount: 2, now });
      }
      return;
    }

    const useTrackpad = e.forceTrackpad || this.mode === "trackpad";
    if (useTrackpad) {
      if (!e.cancelled && !this.singleTouchMoved && this.multiTouchMaxFingers <= 1 && tp) {
        this.lastTapAt = now;
        this.transport.onHaptic?.("tap");
        this.transport.sendMotion(this.cursorX, this.cursorY);
        this.transport.sendButton(true, MOUSE_BUTTONS[0]);
        this.transport.sendButton(false, MOUSE_BUTTONS[0]);
        this.transport.onTouchTap?.(this.cursorX, this.cursorY, { tapCount: 1, now });
      }
      return;
    }

    // Direct touch mode: handle drag release, scroll end (+ inertia), or crisp tap click.
    this.clearDirectTimer();
    if (this.directDragging || this.directButtonDown) {
      if (this.directDragPointerId !== null && this.directDragPointerId !== e.pointerId && this.touches.size > 0) {
        return;
      }
      const wasQuickDoubleTap =
        !e.cancelled &&
        this.directDragFromDoubleTap &&
        !this.directDragMoved &&
        now - this.directDragStartedAt < DOUBLE_TAP_QUICK_MS;
      this.directDragPointerId = null;
      this.directDragging = false;
      this.directButtonDown = false;
      this.directDragFromDoubleTap = false;
      this.directDragMoved = false;
      this.transport.onTouchFeedback?.("drag-end", this.cursorX, this.cursorY);
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
      if (wasQuickDoubleTap) {
        this.transport.onTouchTap?.(this.cursorX, this.cursorY, { tapCount: 2, now });
      }
      return;
    }
    if (this.directScrolling) {
      this.directScrolling = false;
      this.finishTouchScroll(now);
      return;
    }
    if (!e.cancelled && !this.singleTouchMoved && this.multiTouchMaxFingers <= 1) {
      const [x, y] = this.toNormalized(e.clientX, e.clientY);
      this.cursorX = x;
      this.cursorY = y;
      this.lastDirectTap = { at: now, x: e.clientX, y: e.clientY };
      this.transport.onHaptic?.("tap");
      this.transport.onTouchFeedback?.("tap", x, y);
      this.transport.sendMotion(x, y);
      this.transport.sendButton(true, MOUSE_BUTTONS[0]);
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
      this.transport.onTouchTap?.(x, y, { tapCount: 1, now });
    }
  }

  handleWheel(event: {
    deltaX: number;
    deltaY: number;
    deltaMode: number;
    ctrlKey: boolean;
    wheelDeltaX?: number;
    wheelDeltaY?: number;
  }): void {
    if (event.ctrlKey && !this.heldKeys.has(EVDEV_KEYS.ControlLeft!) && !this.heldKeys.has(EVDEV_KEYS.ControlRight!)) {
      this.stepWheelGesture(INPUT_OP.PINCH, 2, (g) => {
        g.scale *= Math.exp(-event.deltaY / 100);
        this.transport.sendPinch(GESTURE_PHASE.UPDATE, 2, g.scale, 0, 0, 0);
      });
      return;
    }

    const wy = event.wheelDeltaY ?? 0;
    const wx = event.wheelDeltaX ?? 0;
    const notched =
      event.deltaMode !== 0 ||
      (((wy && wy % 120 === 0) || (wx && wx % 120 === 0)) &&
        Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) >= 40);

    if (this.swipeWheelMode && !notched) {
      this.stepWheelGesture(INPUT_OP.SWIPE, 3, () => {
        this.transport.sendSwipe(GESTURE_PHASE.UPDATE, 3, -event.deltaX, -event.deltaY);
      });
      return;
    }

    if (notched) {
      const perNotch = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : null;
      const dx = perNotch ? event.deltaX / perNotch : -wx / 120;
      const dy = perNotch ? event.deltaY / perNotch : -wy / 120;
      this.transport.sendScroll(true, dx, dy);
    } else {
      this.transport.sendScroll(false, event.deltaX, event.deltaY);
    }
  }

  handleSafariGesture(kind: "start" | "change" | "end", scale: number, rotation: number): void {
    if (kind === "start") {
      this.safariAngle = 0;
      this.transport.sendPinch(GESTURE_PHASE.BEGIN, 2);
    } else if (kind === "change") {
      this.transport.sendPinch(GESTURE_PHASE.UPDATE, 2, scale, rotation - this.safariAngle, 0, 0);
      this.safariAngle = rotation;
    } else {
      this.transport.sendPinch(GESTURE_PHASE.END, 2);
    }
  }

  handleKeyEvent(codeName: string, pressed: boolean, repeat: boolean): boolean {
    const code = EVDEV_KEYS[codeName];
    if (!code) return false;
    if (pressed && repeat) return true;
    const isMetaKey = code === EVDEV_KEYS.MetaLeft || code === EVDEV_KEYS.MetaRight;
    if (pressed) {
      this.heldKeys.add(code);
      if (
        !isMetaKey &&
        (this.heldKeys.has(EVDEV_KEYS.MetaLeft!) || this.heldKeys.has(EVDEV_KEYS.MetaRight!))
      ) {
        this.metaHeldKeys.add(code);
      }
    } else {
      this.heldKeys.delete(code);
      this.metaHeldKeys.delete(code);
      if (isMetaKey) {
        // macOS browsers swallow keyup events for non-modifier keys pressed while Meta is held.
        for (const held of this.metaHeldKeys) {
          if (this.heldKeys.delete(held)) {
            this.transport.sendKey(false, held);
          }
        }
        this.metaHeldKeys.clear();
      }
    }
    this.transport.sendKey(pressed, code);
    return true;
  }

  private stepWheelGesture(
    type: typeof INPUT_OP.SWIPE | typeof INPUT_OP.PINCH,
    fingers: number,
    step: (g: NonNullable<PointerInputController["wheelGesture"]>) => void,
  ): void {
    if (this.wheelGesture && this.wheelGesture.type !== type) this.endWheelGesture();
    if (!this.wheelGesture) {
      this.wheelGesture = {
        type,
        fingers,
        scale: 1,
        timer: setTimeout(() => this.endWheelGesture(), 150),
      };
      if (type === INPUT_OP.PINCH) this.transport.sendPinch(GESTURE_PHASE.BEGIN, fingers);
      else this.transport.sendSwipe(GESTURE_PHASE.BEGIN, fingers);
    }
    step(this.wheelGesture);
    clearTimeout(this.wheelGesture.timer);
    this.wheelGesture.timer = setTimeout(() => this.endWheelGesture(), 150);
  }

  private endWheelGesture(): void {
    if (!this.wheelGesture) return;
    const g = this.wheelGesture;
    clearTimeout(g.timer);
    this.wheelGesture = null;
    if (g.type === INPUT_OP.PINCH) this.transport.sendPinch(GESTURE_PHASE.END, g.fingers);
    else this.transport.sendSwipe(GESTURE_PHASE.END, g.fingers);
  }

  private cancelTouches(): void {
    this.cancelNativeTouches(performance.now());
    this.finishTouchScroll();
    this.clearDirectTimer();
    this.directScrolling = false;
    this.directDragging = false;
    this.directDragPointerId = null;
    this.directDragFromDoubleTap = false;
    this.directDragMoved = false;
    this.trackpadDragMoved = false;
    this.lastDirectTap = null;
    this.nativeTouchDownAt = 0;
    this.nativeTouchMoved = false;
    this.nativeTouchMaxFingers = 0;
    this.multiTouchDownAt = 0;
    this.multiTouchMaxFingers = 0;
    this.multiTouchMoved = false;
    this.threeFingerMoved = false;
    this.touches.clear();
    if (this.directButtonDown) {
      this.directButtonDown = false;
      this.transport.onTouchFeedback?.("drag-end", this.cursorX, this.cursorY);
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
    }
    if (this.trackpadDragging) {
      this.trackpadDragging = false;
      this.transport.sendButton(false, MOUSE_BUTTONS[0]);
    }
    this.cancelGesture(true);
  }

  releaseAll(): void {
    this.heldKeys.clear();
    this.metaHeldKeys.clear();
    this.cancelTouches();
    this.endWheelGesture();
    this.transport.sendRelease();
  }
}
