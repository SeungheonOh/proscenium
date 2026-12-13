import type { LayoutBox } from "./layout.js";
import type { WireEvent, WireValue } from "./protocol.js";

export type Modifier = "shift" | "control" | "alt" | "logo";

/** A rendered node, as refs and event targets see it. */
export interface StageElement {
  readonly id: number;
  readonly type: string;
  /** Its box in its parent's space once a <Box> laid it out, else null. */
  readonly layout: LayoutBox | null;
}

/** Pointer events bubble from the node under the pointer through its ancestors, as in the DOM. */
export interface StageBubblingEvent {
  /** The node the event happened on. */
  target: StageElement;
  /** The node whose handler is running. */
  currentTarget: StageElement;
  /** Keep the event from reaching the ancestors of the current node. */
  stopPropagation(): void;
}

/** Pointer position in every space a handler may need. */
export interface StagePointerEvent extends StageBubblingEvent {
  /** Pick ID of a mesh in a programmable viewport, when supplied. */
  objectId?: number;
  /** Output under the pointer and the position in its logical pixels. */
  output: string;
  screenX: number;
  screenY: number;
  /** Position in world space, through that output's camera. */
  worldX: number;
  worldY: number;
  /** Position in the target node's parent space: add to its x/y when dragging. */
  x: number;
  y: number;
  /** Position in the target node's own space. */
  localX: number;
  localY: number;
  modifiers: Modifier[];
  /** Linux input button code (272 left, 273 right, 274 middle). */
  button?: number;
  /** Multi-click sequence on pointerdown: 1 for single, 2 for double, 3 for triple. */
  clickCount?: number;
  /** For bindings: the window under the pointer, if any. */
  window?: number | null;
  /** For pointerenter and pointerleave: the node the pointer came from or went to. */
  relatedTarget?: StageElement | null;
  /** For pointerenter and pointerleave: the pointer was warped there, not moved by the user. */
  warped?: boolean;
  /** For <Instances>: index of the hit instance under the pointer, or -1 if in a gap. */
  instance?: number;
}

export interface StageWheelEvent extends StagePointerEvent {
  orientation: "vertical" | "horizontal";
  delta: number;
  discrete: number;
  source: "wheel" | "finger" | "continuous" | "wheel-tilt";
}

/** A progress binding picked a stop on release. Both values are normalized. */
export interface StageSnapEvent {
  /** Progress at the instant the user let go. */
  value: number;
  /** Stop selected by the compositor, before the transition runs. */
  destination: number;
}

export interface StageGestureEvent extends Partial<StagePointerEvent> {
  fingers: number;
  /** Movement since the previous update, in logical pixels. */
  dx: number;
  dy: number;
  /** Pinch scale relative to the gesture start, and rotation in degrees. */
  scale: number;
  rotation: number;
  cancelled: boolean;
}

export interface StageRequestEvent extends Partial<StagePointerEvent> {
  /** Requested state for fullscreen/maximize/minimize requests. */
  value?: boolean;
  /** xdg_toplevel resize edges for resize requests. */
  edges?: number;
}

/** Input `useInput` heard, on its way to its target as ever. */
export interface StageInputEvent {
  kind: "key" | "button" | "wheel" | "gesture";
  /** For a key, its keysym name, e.g. "Return". */
  key?: string;
  /** For a button, its Linux input code (272 left, 273 right, 274 middle). */
  button?: number;
}

/** A key `useKeyboardGrab` took: pressed, repeated while held, or released. */
export interface StageKeyEvent {
  /** Its keysym's name with the modifiers applied, e.g. "Return", "a", "A", "question". */
  key: string;
  /** What it types, e.g. "a"; empty for keys that type nothing. */
  text: string;
  /** Evdev key code, the same whatever the layout. */
  code: number;
  pressed: boolean;
  /** A press the compositor repeats while the key is held. */
  repeat: boolean;
  modifiers: Modifier[];
}

/** Position a native drag left a node at, in its parent space. */
export interface StageDragEvent {
  x: number;
  y: number;
  /**
   * Where the pointer took hold of the node, from its (x, y), in its parent
   * space: the pointer is at (x + grabX, y + grabY) throughout the drag.
   */
  grabX?: number;
  grabY?: number;
}

/**
 * Box a native resize left a window with, in its parent space; for a
 * `resizable="request"` window, the box the pointer asks for.
 */
export interface StageResizeEvent extends StageDragEvent {
  width: number;
  height: number;
  /** The edges dragged, as xdg_toplevel numbers them: top 1, bottom 2, left 4, right 8. */
  edges?: number;
}

/** An image's natural size once decoded. */
export interface StageLoadEvent {
  width: number;
  height: number;
}

/** Text size and, with "typography", the first baseline in logical pixels from the top. */
export interface StageMeasureEvent extends StageLoadEvent {
  baseline?: number;
}

/** Animation clock in seconds at the last visible GPU submission. */
export interface StageFrameEvent {
  time: number;
}

export interface StageErrorEvent {
  message: string;
}

export type StageEvent = StagePointerEvent | StageWheelEvent | StageGestureEvent | StageRequestEvent
  | StageDragEvent | StageResizeEvent | StageMeasureEvent | StageLoadEvent | StageErrorEvent | StageSnapEvent | StageFrameEvent;

/** Convert a wire event's kebab-case fields into a handler argument. */
export function toStageEvent(message: WireEvent): StageEvent {
  const event: Record<string, WireValue> = {};
  for (const [key, value] of Object.entries(message)) {
    if (key === "type" || key === "node" || key === "name") continue;
    event[key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] = value;
  }
  return event as unknown as StageEvent;
}
