# Scene & Components

A stage module exports a React component as `default`. Instead of DOM elements, its JSX emits Proscenium scene nodes synced to the C compositor over the director socket.

![Retained scene tree and pointer coordinate spaces](/diagrams/scene-coordinates.svg)

```tsx
import { Background, Camera, Window, scale, spring, useWindows } from "proscenium";

export default function Stage() {
  const windows = useWindows();
  return (
    <>
      <Camera x={0} y={0} zoom={1} transition={spring()} />
      <Background fill="#ecebe6" grid={{ kind: "dots", color: "#0003", spacing: 28 }} pan />
      {windows.map((window, index) => (
        <Window
          key={window.id}
          window={window.id}
          x={-600 + index * 640}
          y={-300}
          width={600}
          height={420}
          radius={10}
          shadow={{ blur: 32, y: 12, color: "#0003" }}
          movable
          resizable
          initial={{ opacity: 0, transform: scale(0.94) }}
          exit={{ opacity: 0, transform: scale(0.94) }}
          transition={spring({ duration: 0.4 })}
        />
      ))}
    </>
  );
}
```

## Host Components

| Component | Purpose |
| --- | --- |
| `Camera` | Output camera: `x`, `y` center in stage coordinates, `zoom`, `rotation`, `minZoom` / `maxZoom`, and `transition`. Without a `Camera`, stage units equal output logical pixels. |
| `Group` | Transform container. With `width` / `height` (and `radius`), `clip` clips children, `draggable` drags the group, and `shaders` paints it. |
| `Window` | Renders a Wayland/Xwayland window by `window` ID. Setting `width` / `height` configures the client; omitting them uses its natural size. Supports `radius`, `border`, `shadow`, `blur`, `dim`, `fullscreen`, `maximized`, `tiled`, `focusable`, `interactive`, `movable`, `resizable` (`true` or `"request"`), and `resizeBorder`. |
| `Mirror` | Draws a live preview copy of `window` at any size with decorations; takes no input and does not configure the client. |
| `Rect` | Rounded box with `fill` (color or `{ from, to, angle }` gradient), `radius`, `border`, `shadow`, `blur` (frosted glass), `clip`, `draggable`, and pointer handlers. |
| `Box` | A `Rect` that lays out its children using Yoga flexbox (`Spacer` expands to fill free space). |
| `Text` | Text laid out and rasterized via Pango (`font`, `size`, `weight`, `color`, `italic`, `markup`, `width`, `align`, `maxLines`, `lineHeight`, `onMeasure`). Nested `<Text>` elements style inline spans. |
| `Image` | Decoded image (`PNG`, `JPEG`, `WebP`, `GIF`, `SVG`): `src`, `fit` (`"fill"`, `"contain"`, `"cover"`), box props, `onLoad`, `preload`, and `<Preload sources={paths} size={48} />`. |
| `Web` | Page rendered offscreen by Chromium (`src` TSX/HTML/URL, `props`, `onMessage`). See [Web, Sharing & Remote](/guide/web-and-remote). |
| `Background` | Infinite background plane with `fill` and `grid` (`"dots"` or `"lines"`); `pan` enables pointer drag/scroll camera panning with momentum. |
| `Screen` | Fixed screen-space container in output logical pixels, unaffected by the camera (used for bars, notifications, and overlays). |
| `Reserve` | Reserves edge margins (`top`, `right`, `bottom`, `left`, per `output`) reported in each output's `workArea`. |
| `Shortcut` | Global key binding (`keys="Super+Shift+Return"`, `onPress`, `onRelease`, `repeat`, `whileLocked`). |
| `PointerBinding` | Global modifier + button binding (`action="move" | "resize" | "pan"` or `onDown` / `onMove` / `onUp`). |
| `WheelBinding` | Global modifier + wheel binding (`action="zoom" | "pan"` or `onWheel`). |
| `GestureBinding` | Touchpad `swipe`, `pinch`, or `hold` with finger count (`action="zoom" | "pan"` or handlers). |

## Transforms and Visual Props

Every visual node accepts `x`, `y`, `transform`, `opacity`, `originX` / `originY` (fractions of node size, defaulting to `0.5`), `visible`, and `backface` (`"hidden"` skips nodes facing away from the camera, as on the back of a 3D card or cube face). Compositor-drawn nodes also accept `cursor`.

Children paint in tree order, later children on top; reorder elements to raise a window. Colors accept CSS hex, `rgb()` / `rgba()`, `transparent`, `white`, `black`, or `[r, g, b, a]` in `0..1`. Fills and border colors also accept `{ from, to, angle }`.

`transform` takes an array of 4x4 transform steps applied about the origin (last step first, matching CSS): `translate(x, y, z)`, `scale(x, y, z)`, `rotate(deg)`, `rotateX`, `rotateY`, `rotateZ`, `rotate3d(x, y, z, deg)`, `skew(x, y)`, `perspective(distance)`, and `matrix3d(...)`:

```tsx
<Window window={id} transform={[perspective(900), rotateY(hover ? 12 : 0), scale(lifted ? 1.1 : 1)]} />
```

Pointer coordinates and native edge resizes transform identically, so input always hits the pixel shown under the pointer. Setting `interactive={false}` lets pointer events pass through a node to whatever lies beneath while still letting its children receive input.

## Refs, Styles, and Transactions

A `ref` on a visual node exposes `{ id, type, layout }`. A `style` prop accepts an object or array of style objects (falsy values ignored), merged beneath explicit props: `<Rect style={[card, selected && raised]} />`.

Everything React commits in one task (including synchronous adjustments from `useLayoutEffect` and `onLayout`) is sent to the compositor as a single atomic transaction so intermediate states never flash on screen.

## Hooks and Actions

| API | Description |
| --- | --- |
| `useWindows()` | Mapped windows `{ id, title, appId, mapped, width, height, parent, minWidth, minHeight, maxWidth, maxHeight, pid, xwayland }` in creation order. |
| `useWindowIds()` | Window ID array that changes reference only when windows map or unmap. |
| `useWindow(id)` | Subscribes to a single window's metadata. |
| `useFocusedWindow(seat?)`, `useModifiers(seat?)` | Focused window ID and currently held modifier keys on a seat. |
| `useOutputs()` | Connected outputs `{ name, x, y, width, height, scale, transform, workArea, power, enabled }`. |
| `setOutputPower(output \| undefined, on, { wakeOnInput }?)` | Controls DPMS power state (`wakeOnInput` defaults to `true`, waking one frame after key/pointer/touch input). Requires `"output-power"`. |
| `configureOutputs(configs)` | Applies output positions, modes, scales, transforms, and enabled state where `"configure-output"` is supported. |
| `useCamera(output?)`, `getCamera(output?)`, `moveCamera(move, options?)` | Reads or imperatively animates camera targets. |
| `useClipboard()`, `copy(text)`, `copyData(mime, data)` | Session clipboard entries (memory only) and clipboard writes (such as `image/png`). |
| `usePersistentState(key, initial)`, `usePersistentReducer(key, reducer, initial)` | State persisted across hot reloads and restarts in `$XDG_STATE_HOME/proscenium/<stage>.json`. |
| `useCompositorInstance()` | Unique ID for the current compositor process; clear cached window-ID state when it changes. |
| `useShares()`, `acceptShare(id, source)`, `cancelShare(id)` | Handles incoming PipeWire screen-sharing requests. |
| `screenshot(source?)`, `encodePng(shot)` | Reads pixels from a window, output, or sub-region (`1x1`+); encodes PNG on a worker thread. |
| `focus(id \| null)`, `close(id)`, `launch(command)` | Sets keyboard focus, requests polite window close, or spawns a Wayland client. |
| `warpPointer(output, x, y)`, `warpPointer(window)` | Warps pointer with synthetic hover/enter updates without triggering `onPointerMove`. |
| `setInput(settings)` | Configures `repeatRate`, `repeatDelay`, `hideCursorOnKey`, `naturalScroll`, `scrollFactor`, `tapToClick`, `clickfinger`, and `numlock` (`touchpad` and `mouse` can override scroll settings). |
| `useFeature(name)`, `hasFeature(name)` | Probes runtime capabilities (`"resize-border"`, `"exit-transition"`, `"set-input"`, `"idle"`, `"warp-window"`, `"window-pid"`, `"key-codes"`, `"session-lock"`, `"send-keys"`, `"idle-inhibit"`, `"output-power"`, `"scroll-settings"`, `"configure-output"`). |
| `useIdle(seconds)`, `useIdleInhibited()`, `useIdleInhibit(active)` | Tracks input idle thresholds and client/stage idle inhibition. |
| `useKeyboardGrab(handler \| null)` | Temporarily captures non-shortcut keyboard events while mounted overlays/fields are active. |
| `sendKeys(chord, window?)` | Sends a synthesized key chord (such as `"Shift+Insert"`) to a target window. |
| `useInput(handler \| null)` | Observes all key, button, wheel, and gesture events passively without consuming them. |
| `useSessionLock(locked)`, `useSessionLocked()`, `setSessionLocked(locked)` | Holds session lock state inside the compositor. |
| `injectPointer(window, events)` | Injects synthetic pointer events directly to a window without moving the user's pointer. |
| `dwindle`, `masterStack`, `columns`, `grid`, `inset` | Pure layout calculation helpers returning `{ x, y, width, height }` maps. |

System integrations beyond the compositor (battery, audio, Bluetooth, Wi-Fi, brightness, power profiles, `.desktop` applications) live in TypeScript under `examples/` (such as [`examples/lib/system`](../examples/lib/system) and [`examples/omarchy/system`](../examples/omarchy/system)).
