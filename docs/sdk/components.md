# Components

Import scene components from `proscenium`. For a working stage, see [Place windows on a canvas](../guide/scene.md). For buttons, menus and text fields, see [`proscenium/ui`](./packages.md#ui).

## Window

Pass a mapped client ID as `window`. Set both `width` and `height` to request a size. Omit them to use the client’s size. Children draw over the client in window coordinates.

```tsx
import { Window, useFocusedWindow } from "proscenium";

export function Tile({ id }: { id: number }) {
  const focused = useFocusedWindow() === id;
  return (
    <Window window={id} width={600} height={400} tiled
      radius={8} dim={focused ? 0 : 0.25}
      border={{ width: 2, color: focused ? "#da6832" : "#555" }} />
  );
}
```

| Prop | Behavior |
| --- | --- |
| `movable` | Allow a move binding or client title bar to drag the window |
| `resizable` | `true` resizes directly. `"request"` sends proposed bounds to the stage. Defaults to `false`. |
| `resizeBorder` | Outer strip for left-button resizing, in local units. Defaults to 0. |
| `frameFit` | `"auto"` anchors the client frame at top left during size animation and stretches it at rest. Force either with `"anchor"` or `"stretch"`. |
| `scrollTouchpad`, `scrollMouse` | Override the device’s scroll multiplier |
| `dim` | Darken content from 0 to 1. Leaves decorations unchanged. |
| `fullscreen`, `maximized`, `tiled` | Request these client states. `tiled` asks for square, shadowless edges. |
| `focusable`, `interactive` | Enable keyboard focus and pointer input, both on by default |

### Window events

- **Move** — `onDragStart`, `onDrag`, `onDragEnd`. Save the final position on release.
- **Resize** — `onResizeStart`, `onResize`, `onResizeEnd`. See [move and resize](../guide/input.md) for both modes.
- **Client requests** — `onMoveRequest`, `onResizeRequest`, `onFullscreenRequest`, `onMaximizeRequest`, `onMinimizeRequest` and `onActivateRequest`. Unhandled activation focuses the window.

### Mirror

`<Mirror window={id} width={180} height={120} />` draws a live thumbnail. It accepts decorations and `dim`. The original window keeps its size and input.

## Box

| Component | Use |
| --- | --- |
| `Group` | Position children explicitly. Set dimensions for a transform pivot, clipping or pointer target. |
| `Rect` | Add a fill and decorations to a group |
| `Box` | Lay out a rectangle’s children with Yoga flexbox. Defaults to a row. |
| `Spacer` | Take up free space along the main axis |

```tsx
import { Box, Spacer, Text } from "proscenium";

export function Counter({ count }: { count: number }) {
  return (
    <Box width={240} height={32} paddingX={10}
      alignItems="center" radius={6} fill="#202328">
      <Text color="white">Windows</Text>
      <Spacer />
      <Text color="#ffc399">{count}</Text>
    </Box>
  );
}
```

Use `clip` to hide children outside the box. A `Box` also accepts `flexDirection`, `flexWrap`, `justifyContent`, `alignItems`, `alignContent`, `gap`, `rowGap`, `columnGap` and padding. See [layout](../guide/layout.md).

## Text

Pass a string in `text` or use children. A nested `Text` styles a span with `color`, `font`, `size`, `weight` and `italic`. Text defaults to black.

| Prop | Value |
| --- | --- |
| `font` | Family name or comma-separated fallback list |
| `size`, `weight` | 14 px and 400 by default. Weight also accepts `"normal"` and `"bold"`. |
| `markup` | Interpret the string as Pango markup |
| `width`, `align` | Wrap width and alignment within it, `"start"` (default), `"center"` or `"end"` |
| `lineHeight`, `maxLines` | Multiplier of natural line height and line limit. Set a width for ellipsis. |
| `onMeasure` | Receives `{ width, height }` after measurement |

## Image

`src` accepts an imported image, absolute path or path relative to the stage entry file. PNG, JPEG, WebP, GIF and SVG support depends on installed loaders.

- Set one dimension to preserve aspect ratio. With both, `fit` accepts `"fill"` (stretch, default), `"contain"` or `"cover"`.
- `onLoad` reports natural dimensions. `onError` reports a message.
- `preload` keeps the texture ready while mounted, within a shared 256 MiB budget. `<Preload sources={paths} size={48} />` warms several files. `size` defaults to 64 for vector assets.

## Web

`src` accepts a URL, HTML file, built directory or React module. Requires the Chromium helper. See [embed a page](../guide/web-and-remote.md#embed-a-web-page).

| Prop | Behavior |
| --- | --- |
| `props`, `onMessage(name, value)` | Send JSON to a React page and receive [page events](./packages.md#page) |
| `frameTag` | Match page drawing to placement with `tagFrames`, 1–4,095 |
| `focusable`, `interactive` | Enable keyboard focus and pointer input by default |
| `autoFocus` | Take focus on reveal, return it when hidden |
| `onLoad`, `onError`, `onPointerDown` | Observe loading, errors and clicks |

## Instances

Draw many rounded rectangles in one node. Each entry in `instances` needs `x`, `y`, `width`, `height` and `fill`. Optional fields are `radius`, `borderWidth`, `phase` (radians) and `meta` (0–1).

Use `borderColor` for a shared stroke and `pulse` for animation. Pointer events report the original `instance` index or `-1` in a gap. For repeated draws, pass `data={packInstances(items)}` (a `Float32Array`) or `data={encodeInstances(items)}` (base64) instead of `instances`.

## Camera and screen

| Component | Props |
| --- | --- |
| `Camera` | `x`, `y` center the view on a world point. Set `zoom`, `rotation` in degrees, `minZoom`, `maxZoom` and `transition`. Omit `output` to target displays without a camera of their own. |
| `Background` | Infinite `fill` with optional `grid` (`kind` of `"dots"`, `"lines"` or `"none"`, `color`, `spacing` and `size`). Enable `pan` for dragging and scrolling. |
| `Screen` | Pin children to an `output` in logical pixels, independent of the camera |
| `Reserve` | Subtract `top`, `right`, `bottom` and `left` from an output’s `workArea` |

`Screen` and `Reserve` apply to all outputs when `output` is omitted.

## Input bindings

| Component | Trigger | Action or callback |
| --- | --- | --- |
| `Shortcut` | `keys="Super+Return"` or `keys="code:20"` (XKB position) | `onPress`, `onRelease`. Optional `repeat` and `whileLocked`. |
| `PointerBinding` | `button` of `"left"`, `"right"`, `"middle"` or evdev code | `action` of `"move"`, `"resize"` or `"pan"`, or `onDown`, `onMove`, `onUp` |
| `WheelBinding` | Scroll wheel | `"pan"`, `"zoom"` or `onWheel` |
| `GestureBinding` | `gesture` of `"swipe"`, `"pinch"` or `"hold"` and `fingers` (default 3) | `"pan"`, `"zoom"` or `onBegin`, `onUpdate`, `onEnd` |

Pointer, wheel and gesture bindings accept `modifiers` as a name or array. Use `"super"`, `"logo"`, `"ctrl"`, `"control"`, `"alt"` or `"shift"`.

## Shared props

<details>
<summary>Placement and visibility</summary>

| Prop | Default and units |
| --- | --- |
| `x`, `y` | 0 in the parent’s space. Inside a `Box` use `position="absolute"` for explicit placement. |
| `width`, `height` | Logical pixels or a percentage inside a `Box` |
| `transform` | One [transform](./motion-shaders-layouts.md#transforms) or a list, last applied first |
| `originX`, `originY` | Fractional pivot, both 0.5 |
| `opacity`, `visible` | 1 and `true`. `visible={false}` hides the subtree and skips input. |
| `backface` | `"visible"` or `"hidden"` when turned away |
| `minZoom`, `maxZoom`, `lodFade` | Visibility range and relative fade margin (0.25) |
| `cull` | Skip a sized subtree when entirely offscreen |

</details>

<details>
<summary>Paint, motion and shaders</summary>

- `Color` accepts hex, `rgb()`, `rgba()`, `"black"`, `"white"`, `"transparent"` or `[r, g, b, a?]` in 0–1. `Paint` also accepts `{ from, to, angle? }` gradients in degrees, 0 left to right.
- `Rect`, `Box`, `Image`, `Window`, `Mirror` and `Web` accept `radius`, `border` (`width`, `color`), `shadow` (`color`, `blur`, `x`, `y`, `spread`) and backdrop `blur`.
- [Motion props](./motion-shaders-layouts.md) include `transition`, `initial`, `exit`, `layoutId` and `animate`.
- `shaders` attaches paint, filter and effect uses. `onError` receives compiler diagnostics.

</details>

<details>
<summary>Layout and input</summary>

Layout items accept `flexGrow`, `flexShrink`, `flexBasis`, `alignSelf`, `position`, margins, size limits, `aspectRatio` and `display`. `onLayout` reports the new box. A `ref` exposes the node’s `id`, `type` and `layout`. Later entries in `style` arrays win, then explicit props override styles.

Use `interactive={false}` for pointer pass-through. Children remain eligible. `cursor` inherits. On groups, rectangles, boxes, text and images, `draggable` moves the node in the compositor. Save `onDragEnd` coordinates to keep the new position.

`scrollAxis` on containers, windows and pages accepts `"vertical"`, `"horizontal"`, `"both"` or `"none"` for touch scrolling. See [event fields](./hooks-and-actions.md#events).

</details>

[Component types](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/props.ts) · [Web props](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/web.ts)
