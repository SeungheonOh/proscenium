export { Background, Box, Camera, GestureBinding, Group, Image, Instances, Mirror, PointerBinding, Rect,
  Preload, Reserve, Screen, Shortcut, Spacer, Text, WheelBinding, Window } from "./components.js";
export { useCamera, useClipboard, useCompositorInstance, useFeature, useFocusedWindow, useIdle, useIdleInhibit, useIdleInhibited, useInput,
  useKeyboardGrab, useModifiers, useOutputs, usePeers, useRemote, useSessionLock, useSessionLocked,
  usePersistentReducer, usePersistentState, useShares, useWindow, useWindowIds, useWindows } from "./hooks.js";
export { decay, ease, instant, spring, tween } from "./motion.js";
export { matrix3d, perspective, rotate, rotate3d, rotateX, rotateY, rotateZ, scale, skew, translate,
  translateZ } from "./transform.js";
export type { Transform, TransformFunction } from "./transform.js";
export type { AnimatableValues, Animation, AnimationTiming, Keyframes } from "./animation.js";
export { columns, dwindle, grid, inset, masterStack } from "./layouts.js";
export type { Area, ColumnOptions, GapOptions, MasterOptions, Placement } from "./layouts.js";
export { backdropBlur, boxPaint, boxShadow, dimFilter, effectShader, filterShader, paintShader,
  planePaint } from "./shader.js";
export type { Bound, BoundForm, EffectDefinition, FilterDefinition, PaintDefinition,
  Region, Shader, ShaderStage, Shading, Sides, UniformComponent, UniformValue } from "./shader.js";
export { Web } from "./web.js";
export { webBaseCss } from "./html.js";
export type { WebProps } from "./web.js";
export type { CubicBezier, DecayOptions, Easing, EasingFunction, Motion, SpringOptions,
  TweenOptions } from "./motion.js";
export type { Color } from "./color.js";
export { displayP3, mixColor, oklab, oklch, toneMap } from "./color-space.js";
export type { ColorSpace } from "./color-space.js";
export { linearBlend, sourceColor } from "./color-shader.js";
export { linearGradient, meshGradient, radialGradient } from "./gradient.js";
export type { GradientOptions, GradientStop, LinearOptions, RadialOptions } from "./gradient.js";
export { elevation, material } from "./material.js";
export type { Material, MaterialOptions } from "./material.js";
export { lens, reflection, spillLight } from "./optics.js";
export type { LensOptions } from "./optics.js";
export { encodeInstances, packInstances } from "./props.js";
export type { AnimatedValues, BackgroundProps, BindingAction, Border, BoxProps, CameraProps, Cursor,
  DragProps, ElementProps, GestureBindingProps, Grid, GroupProps, ImageProps, InstanceItem,
  InstancesProps, MirrorProps, ModifierName, Paint,
  PaintValues, PointerBindingProps, RectProps, ReserveProps, ScreenProps, Shadow, ShaderProps,
  ShapeProps, ShortcutProps, SnapOptions, Style, TextContent, TextProps, Transition,
  WheelBindingProps, WindowProps } from "./props.js";
export type { Dimension, FlexContainerProps, FlexItemProps, LayoutBox } from "./layout.js";
export type { Modifier, StageBubblingEvent, StageDragEvent, StageElement,
  StageErrorEvent, StageEvent, StageFrameEvent, StageGestureEvent, StageInputEvent, StageKeyEvent, StageLoadEvent,
  StageMeasureEvent,
  StagePointerEvent, StageRequestEvent, StageResizeEvent, StageSnapEvent,
  StageWheelEvent } from "./events.js";
export type { CameraInfo, OutputInfo, OutputMode, PeerInfo, Rectangle, RemoteViewerInfo, ShareInfo, WindowInfo } from "./store.js";
import type { CameraInfo } from "./store.js";
export type { CameraMove, InputSettings, RemoteIdentity, ScrollSettings, Screenshot, ShareSource } from "./session.js";
export type { Feature, InjectedPointer, OutputConfig, OutputTransform, RemotePosture, RemoteTouchMode } from "./protocol.js";
export { encodePng } from "./png.js";
import type { Motion } from "./motion.js";
import { currentSession, type CameraMove, type InputSettings, type Screenshot, type ShareSource } from "./session.js";
import type { Feature, InjectedPointer, OutputConfig } from "./protocol.js";

/** Copy TEXT to the clipboard without subscribing to clipboard history. */
export function copyToClipboard(text: string): void {
  currentSession().copy(text);
}

/** Give keyboard focus to WINDOW on the first seat, or clear it with null. */
export function focus(window: number | null): void {
  currentSession().focus(window);
}

/** Ask WINDOW's client to close. */
export function close(window: number): void {
  currentSession().close(window);
}

/**
 * Keep the frame WINDOW shows now under whatever its client draws next, which
 * fades in over SECONDS. For a client about to change its whole look at once,
 * as a terminal does when told its colors: call this, then tell the client.
 */
export function crossfade(window: number, seconds: number): void {
  currentSession().crossfade(window, seconds);
}

/** Answer screen-sharing request ID with what to share. */
export function acceptShare(id: number, source: ShareSource): void {
  currentSession().acceptShare(id, source);
}

/** Decline screen-sharing request ID, or stop that share. */
export function cancelShare(id: number): void {
  currentSession().cancelShare(id);
}

/** Capture a window, or an output or a region of it (the first output by default). */
export function screenshot(source?: ShareSource): Promise<Screenshot> {
  return currentSession().screenshot(source);
}

/** Start a Wayland client of this compositor; a string runs through /bin/sh. */
export function launch(command: string | readonly string[]): void {
  currentSession().launch(command);
}

/**
 * Where OUTPUT's camera (or the first output's) is headed now, without
 * subscribing: for event handlers that need it once, e.g. to fly from it.
 */
export function getCamera(output?: string): CameraInfo | undefined {
  return currentSession().store.camera(output);
}

/** Move a camera (every output's, unless OUTPUT is given), always, even to where it already was. */
export function moveCamera(move: CameraMove, options?: { output?: string; transition?: Motion }): void {
  currentSession().moveCamera(move, options);
}

/** Put DATA on the clipboard as MIME, e.g. a screenshot's PNG as "image/png". */
export function copyData(mime: string, data: Uint8Array): Promise<void> {
  return currentSession().copyData(mime, data);
}

/**
 * Power OUTPUT, or every output when undefined, off or on, as DPMS turns a
 * panel off: its size and place stay, so nothing lays out anew, and it draws
 * nothing until it is on. With `wakeOnInput` (the default) any key, pointer
 * motion, click, wheel, touch or gesture powers the outputs on in the
 * compositor, a frame later, and still goes where it would have gone.
 * `useOutputs()` reports `power`. Returns false where the compositor lacks
 * "output-power", and then does nothing.
 */
export function setOutputPower(output: string | undefined, on: boolean,
                               options: { wakeOnInput?: boolean } = {}): boolean {
  return currentSession().setOutputPower(output, on, options.wakeOnInput ?? true);
}

/** Apply layout, mode, scale, transform, or enabled changes across one or more outputs. */
export function configureOutputs(configs: readonly OutputConfig[]): boolean {
  return currentSession().configureOutputs(configs);
}

/** Apply configuration changes to a single output. */
export function configureOutput(config: OutputConfig): boolean {
  return currentSession().configureOutput(config);
}

/**
 * Move the pointer to (X, Y) on OUTPUT, in its logical pixels, or to the
 * middle of WINDOW where it is headed (unless the pointer is in its box
 * already). What the pointer is over now is entered and left as after motion,
 * the events marked `warped`, but hears no pointermove: a warp is not the
 * user moving the mouse.
 */
export function warpPointer(window: number): void;
export function warpPointer(output: string, x: number, y: number): void;
export function warpPointer(target: string | number, x?: number, y?: number): void {
  if (typeof target === "number") currentSession().warpToWindow(target);
  else currentSession().warpPointer(target, x ?? 0, y ?? 0);
}

/** Lock or unlock the session, outside React; see `useSessionLock`. */
export function setSessionLocked(locked: boolean): void {
  currentSession().setLocked(locked);
}

/**
 * Press and release the key of CHORD ("Ctrl+V", "Shift+Insert") in the focused
 * window, or WINDOW: e.g. to paste where the keyboard was after a popup closes. Resolves false where it could not be sent.
 */
export function sendKeys(chord: string, window?: number): Promise<boolean> {
  return currentSession().sendKeys(chord, window);
}

/** Whether the compositor connected to can do FEATURE; false before it welcomes the director. */
export function hasFeature(feature: Feature): boolean {
  return currentSession().store.hasFeature(feature);
}

/**
 * Change how input behaves: key repeat, hiding the cursor while typing,
 * touchpad scrolling and clicking, Num Lock. Each setting given replaces what
 * was set before; the rest keep theirs, by default what they are without a world.
 */
export function setInput(settings: InputSettings): void {
  currentSession().setInput(settings);
}

/**
 * Pointer EVENTS straight to WINDOW, wherever it shows or not and wherever the
 * pointer is, as an agent at the computer sends them: the window's surface
 * under each point gets them, a press focuses the window, and the pointer goes
 * back to what it is over after. The window keeps drawing a while, shown or
 * not; no events just does that, e.g. after typing into it.
 */
export function injectPointer(window: number, events: readonly InjectedPointer[]): void {
  currentSession().injectPointer(window, events);
}
