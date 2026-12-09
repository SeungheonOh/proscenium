# Components & Props (`proscenium`)

All stage scene primitives export from `"proscenium"`. Props are converted to canonical wire values by the director and validated against compositor property specs.

## Entrypoints Overview

| Package | Role |
| --- | --- |
| `proscenium` | Core scene components, hooks, compositor actions, transforms, motion, shaders, layout helpers |
| `proscenium/ui` | Native theme, styling (`StyleSheet`, `variants`), focus management, and UI controls |
| `proscenium/page` | Browser runtime for `<Web>` React DOM modules (`mount`, `send`, `tagFrames`, `webBaseCss`) |
| `proscenium/genui` | Streaming `json-render` spec catalog, `Surface`, `GeneratedView`, and `MarkdownView` |
| `proscenium/runtime` | Headless/director runner (`run()` and `proscenium` CLI) with hot-reload and error boundaries |
| `proscenium/remote` | `<proscenium-remote>` web component, input controllers, IME bridge, HUD, and protocol client |

## Shared Types & Common Prop Groups

```ts
export type Color = string | readonly [number, number, number, number]; // CSS hex, rgb()/rgba(), named, or [r,g,b,a] 0..1
export type Paint = Color | { from: Color; to: Color; angle?: number };  // angle in degrees, 0 = left to right
export interface Border { width?: number; color?: Paint; }
export interface Shadow { color?: Color; blur?: number; x?: number; y?: number; spread?: number; }
export interface Grid { kind?: "dots" | "lines" | "none"; color?: Color; spacing?: number; size?: number; }

export type Cursor =
  | "none" | "default" | "pointer" | "text" | "crosshair" | "move" | "grab" | "grabbing"
  | "not-allowed" | "help" | "wait" | "progress" | "zoom-in" | "zoom-out"
  | "ew-resize" | "ns-resize" | "nwse-resize" | "nesw-resize";

export type ScrollAxis = "none" | "vertical" | "horizontal" | "both";
export type Style<P> = Partial<P> | false | null | undefined | readonly Style<P>[];
```

### Transform & Visibility (`TransformProps`)

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `x`, `y` | `number` | `0` | Position in parent coordinates |
| `transform` | `Transform` | — | Sequence of 4×4 transforms applied about `(originX, originY)` |
| `opacity` | `number` | `1` | Alpha multiplier (`0..1`) |
| `originX`, `originY` | `number` | `0.5` | Normalized transform origin (`0..1`) |
| `visible` | `boolean` | `true` | Hides node and children while keeping identity |
| `backface` | `"visible" \| "hidden"` | `"visible"` | Skips draw and hit-testing when facing away from viewer |
| `minZoom`, `maxZoom` | `number` | — | Semantic zoom LOD cull thresholds |
| `lodFade` | `number` | `0.25` | Smooth cross-fade margin at LOD bounds |
| `cull` | `boolean` | `false` | Explicitly frustum-culls sized subtree in C when off-screen |

### Shapes, Motion, Shaders, Events & Flex Item Props

- **`ShapeProps`** (`TransformProps` + box): `width?: Dimension`, `height?: Dimension`, `radius?: number`, `border?: Border`, `shadow?: Shadow`, `blur?: number`.
- **`MotionProps`**: `transition?: Transition`, `initial?: AnimatedValues`, `exit?: AnimatedValues & { transition?: Transition }`, `layoutId?: string`, `animate?: Animation | readonly Animation[] | null | false`.
- **`ShaderProps`**: `shaders?: readonly Shading[]`, `onError?: (event: StageErrorEvent) => void`.
- **`PassThroughProps`**: `interactive?: boolean` (`false` lets pointer pass through the node itself while keeping children interactive).
- **`DragProps`**: `draggable?: boolean`, `onDragStart`, `onDrag`, `onDragEnd`.
- **`PointerHandlers`**: `onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerEnter`, `onPointerLeave`, `onWheel`.
- **`ElementProps<P>`** (`FlexItemProps` + identity): `ref?: Ref<StageElement>`, `onLayout?: (layout: LayoutBox) => void`, `style?: Style<P>`, plus `flexGrow`, `flexShrink`, `flexBasis`, `alignSelf`, `position` (`"relative" | "absolute"`), `minWidth`/`maxWidth`/`minHeight`/`maxHeight`, `aspectRatio`, `margin*`, `display` (`"flex" | "none"`).

## View & Window Components

### `<Window>`

Renders and configures a mapped Wayland or Xwayland client window. Extends `ShapeProps`, `MotionProps`, `ShaderProps`, `ElementProps<WindowProps>`.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `window` | `number` | required | Window ID from `useWindows()` |
| `movable` | `boolean` | `false` | Allows native `"move"` bindings and client titlebar moves |
| `resizable` | `boolean \| "request"` | `false` | `true` resizes natively in C; `"request"` emits `onResize*` with requested box without mutating declared geometry |
| `resizeBorder` | `number` | `0` | Outer interactive resize band width in node coordinates |
| `scrollTouchpad`, `scrollMouse` | `number` | — | Per-window scroll multipliers overriding `setInput` (requires `"scroll-settings"`) |
| `frameFit` | `"auto" \| "stretch" \| "anchor"` | `"auto"` | How mismatched client buffer sizes render during resize (requires `"frame-fit"`) |
| `dim` | `number` | `0` | Content darkening factor (`0..1`, e.g. inactive windows) |
| `fullscreen`, `maximized`, `tiled` | `boolean` | `false` | XDG toplevel configure state flags |
| `focusable`, `interactive` | `boolean` | `true` | Input/focus participation |
| `scrollAxis` | `ScrollAxis` | — | Touch scroll axes consumed |
| Drag / Resize handlers | `StageDragEvent` / `StageResizeEvent` | — | `onDragStart`, `onDrag`, `onDragEnd`, `onResizeStart`, `onResize`, `onResizeEnd` |
| Pointer & Request handlers | `StagePointerEvent` / `StageRequestEvent` | — | `onPointerDown/Move/Up/Enter/Leave`, `onMoveRequest`, `onResizeRequest`, `onFullscreenRequest`, `onMaximizeRequest`, `onMinimizeRequest`, `onActivateRequest` |

### `<Mirror>`

Draws a live preview copy of `window` at any scale with optional `ShapeProps`, `MotionProps`, `ShaderProps`, and `dim?: number`. Accepts no input and sends no configure events.

### `<Group>`, `<Rect>`, `<Box>`, and `<Spacer>`

- **`<Group>`**: Transform container (`TransformProps`, `MotionProps`, `PointerHandlers`, `DragProps`, `PassThroughProps`, `CursorProps`, `ShaderProps`, `ElementProps<GroupProps>`) with optional `width`, `height`, `radius`, `clip?: boolean`, `scrollAxis`.
- **`<Rect>`**: Rounded painted box adding `fill?: Paint`, `border`, `shadow`, `blur`, `clip`, `scrollAxis`.
- **`<Box>`**: `<Rect>` running Yoga flexbox layout over its children (`flexDirection`, `flexWrap`, `justifyContent`, `alignItems`, `alignContent`, `gap`, `rowGap`, `columnGap`, `padding*`).
- **`<Spacer>`**: Expands to occupy remaining main-axis space inside a `<Box>`.

### `<Text>`

Pango-measured text node (`TransformProps`, `MotionProps`, `PointerHandlers`, `DragProps`, `PassThroughProps`, `CursorProps`, `ShaderProps`, `ElementProps<TextProps>`). Nested `<Text>` children apply inline `color`, `font`, `size`, `weight`, and `italic` spans.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `text` | `string` | — | Explicit string (falls back to string/number children) |
| `markup` | `boolean` | `false` | Parse content as Pango markup (`<b>`, `<i>`, `<span foreground=...>`) |
| `color` | `Color` | — | Foreground color |
| `font` | `string` | — | Font family or comma-separated list |
| `size` | `number` | `14` | Font size in pixels |
| `weight` | `number \| "normal" \| "bold"` | `400` | Font weight |
| `italic` | `boolean` | `false` | Italic style |
| `width` | `Dimension` | — | Wrap constraint (`Box` overrides when laid out inside flex) |
| `align` | `"start" \| "center" \| "end"` | `"start"` | Text alignment within width |
| `lineHeight` | `number` | — | Line-height multiplier |
| `maxLines` | `number` | — | Ellipsize after `N` lines (requires wrap width) |
| `onMeasure` | `(event: StageMeasureEvent) => void` | — | Fires with measured `{ width, height }` |

### `<Image>` and `<Preload>`

- **`<Image>`**: Decodes PNG, JPEG, WebP, GIF, and SVG files off the compositor thread (`ShapeProps`, `MotionProps`, `PointerHandlers`, `DragProps`, `PassThroughProps`, `CursorProps`, `ShaderProps`, `ElementProps<ImageProps>`):
  - `src: string` (required; relative to stage entry or imported asset)
  - `fit?: "fill" | "contain" | "cover"` (`"fill"` default)
  - `preload?: boolean` (retains decoded GPU texture while mounted; requires `"image-preload"`)
  - `onLoad?: (event: StageLoadEvent) => void`, `onError?: (event: StageErrorEvent) => void`
- **`<Preload sources={string[]} size={number} />`**: Decodes and caches image assets ahead of first mount.

### `<Instances>` and GPU Packing

Hardware-instanced rounded rectangles rendered in a single GPU pass (`glDrawElementsInstanced`) with 16×16 spatial chunk culling and `O(1)` spatial hit-testing.

```ts
export interface InstanceItem {
  x: number; y: number; width: number; height: number;
  fill: Color;
  radius?: number;
  borderWidth?: number;
  phase?: number; // animation phase offset (radians) when pulse > 0
  meta?: number;  // normalized hue/metadata (0..1)
}

export function packInstances(items: readonly InstanceItem[]): Float32Array;
export function encodeInstances(input: Float32Array | readonly InstanceItem[]): string;
```

- `InstancesProps`: `width`, `height`, `instances?: readonly InstanceItem[]`, `data?: Float32Array | string`, `borderColor?: Color`, `pulse?: number` (GPU breathing speed, `0` = zero idle cost), plus `TransformProps`, `MotionProps`, `PointerHandlers`, `PassThroughProps`, `CursorProps`, `ElementProps<InstancesProps>`. `StagePointerEvent.instance` reports the hit index (`-1` in gaps).

### `<Web>`

Offscreen Chromium (CEF) browser node (`ShapeProps`, `MotionProps`, `CursorProps`, `ShaderProps`, `ElementProps<WebProps>`):

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `src` | `string` | required | `.tsx`/`.jsx`/`.js` React DOM module, `.html` file, directory, or URL |
| `props` | `unknown` | — | JSON-serializable props synced to `proscenium/page` |
| `focusable`, `interactive` | `boolean` | `true` | Input focus & pointer participation |
| `autoFocus` | `boolean` | `false` | Takes keyboard focus when visible with non-zero opacity |
| `frameTag` | `number` | — | Frame sync tag (`1..4095`) paired with `tagFrames()` from `proscenium/page` |
| `scrollAxis` | `ScrollAxis` | — | Touch scroll consumption |
| `onMessage` | `(name: string, value: unknown) => void` | — | Receives messages sent via `send(name, value)` |
| `onLoad`, `onError`, `onPointerDown` | handlers | — | Page lifecycle & input callbacks |

## Camera, Plane & Chrome Components

- **`<Camera>`**: `{ output?: string; x?: number; y?: number; zoom?: number; rotation?: number; minZoom?: number; maxZoom?: number; transition?: Motion }`. (`rotation` in degrees; omit `output` to target all outputs without their own camera.)
- **`<Background>`**: Infinite plane with `fill?: Color`, `grid?: Grid`, `pan?: boolean` (native drag/scroll camera panning with momentum), `x`, `y`, `transform`, `opacity`, `visible`, `backface`, `MotionProps`, `PointerHandlers`, `CursorProps`, `ShaderProps`.
- **`<Screen>`**: `{ output?: string; x?: number; y?: number; transform?: Transform; opacity?: number; visible?: boolean; backface?: "visible" | "hidden"; MotionProps; children?: ReactNode }`. Renders in output logical pixels unaffected by `Camera`.
- **`<Reserve>`**: `{ output?: string; top?: number; right?: number; bottom?: number; left?: number }`. Shrinks `output.workArea` by the reserved edges.

## Input Binding Components

```ts
export type ModifierName = "super" | "logo" | "shift" | "ctrl" | "control" | "alt";
export type BindingAction = "move" | "resize" | "pan" | "zoom";
```

- **`<Shortcut>`**: `{ keys: string; repeat?: boolean; whileLocked?: boolean; onPress?: () => void; onRelease?: () => void }`. (`keys` uses `"Super+Shift+Return"`, named keysyms like `"minus"`, or `"code:N"` xkb keycodes.)
- **`<PointerBinding>`**: `{ button?: "left" | "right" | "middle" | number; modifiers?: ModifierName | ModifierName[]; action?: "move" | "resize" | "pan"; onDown?; onMove?; onUp? }`.
- **`<WheelBinding>`**: `{ modifiers?: ModifierName | ModifierName[]; action?: "pan" | "zoom"; onWheel?: (event: StageWheelEvent) => void }`.
- **`<GestureBinding>`**: `{ gesture: "swipe" | "pinch" | "hold"; fingers?: number; modifiers?: ModifierName | ModifierName[]; action?: "pan" | "zoom"; onBegin?; onUpdate?; onEnd? }`.
