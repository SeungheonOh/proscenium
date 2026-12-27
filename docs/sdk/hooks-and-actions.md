# Hooks and actions

Import these functions from `proscenium`. Read state with hooks during render. Call actions from event handlers or effects.

```tsx
import { Shortcut, close, useFocusedWindow } from "proscenium";

export function CloseFocused() {
  const id = useFocusedWindow();
  if (id === null) return null;
  return <Shortcut keys="Super+q" onPress={() => close(id)} />;
}
```

## Windows and focus

| Hook | Returns |
| --- | --- |
| `useWindows()` | Mapped `WindowInfo` records in creation order |
| `useWindowIds()` | IDs in the same order. The array stays stable across title and geometry changes. |
| `useWindow(id)` | One `WindowInfo` or `undefined` |
| `useFocusedWindow(seat?)` | Focused window ID or `null` |
| `useModifiers(seat?)` | Held modifiers — `shift`, `control`, `alt`, `logo` |

`WindowInfo` includes `id`, `title`, `appId`, `mapped`, `parent` (ID or `null`), `pid` (0 if unknown) and `xwayland`. `width` and `height` reflect the client’s last frame. Zero means no limit for `minWidth`, `minHeight`, `maxWidth` and `maxHeight`.

| Action | Effect |
| --- | --- |
| `focus(id)` | Set keyboard focus. Pass `null` to clear it. |
| `close(id)` | Ask the client to close |
| `launch(command)` | Start a client on this display. Pass an argument array such as `["foot", "-e", "top"]`. Strings run through `/bin/sh`. |
| `crossfade(id, seconds)` | Fade the next frame over the current one. Call before changing client content. Duration must be positive and at most 10 seconds. |

## Outputs and camera

`useOutputs()` returns a read-only list of `OutputInfo` records. Use `name` to target an output and `workArea` for [tiling](../guide/layout.md). `x` and `y` locate the display in the desktop. `workArea` is local to that display.

<details>
<summary>Output fields</summary>

| Fields | Meaning |
| --- | --- |
| `width`, `height`, `scale` | Logical size and scale factor |
| `power`, `enabled` | Panel power and layout participation |
| `refresh`, `currentMode`, `modes` | Refresh in mHz (60,000 means 60 Hz). Modes include pixel dimensions, refresh and a `preferred` flag in the list. |
| `transform` | `normal`, `90`, `180`, `270`, `flipped`, `flipped-90`, `flipped-180` or `flipped-270` |
| `make`, `model`, `serial`, `description`, `physicalWidth`, `physicalHeight` | Monitor metadata |

</details>

- `configureOutput(config)` or `configureOutputs(configs)` changes `output` by name. Pass optional `x`, `y`, `mode`, `scale`, `transform` and `enabled`.
- `setOutputPower(output, on, { wakeOnInput: true })` preserves the layout. Pass `undefined` for every output. Omit the options to keep wake on input enabled.
- Both operations return `false` when unsupported or disconnected. Check `useOutputs()` for the resulting state.

`useCamera(output?)` subscribes to a target. `getCamera(output?)` reads it once. Both default to the first output and can return `undefined`. To move, call `moveCamera({ x, y, zoom, rotation }, { output, transition })` with only the fields you need. Omit `output` to move every camera. Rotation is in degrees.

## Input

| Function | Behavior |
| --- | --- |
| `useInput(handler)` | Observe key and button presses, wheel motion and gesture starts without consuming them |
| `useKeyboardGrab(handler)` | Take keys left after shortcuts. The latest grab wins. Pass `null` or unmount to release. |
| `warpPointer(id)` | Move to the window’s target center if outside its box |
| `warpPointer(output, x, y)` | Move to output coordinates. Enter and leave events carry `warped: true`. |
| `sendKeys(chord, id?)` | Send a chord to the given or focused window. Resolves to `false` on failure. |
| `injectPointer(id, events)` | Deliver `{ motion: [x, y] }`, `{ button, pressed }` or `{ wheel }` in window coordinates. A press focuses the client. |
| `setInput(settings)` | Change only the settings supplied, e.g. `{ repeatRate: 40, touchpad: { scrollFactor: 0.6 } }`. |

<details>
<summary>Device settings</summary>

`setInput` accepts `repeatRate`, `repeatDelay` (ms), `hideCursorOnKey`, `tapToClick`, `clickfinger` and `numlock`. Each of `touchpad` and `mouse` accepts `naturalScroll` and `scrollFactor`. See [defaults and ranges](../protocol/messages.md#device-settings).

</details>

## Capture and clipboard

```ts
import { copyData, encodePng, screenshot } from "proscenium";

export async function copyWindow(id: number) {
  const shot = await screenshot({ window: id });
  await copyData("image/png", await encodePng(shot));
}
```

- `screenshot(source?)` resolves to `{ width, height, pixels }`. Pixels are straight-alpha RGBA bytes, top row first. `encodePng(shot)` returns a promise for a Node buffer.
- `useShares()` lists pending (`source === null`) and active requests. Call `acceptShare(id, source)` after the user chooses a source, or `cancelShare(id)` to decline or stop.
- A source is `{ window: id }` or `{ output?, region? }`. The output defaults to the first. A region is an output-local `{ x, y, width, height }`.
- `useClipboard()` returns `{ history, copy, clear }`. History is newest first. `clear()` clears the in-memory history. Use `copyToClipboard(text)` to copy without subscribing.

## Remote viewers

`usePeers()` lists connected viewers with cursor `x`, `y`, normalized `normX`, `normY`, `pressing` and `isController`. Use `useRemote()` for UI that should stay stable during cursor movement. It reports `connected`, `viewers`, `controllerId`, `posture`, `touchMode`, `compact`, `keyboardOpen`, `keyboardHeight` and `foldSplitY`.

## Idle and lock

| Function | Behavior |
| --- | --- |
| `useIdle(seconds)` | True after the threshold without input or inhibition |
| `useIdleInhibited()` | True while a visible client inhibits idle |
| `useIdleInhibit(active)` | Inhibit idle while active. Timing restarts when all inhibitors release. |
| `useSessionLocked()` | Read the current lock state, including after reconnect |
| `useSessionLock(locked)` | Acquire with `true`, release with `false`. `undefined` and unmount leave the lock unchanged. |
| `setSessionLocked(locked)` | Change the lock from outside React |

The lock survives a director crash. Only the holder may unlock. See [lock a session](../guide/input.md#lock-a-session) for the stage’s responsibilities.

## Persistence and features

`usePersistentState(key, initial)` and `usePersistentReducer(key, reducer, initial)` save JSON under `$XDG_STATE_HOME/proscenium/<entry-name>.json`, defaulting to `~/.local/state`. Choose distinct keys for values that should survive reloads and restarts.

`useCompositorInstance()` returns a string or `null` before connection. Clear cached window IDs when it changes. Check [features](../protocol/overview.md#features) with `useFeature(name)` during render or `hasFeature(name)` in a handler.

## Events

`onPointerDown`, `onPointerMove`, `onPointerUp` and `onWheel` bubble from `target` through each `currentTarget` until `stopPropagation()`. `onPointerEnter` and `onPointerLeave` report the boundaries crossed. See [pointer coordinates](../guide/input.md#find-the-event-handler).

| Event type | Key fields |
| --- | --- |
| `StagePointerEvent` | `output`, `screenX`, `screenY`, `worldX`, `worldY`, `x`, `y`, `localX`, `localY`, `modifiers`. Depending on the event, `button`, `clickCount`, `window`, `relatedTarget`, `warped` or `instance`. |
| `StageWheelEvent` | Pointer fields plus `orientation`, `delta`, `discrete`, `source` |
| `StageGestureEvent` | `fingers`, `dx`, `dy`, `scale`, `rotation` in degrees, `cancelled` |
| `StageDragEvent` | Parent `x`, `y` and optional `grabX`, `grabY` |
| `StageResizeEvent` | `x`, `y`, `width`, `height` and optional `edges` |
| `StageRequestEvent` | `value` for state requests or `edges` for resize |
| `StageKeyEvent` | `key`, `text`, `code` (evdev), `pressed`, `repeat`, `modifiers` |
| `StageInputEvent` | `kind`, optional `key` or `button` |
| `StageMeasureEvent`, `StageLoadEvent` | `width` and `height` |
| `StageErrorEvent` | `message` |

[Hooks](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/hooks.ts) · [Actions](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/index.ts) · [Event types](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/events.ts)
