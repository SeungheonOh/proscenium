# Hooks, Actions & Events (`proscenium`)

Compositor state mirrors into the director's topic-scoped `Store`, replacing snapshots atomically only when individual topics change so unrelated re-renders are skipped automatically.

![Synchronous compositor input routing](/diagrams/input-routing.svg)

## Subscribing to State (Hooks)

### Windows & Focus

- **`useWindows()`** → `readonly WindowInfo[]`: Returns all mapped Wayland and Xwayland clients in creation order.
- **`useWindowIds()`** → `readonly number[]`: Returns mapped window IDs; array reference stays stable across title, geometry, and focus changes, preventing parent re-renders when mapping/unmapping hasn't changed.
- **`useWindow(id)`** → `WindowInfo | undefined`: Reads current state for a single window ID.
- **`useFocusedWindow(seat?)`** → `number | null`: ID of keyboard-focused window on `seat` (defaults `"seat0"`).
- **`useModifiers(seat?)`** → `readonly Modifier[]`: Currently depressed modifiers (`"shift" | "control" | "alt" | "logo"`), commonly used to close switchers on `Super` release.

### Outputs, Camera & Shares

- **`useOutputs()`** → `readonly OutputInfo[]`: Connected displays ordered left-to-right with geometry, scale, `workArea`, physical dimensions, EDID names, modes, transform, and DPMS `power`.
- **`useCamera(output?)`** → `CameraInfo | undefined`: Current camera target (`x`, `y`, `zoom`, `rotation` in degrees). **Read-only telemetry**: do not feed `useCamera()` values back into controlled `<Camera>` props—use `getCamera()` + `moveCamera()` for imperative camera choreography.
- **`useShares()`** → `readonly ShareInfo[]`: Pending ScreenCast requests (`source === null`) alongside running PipeWire shares.

### Remote Access, Idle, Lock & Persistence

- **`usePeers()`** → `readonly PeerInfo[]`: Connected collaborative `--remote` browser cursors (`x`, `y`, `normX`, `normY`, `pressing`, `isController`, posture).
- **`useRemote()`** → `RemoteViewerInfo`: Active viewer's device posture (`"desktop" | "mobile-cover" | "mobile-unfolded" | "fold-tabletop" | "fold-book"`), `touchMode`, and `keyboardHeight`—stable across pointer moves so stages do not re-render at 60 Hz during cursor motion.
- **`useIdle(seconds)`** → `boolean`: Registers an idle threshold in the compositor and returns `true` once `seconds` elapse with zero seat input and zero active idle inhibitors. Zero wakeups occur while counting.
- **`useIdleInhibit(active)`**: Asserts compositor idle inhibition while `active` is `true` (requires `"idle-inhibit"`).
- **`useIdleInhibited()`** → `boolean`: Reports whether any visible client surface is inhibiting idle (for example, media playback).
- **`useSessionLock(locked)`**: Locks or unlocks the compositor session inside `useLayoutEffect` (before the commit drawing the lock screen leaves the director). Passing `undefined` or unmounting never unlocks a locked session; only a lock-holding director setting `locked = false` unlocks it.
- **`useSessionLocked()`** → `boolean`: Mirrors compositor lock state (remains `true` after hot reloads or director crashes until unlocked).
- **`useClipboard()`** → `{ history, copy, clear }`: In-memory clipboard text history for the active session, newest first.
- **`usePersistentState(key, initial)`** / **`usePersistentReducer(key, reducer, initial)`**: JSON-serializable state stored in `$XDG_STATE_HOME/proscenium/<stage>.json`, surviving hot reloads and restarts.
- **`useFeature(feature)`** → `boolean` & **`useCompositorInstance()`** → `string | null`: Probe runtime protocol capabilities (`welcome.features`) and compositor restarts (clear cached window-ID maps when `instance` changes).

### Input Capture & Passive Observation

- **`useKeyboardGrab(handler | null)`**: Routes all non-shortcut key events (`StageKeyEvent`) exclusively to `handler` while mounted, removing keyboard focus from client windows and `<Web>` views. The most recently mounted grab wins; pass `null` or unmount to release.
- **`useInput(handler | null)`**: Passively observes every key press, button click, wheel tick, and gesture start (`StageInputEvent`) while letting events continue to their normal destinations.

---

## Core State Structures

```ts
export interface WindowInfo {
  readonly id: number;
  readonly title: string;
  readonly appId: string;
  readonly mapped: boolean;
  readonly width: number;
  readonly height: number;
  readonly parent: number | null; // parent window for dialogs
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly pid: number;           // requires "window-pid"
  readonly xwayland: boolean;
}

export interface OutputInfo {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly workArea: Rectangle;
  readonly power: boolean;        // DPMS power state ("output-power")
  readonly enabled: boolean;      // false when disabled via configureOutputs
  readonly refresh: number;       // mHz (e.g. 60000)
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
```

- **`OutputTransform`**: `"normal" | "90" | "180" | "270" | "flipped" | "flipped-90" | "flipped-180" | "flipped-270"`.
- **`Feature`**: `"resize-border" | "exit-transition" | "set-input" | "idle" | "warp-window" | "window-pid" | "key-codes" | "session-lock" | "send-keys" | "idle-inhibit" | "output-power" | "output-config" | "image-preload" | "scroll-settings" | "frame-fit"`.

---

## Imperative Actions

| Function | Preconditions & Behavior |
| --- | --- |
| `focus(window \| null)` | Sets keyboard focus on the primary seat, or clears focus |
| `close(window)` | Sends polite XDG/X11 close request to client |
| `crossfade(window, seconds)` | Holds `window`'s current frame behind its next client commit for `seconds` (`0 < s <= 10`) |
| `launch(cmd)` | Spawns client inheriting `WAYLAND_DISPLAY` (string runs under `/bin/sh`) |
| `getCamera(output?)` | Reads current `CameraInfo` without subscribing |
| `moveCamera(move, opts?)` | Animates `{ x?, y?, zoom?, rotation? }` with optional `{ output?, transition? }` |
| `copyToClipboard(text)` | Writes plain text without subscribing to clipboard history |
| `copyData(mime, data)` | Writes binary payload (e.g. PNG screenshot) to Wayland clipboard |
| `screenshot(source?)` | Captures `{ width, height, pixels }` (`{ window }` or `{ output?, region? }`) asynchronously |
| `encodePng(shot)` | Encodes raw RGBA pixels to PNG off the compositor loop |
| `acceptShare(id, source)` / `cancelShare(id)` | Approves ScreenCast request `id` or stops an active stream |
| `setOutputPower(output \| undefined, on, opts?)` | Sets DPMS power state (`wakeOnInput` defaults `true`); returns `false` without `"output-power"` |
| `configureOutputs(configs)` / `configureOutput(cfg)` | Configures output positions, resolution/refresh modes, scale, rotation, and enable state |
| `warpPointer(window)` / `warpPointer(output, x, y)` | Warps pointer with synthetic hover (`warped: true`), suppressing `onPointerMove` |
| `setSessionLocked(locked)` | Imperatively toggles compositor lock outside React |
| `sendKeys(chord, window?)` | Synthesizes chord (e.g. `"Shift+Insert"`) after current turn flushes; resolves `boolean` |
| `hasFeature(feature)` | Synchronous runtime check against `welcome.features` |
| `setInput(settings)` | Updates `repeatRate`, `repeatDelay`, `hideCursorOnKey`, `numlock`, `touchpad`, and `mouse` |
| `injectPointer(window, events)` | Injects `{ motion: [x, y] }`, `{ button, pressed }`, or `{ wheel }` directly to client |

---

## Event Model & Interfaces

Pointer events bubble from the hit `target` up through ancestors via `currentTarget`, halting cleanly on `stopPropagation()`. Pressing a node captures pointer delivery until all buttons release.

| Event Type | Delivered To | Key Fields |
| --- | --- | --- |
| `StagePointerEvent` | Nodes, `<PointerBinding>` | `output`, `screenX/Y`, `worldX/Y`, `x/y`, `localX/Y`, `modifiers`, `button`, `clickCount`, `window`, `relatedTarget`, `warped`, `instance` |
| `StageWheelEvent` | Nodes, `<WheelBinding>` | Extends `StagePointerEvent` with `orientation`, `delta`, `discrete`, `source` |
| `StageGestureEvent` | `<GestureBinding>` | `fingers`, `dx`, `dy`, `scale`, `rotation`, `cancelled` |
| `StageRequestEvent` | `<Window>` client requests | `value` (`fullscreen`/`maximize`/`minimize`), `edges` (`top=1, bottom=2, left=4, right=8`) |
| `StageKeyEvent` | `useKeyboardGrab` | `key` (keysym), `text`, `code` (evdev), `pressed`, `repeat`, `modifiers` |
| `StageInputEvent` | `useInput` | `kind` (`"key" \| "button" \| "wheel" \| "gesture"`), `key`, `button` |
| `StageDragEvent` | `draggable` / `movable` nodes | `x`, `y` (parent coords), optional `grabX`, `grabY` |
| `StageResizeEvent` | `<Window resizable>` | Extends `StageDragEvent` with `width`, `height`, `edges` |
| `StageMeasureEvent` / `StageLoadEvent` | `<Text>`, `<Image>` | `width`, `height` |
| `StageErrorEvent` | `<Image>`, `shaders` | `message` |
