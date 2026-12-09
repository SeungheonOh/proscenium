# Hooks, Actions & Events (`proscenium`)

## React Hooks

All hooks subscribe selectively via per-topic stores so unrelated compositor events do not re-render unaffected components.

| Signature | Topic / Return | Behavior |
| --- | --- | --- |
| `useWindows(): readonly WindowInfo[]` | `"windows"` | Mapped windows in creation order |
| `useWindowIds(): readonly number[]` | `"windows"` | Array identity changes only when windows map or unmap |
| `useWindow(id: number): WindowInfo \| undefined` | `"windows"` | Metadata for one window ID |
| `useOutputs(): readonly OutputInfo[]` | `"outputs"` | Connected outputs ordered left-to-right with `workArea`, modes, scale, transform, and power |
| `useCamera(output?: string): CameraInfo \| undefined` | `"camera"` | Current camera target (`x`, `y`, `zoom`, `rotation`) for `output` or first output |
| `useClipboard(): { history: readonly string[]; copy(text: string): void; clear(): void }` | `"clipboard"` | In-memory session clipboard history, newest first |
| `useShares(): readonly ShareInfo[]` | `"shares"` | Pending ScreenCast requests (`source: null`) and active shares |
| `usePeers(): readonly PeerInfo[]` | `"peers"` | Connected collaborative remote viewers and live cursor state |
| `useRemote(): RemoteViewerInfo` | `"remote"` | Active remote viewer's posture, touch mode, and soft-keyboard height |
| `useIdle(seconds: number): boolean` | `"idle"` | Registers threshold watch in compositor; `true` after `seconds` without seat input while uninhibited |
| `useIdleInhibit(active: boolean): void` | — | Holds compositor idle inhibitor while `active` is `true` (requires `"idle-inhibit"`) |
| `useIdleInhibited(): boolean` | `"idleInhibited"` | `true` while any shown client surface holds an idle inhibitor |
| `useFeature(feature: Feature): boolean` | `"features"` | Runtime capability check against compositor's `welcome.features` |
| `useSessionLock(locked: boolean \| undefined): void` | — | Locks or unlocks session before scene commit; `undefined` and unmount leave lock untouched |
| `useSessionLocked(): boolean` | `"locked"` | Current compositor session lock state |
| `useFocusedWindow(seat?: string): number \| null` | `"focus"` | Focused window ID on `seat` (default `"seat0"`) |
| `useCompositorInstance(): string \| null` | `"features"` | Compositor process UUID; resets when compositor restarts (`null` before welcome) |
| `useModifiers(seat?: string): readonly Modifier[]` | `"modifiers"` | Currently held modifiers on `seat` |
| `usePersistentState<T>(key: string, initial: T \| (() => T))` | persistent store | Serializable state saved in `$XDG_STATE_HOME/proscenium/<stage>.json` across hot reloads and restarts |
| `usePersistentReducer<S, A>(key, reducer, initial)` | persistent store | Reducer variant of `usePersistentState` |
| `useInput(handler \| null \| undefined): void` | — | Passively observes all key, button, wheel, and gesture starts (`StageInputEvent`) |
| `useKeyboardGrab(handler \| null \| undefined): void` | — | Grabs non-shortcut key events (`StageKeyEvent`) while active; latest mounted grab wins |

## Store Data Types

```ts
export interface WindowInfo {
  readonly id: number;
  readonly title: string;
  readonly appId: string;
  readonly mapped: boolean;
  readonly width: number;
  readonly height: number;
  readonly parent: number | null;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly pid: number;
  readonly xwayland: boolean;
}

export interface Rectangle { readonly x: number; readonly y: number; readonly width: number; readonly height: number; }
export interface OutputMode { readonly width: number; readonly height: number; readonly refresh: number; readonly preferred: boolean; }
export type OutputTransform = "normal" | "90" | "180" | "270" | "flipped" | "flipped-90" | "flipped-180" | "flipped-270";

export interface OutputInfo {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly workArea: Rectangle;
  readonly power: boolean;
  readonly enabled: boolean;
  readonly refresh: number; // mHz, e.g. 60000
  readonly transform: OutputTransform;
  readonly make: string;
  readonly model: string;
  readonly serial: string;
  readonly description: string;
  readonly physicalWidth: number;
  readonly physicalHeight: number;
  readonly currentMode: { readonly width: number; readonly height: number; readonly refresh: number };
  readonly modes: readonly OutputMode[];
}

export interface CameraInfo {
  readonly output: string;
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly rotation: number; // degrees
}

export type RemotePosture = "desktop" | "mobile-cover" | "mobile-unfolded" | "fold-tabletop" | "fold-book";
export type RemoteTouchMode = "direct" | "trackpad";

export type Feature =
  | "resize-border" | "exit-transition" | "set-input" | "idle" | "warp-window"
  | "window-pid" | "key-codes" | "session-lock" | "send-keys" | "idle-inhibit"
  | "output-power" | "output-config" | "image-preload" | "scroll-settings" | "frame-fit";
```

## Imperative Actions

| Signature | Behavior |
| --- | --- |
| `focus(window: number \| null): void` | Focuses `window` on primary seat, or clears focus |
| `close(window: number): void` | Sends polite close request (`xdg_toplevel.close` / `WM_DELETE_WINDOW`) |
| `crossfade(window: number, seconds: number): void` | Holds current buffer under client's next commit and fades over `seconds` (`0 < seconds <= 10`) |
| `launch(command: string \| readonly string[]): void` | Starts a client inheriting compositor `WAYLAND_DISPLAY` (strings execute via `/bin/sh`) |
| `getCamera(output?: string): CameraInfo \| undefined` | Non-subscribing snapshot read of current camera target |
| `moveCamera(move: CameraMove, options?: { output?: string; transition?: Motion }): void` | Animates camera on `output` (or all outputs) even if declared props match |
| `copyToClipboard(text: string): void` | Writes UTF-8 string to compositor clipboard |
| `copyData(mime: string, data: Uint8Array): Promise<void>` | Offers arbitrary bytes (e.g. `"image/png"`) via compositor clipboard |
| `acceptShare(id: number, source: ShareSource): void` | Approves ScreenCast request `id` with `{ window }` or `{ output?, region? }` |
| `cancelShare(id: number): void` | Cancels pending or running ScreenCast `id` |
| `screenshot(source?: ShareSource): Promise<Screenshot>` | Captures `{ width, height, pixels }` (straight-alpha RGBA) from window, output, or sub-region |
| `encodePng(shot: Screenshot): Promise<Uint8Array>` | Encodes captured RGBA pixels to PNG off the main loop |
| `setOutputPower(output: string \| undefined, on: boolean, options?: { wakeOnInput?: boolean }): boolean` | Toggles DPMS power (`wakeOnInput` defaults `true`); returns `false` without `"output-power"` |
| `configureOutputs(configs: readonly OutputConfig[]): boolean` | Applies layout/mode/scale/transform/enable batch (`false` without `"output-config"`) |
| `configureOutput(config: OutputConfig): boolean` | Single-output convenience wrapper for `configureOutputs` |
| `warpPointer(window: number): void` / `warpPointer(output: string, x: number, y: number): void` | Moves pointer with synthetic enter/leave (`warped: true`), without firing `onPointerMove` |
| `setSessionLocked(locked: boolean): void` | Imperatively locks or unlocks session outside React |
| `sendKeys(chord: string, window?: number): Promise<boolean>` | Synthesizes chord (e.g. `"Shift+Insert"`) after current turn messages; resolves `false` on failure |
| `hasFeature(feature: Feature): boolean` | Synchronous probe of `welcome.features` |
| `setInput(settings: InputSettings): void` | Updates keyboard repeat, `hideCursorOnKey`, `numlock`, touchpad/mouse scroll & click behavior |
| `injectPointer(window: number, events: readonly InjectedPointer[]): void` | Sends `{ motion: [x, y] }`, `{ button, pressed }`, or `{ wheel }` directly to `window` |

```ts
export interface CameraMove { x?: number; y?: number; zoom?: number; rotation?: number; }
export type ShareSource = { window: number } | { output?: string; region?: Rectangle };
export interface Screenshot { width: number; height: number; pixels: Uint8Array; }

export interface RemoteIdentity {
  name: string;
  shortName?: string;
  icon?: string | readonly string[]; // square PNG(s) 32..1024px (e.g. 192 and 512)
}

export interface ScrollSettings { naturalScroll?: boolean; scrollFactor?: number; }
export interface InputSettings {
  repeatRate?: number; repeatDelay?: number; hideCursorOnKey?: boolean;
  naturalScroll?: boolean; scrollFactor?: number;
  touchpad?: ScrollSettings; mouse?: ScrollSettings;
  tapToClick?: boolean; clickfinger?: boolean; numlock?: boolean;
}

export interface OutputConfig {
  output: string; enabled?: boolean; x?: number; y?: number;
  mode?: { width: number; height: number; refresh?: number };
  scale?: number; transform?: OutputTransform;
}

export type InjectedPointer =
  | { motion: [number, number] }
  | { button: number; pressed: boolean }
  | { wheel: number };
```

## Events

Compositor wire events (kebab-case) translate automatically to camelCase properties on the interfaces below:

```ts
export type Modifier = "shift" | "control" | "alt" | "logo";

export interface StageElement {
  readonly id: number;
  readonly type: string;
  readonly layout: LayoutBox | null;
}

export interface StageBubblingEvent {
  target: StageElement;
  currentTarget: StageElement;
  stopPropagation(): void;
}

export interface StagePointerEvent extends StageBubblingEvent {
  output: string;
  screenX: number; screenY: number; // output logical pixels
  worldX: number; worldY: number;   // stage space through output camera
  x: number; y: number;             // parent space
  localX: number; localY: number;   // node local space
  modifiers: Modifier[];
  button?: number;                  // Linux evdev code (272 left, 273 right, 274 middle)
  clickCount?: number;
  window?: number | null;
  relatedTarget?: StageElement | null;
  warped?: boolean;
  instance?: number;                // <Instances> hit index, or -1
}

export interface StageWheelEvent extends StagePointerEvent {
  orientation: "vertical" | "horizontal";
  delta: number; discrete: number;
  source: "wheel" | "finger" | "continuous" | "wheel-tilt";
}

export interface StageGestureEvent extends Partial<StagePointerEvent> {
  fingers: number; dx: number; dy: number; scale: number; rotation: number; cancelled: boolean;
}

export interface StageRequestEvent extends Partial<StagePointerEvent> {
  value?: boolean; edges?: number; // top 1, bottom 2, left 4, right 8
}

export interface StageInputEvent { kind: "key" | "button" | "wheel" | "gesture"; key?: string; button?: number; }
export interface StageKeyEvent { key: string; text: string; code: number; pressed: boolean; repeat: boolean; modifiers: Modifier[]; }
export interface StageDragEvent { x: number; y: number; grabX?: number; grabY?: number; }
export interface StageResizeEvent extends StageDragEvent { width: number; height: number; edges?: number; }
export interface StageMeasureEvent { width: number; height: number; }
export type StageLoadEvent = StageMeasureEvent;
export interface StageErrorEvent { message: string; }
```
