# Components & Props (`proscenium`)

A Proscenium **stage** is a React tree whose host elements represent compositor scene nodes rather than DOM nodes. Every render batch (including `useLayoutEffect` and `onLayout` adjustments) travels to the C compositor in one atomic commit, so intermediate states never appear on screen.

![Retained scene tree and pointer coordinate spaces](/diagrams/scene-coordinates.svg)

## Package Entrypoints

| Package | Role |
| --- | --- |
| `proscenium` | Scene components, compositor hooks, imperative actions, motion, transforms, shaders, tiling layouts |
| `proscenium/ui` | Theme tokens, `StyleSheet` styling, focus manager, UI controls, split/dock containers |
| `proscenium/page` | Browser-side React DOM bridge for `<Web>` modules (`mount`, `send`, `tagFrames`, `webBaseCss`) |
| `proscenium/genui` | Streaming `json-render` UI catalog, `Surface`, `GeneratedView`, and `MarkdownView` |
| `proscenium/runtime` | Stage bundler (`esbuild`), `inotify` watcher, hot-reload session, and fallback boundary |
| `proscenium/remote` | `<proscenium-remote>` browser element, WebCodecs client, touch/IME/HUD controllers |

---

## Shared Component Contracts

Most visual scene primitives share common property groups for transforms, box geometry, animations, shaders, flex sizing, and pointer interaction.

### Transform, Visibility & Level of Detail (`TransformProps`)

Transforms compose down the scene tree as 4×4 matrices about `(originX, originY)`. Because pointer hit-testing projects coordinates through the inverse scene matrix, transformed, rotated, and perspective-tilted windows remain pixel-exact under the cursor.

| Prop | Type | Default | Semantics |
| --- | --- | --- | --- |
| `x`, `y` | `number` | `0` | Top-left offset in parent coordinates (`Box` overrides when in flow) |
| `transform` | `Transform` | — | Matrix operation or list applied last-first (`[perspective(900), rotateY(12)]`) |
| `opacity` | `number` | `1` | Alpha multiplier (`0..1`); multiplies children unless an `effectShader` is present |
| `originX`, `originY` | `number` | `0.5` | Fractional pivot inside the node's own box (`0..1`) |
| `visible` | `boolean` | `true` | Skips rendering and input while preserving node state and identity |
| `backface` | `"visible" \| "hidden"` | `"visible"` | Culls back-facing 3D planes/cards when turned past `90°` |
| `minZoom`, `maxZoom` | `number` | — | Semantic zoom LOD thresholds hiding subtrees outside camera zoom range |
| `lodFade` | `number` | `0.25` | Smooth cross-fade band around `minZoom` / `maxZoom` |
| `cull` | `boolean` | `false` | Explicitly frustum-culls sized subtrees off-screen in C |

### Decoration & Box Shape (`ShapeProps`)

| Prop | Type | Semantics |
| --- | --- | --- |
| `width`, `height` | `number \| "${number}%"` | Box dimensions in logical pixels (percentages resolve inside `<Box>`) |
| `radius` | `number` | Rounded corner radius clipped in shaders (`boxPaint`) |
| `border` | `{ width?: number; color?: Paint }` | Inward stroke, following the rounded edge under transforms. `color` also accepts a gradient `{ from, to, angle }` |
| `shadow` | `{ color?; blur?; x?; y?; spread? }` | One soft shadow. Use `shaders={elevation(12)}` for separate ambient and contact shadows |
| `blur` | `number` | Dual Kawase frosted-glass blur over content rendered behind the node |

With `clip`, descendants are drawn and picked inside the same transformed
outline. A border, a clipped child and a matching instance share the same
coverage at rounded corners. See [materials and lighting](./motion-shaders-layouts.md#materials-and-lighting)
for finishes that sample the scene behind a node.

### Animation, Shaders, Input & Layout Item Props

Use `whileHover`, `whilePress` and `whileFocus` for
[input-driven motion](./motion-shaders-layouts.md#input-driven-motion).
Pointer feedback can run without a React state update.

- **Motion (`MotionProps`)**: `transition` (global or per-prop `Motion`), `initial` (mount-time starting values), `exit` (unmount animation values + optional override `transition`), `layoutId` (carries in-flight visual state across commits/parents, max 120 bytes), and `animate` (keyframe track or array).
- **Shaders (`ShaderProps`)**: `shaders?: Shading[]` attaches custom `paintShader`, `filterShader`, or `effectShader` instances; `onError` reports GLSL compile diagnostics with local line numbers.
- **Pointer & Drag**: `cursor` inherits down the tree (`"none"`, `"pointer"`, `"text"`, `"grab"`, etc.); `interactive={false}` lets pointer presses pass through to nodes behind while allowing children to remain interactive; `draggable` moves nodes natively in C without round trips until `onDragEnd`.
- **Flex & Identity**: Every layout node accepts `ref?: Ref<StageElement>`, `onLayout?: (layout: LayoutBox) => void`, `style?: Style<P>` (arrays skip falsy items), and Yoga item props (`flexGrow`, `flexShrink`, `flexBasis`, `alignSelf`, `position`, `margin*`, `min*`/`max*`, `aspectRatio`, `display`).

---

## Window & Display Primitives

### `<Window>`

Binds a mapped Wayland or Xwayland window into the scene tree. Setting `width` and `height` sends an explicit `xdg_toplevel` configure request to the client; omitting them lets the client keep its preferred size. Removing a `<Window>` that declares `exit` animates out from the client's final buffer even after the process exits.

| Prop | Type | Default | Semantics |
| --- | --- | --- | --- |
| `window` | `number` | required | Window ID returned by `useWindows()` |
| `movable` | `boolean` | `false` | Enables compositor `"move"` bindings and client-initiated move requests |
| `resizable` | `boolean \| "request"` | `false` | `true` resizes natively in C; `"request"` emits `onResize*` bounds without mutating props |
| `resizeBorder` | `number` | `0` | Invisible outer resize band width (`18px` corners) in local coordinates (`"resize-border"`) |
| `frameFit` | `"auto" \| "stretch" \| "anchor"` | `"auto"` | Controls display of buffers whose size lags a box animation (`"frame-fit"`) |
| `scrollTouchpad`, `scrollMouse` | `number` | — | Per-window scroll speed multipliers (`"scroll-settings"`) |
| `dim` | `number` | `0` | Content darkening filter (`0..1`) without altering decorations |
| `fullscreen`, `maximized`, `tiled` | `boolean` | `false` | State flags sent in client configure events (`tiled` hides CSD shadows) |
| `focusable`, `interactive` | `boolean` | `true` | Controls keyboard focus eligibility and pointer delivery |
| `scrollAxis` | `ScrollAxis` | — | Touch scroll directions claimed by this node |

Client-side decoration requests and manipulation fire `onDragStart` / `onDrag` / `onDragEnd`, `onResizeStart` / `onResize` / `onResizeEnd`, `onMoveRequest`, `onResizeRequest`, `onFullscreenRequest`, `onMaximizeRequest`, `onMinimizeRequest`, and `onActivateRequest` (unhandled activation requests focus the window directly).

### `<Mirror>`

Draws a secondary live view of `window` at any size or 3D transform with full decorations and `dim` support. Mirrors never accept input and never send client configure events, making them suitable for task switchers, exposés, and picture-in-picture thumbnails.

### `<Group>`, `<Rect>`, `<Box>`, and `<Spacer>`

- **`<Group>`**: Transform container (`TransformProps`, `MotionProps`, `ShaderProps`, `PointerHandlers`, `DragProps`). Setting `width` and `height` enables pivot scaling, `clip={true}`, and bounding-box hit-testing when pointer handlers are attached.
- **`<Rect>`**: `<Group>` plus rounded visual box properties (`fill?: Paint`, `border`, `shadow`, `blur`, `clip`).
- **`<Box>`**: `<Rect>` running Yoga flexbox layout over children (`flexDirection`, `flexWrap`, `justifyContent`, `alignItems`, `alignContent`, `gap`, `rowGap`, `columnGap`, `padding*`).
- **`<Spacer>`**: Flexible filler expanding along `<Box>` main axis free space.

```tsx
<Box
  x={12}
  y={12}
  width={output.width - 24}
  height={36}
  paddingX={10}
  alignItems="center"
  fill="#ffffffcc"
  blur={18}
  radius={10}
>
  <Text size={13} weight={600}>{windowTitle}</Text>
  <Spacer />
  <Text size={12} color="#575a55">{clock}</Text>
</Box>
```

### `<Text>`

Laid out and rasterized via Pango + Cairo on the compositor's media worker thread. Unmeasured text triggers a single batched measurement round-trip before commit so multi-line layouts never jump between frames. Nested `<Text>` children style inline spans (`color`, `font`, `size`, `weight`, `italic`).

| Prop | Type | Default | Semantics |
| --- | --- | --- | --- |
| `text` | `string` | — | String content (alternative to JSX text children) |
| `markup` | `boolean` | `false` | Enables Pango XML markup (`<b>`, `<i>`, `<span foreground="#c9512b">`) |
| `color` | `Color` | — | Text foreground color (avoid frame-by-frame animation; rasterizes glyphs) |
| `font` | `string` | — | Font family or comma-separated fallback list |
| `size` | `number` | `14` | Logical pixels. Use a scale transform while animating |
| `axes` | `Record<string, number>` | — | Variable font settings such as `{ wdth: 93, wght: 510 }` |
| `features` | `Record<string, boolean \| number>` | — | OpenType settings such as `{ tnum: true, liga: false }` |
| `opticalSize` | `"auto" \| number` | — | Set `opsz` in points. Auto uses three quarters of the logical size, independent of zoom |
| `letterSpacing` | `number` | 0 | Logical pixels between graphemes, including negative values |
| `hinting` | `"auto" \| "none" \| "slight"` | `"auto"` | Auto uses slight hinting for small text aligned to the pixel grid |
| `contrast` | `number` | adaptive | Glyph edge contrast from 0.5 to 2. A value of 1 leaves coverage unchanged |
| `subpixel` | `boolean` | false | Request LCD antialiasing for stationary opaque glyphs on a known horizontal RGB or BGR panel. Falls back to grayscale for transforms, offscreen effects and unknown panel orders |
| `weight` | `number \| "normal" \| "bold"` | `400` | Font weight |
| `italic` | `boolean` | `false` | Italic style |
| `width` | `Dimension` | — | Wrap width (`Box` supplies computed width when flex-sized) |
| `align` | `"start" \| "center" \| "end"` | `"start"` | Alignment within wrap box |
| `lineHeight` | `number` | — | Multiplier over natural font metrics |
| `maxLines` | `number` | — | Truncates with ellipsis when exceeding `N` lines |
| `onMeasure` | `(event: StageMeasureEvent) => void` | — | Reports `width`, `height` and, with the typography feature, the first `baseline` from the top of the layout |

```tsx
<Text font="Ubuntu Sans" size={24} axes={{ wdth: 93 }} opticalSize="auto"
  features={{ tnum: true }} letterSpacing={-.25}>{time}</Text>
```

Use a font that provides the requested axes and features. A font without
`tnum`, for example, may still give each digit a different width. The same
settings shape inline text, measurement, carets and selection. Hinting,
contrast and LCD masks only affect rasterization.

### `<Image>` and `<Preload>`

Decodes PNG, JPEG, WebP, GIF, and SVG off the main thread. Raster images exceeding output size decode downsampled in half-octave steps and re-decode sharper when zoomed in; SVG assets rasterize at target box size.

- **`src: string`**: Path relative to stage entry file or Vite/esbuild asset import.
- **`fit?: "fill" | "contain" | "cover"`**: Defaults to `"fill"`.
- **`preload?: boolean`**: Keeps GPU texture resident while mounted even when hidden or culled (up to 256 MB total budget; requires `"image-preload"`).
- **`onLoad` / `onError`**: Lifecycle callbacks (`StageLoadEvent` carries natural pixel dimensions).
- **`<Preload sources={string[]} size={number} />`**: Warms texture cache before visible nodes mount.

### `<Instances>`

Batch-renders thousands of uniform-shader rounded rectangles via `glDrawElementsInstanced` with 16×16 spatial chunk culling and `O(1)` spatial hit-testing (`StagePointerEvent.instance`). Each instance packs 12 `float32` values (48 bytes): `[x, y, width, height, r, g, b, a, radius, borderWidth, phase, meta]`.

- Pass declarative `instances?: InstanceItem[]`, or pre-pack off-render with `packInstances(items)` / `encodeInstances(items)` passed to `data`.
- `borderColor?: Color` styles stroked borders across instances with `borderWidth > 0`.
- `pulse?: number` drives continuous GPU breathing modulated by per-instance `phase` (`0` draws zero idle frames).

### `<Web>`

Embeds an offscreen Chromium (CEF) browser surface composited with full transforms, corner radius clipping, backdrop blur, and input routing.

| Prop | Type | Semantics |
| --- | --- | --- |
| `src` | `string` | React DOM `.tsx` module, `.html` file, built directory, or HTTP(S) URL |
| `props` | `unknown` | JSON props synced dynamically to `proscenium/page` without reloading |
| `focusable`, `interactive` | `boolean` | Keyboard focus and pointer participation (defaults `true`) |
| `autoFocus` | `boolean` | Acquires keyboard focus on reveal when visible and non-transparent |
| `frameTag` | `number` | Tags frames (`1..4095`) paired with `tagFrames()` so geometry moves lock to page repaints |
| `scrollAxis` | `ScrollAxis` | Touch scroll capture mode (`"none"` releases drags for canvas drawing tools) |
| `onMessage` | `(name, value) => void` | Receives messages dispatched from `send(name, value)` inside the page |

---

## Camera, Plane & Chrome Components

- **`<Camera>`**: `{ output?: string; x?: number; y?: number; zoom?: number; rotation?: number; minZoom?: number; maxZoom?: number; transition?: Motion }`. Moves an output's viewport over world space (`rotation` in degrees). Omit `output` to drive every output without its own `<Camera>`.
- **`<Background>`**: Infinite background plane with `fill`, `grid` (`{ kind: "dots" | "lines" | "none", color?, spacing?, size? }`), and `pan?: boolean` (enables native pointer/scroll camera panning with decay momentum).
- **`<Screen>`**: `{ output?: string; ... }`. Pins UI in output logical pixels independent of camera pan or zoom.
- **`<Reserve>`**: `{ output?: string; top?; right?; bottom?; left? }`. Subtracts chrome thickness from `output.workArea` for tiling stages.

---

## Global Input Bindings

- **`<Shortcut>`**: Consumes matching keyboard chords (`"Super+Shift+Return"`, `"Super+minus"`, or layout-independent `"code:20"`) before focused clients. `repeat` enables auto-repeat while held; `whileLocked` allows media/OSD keys while session-locked.
- **`<PointerBinding>`**: Binds modifier + button combinations (`"left" | "right" | "middle" | evdev`). Built-in `action` (`"move" | "resize" | "pan"`) runs synchronously in C; custom handlers receive `onDown`, `onMove`, and `onUp` with `event.window`.
- **`<WheelBinding>`**: Binds modifier + scroll wheel (`action: "pan" | "zoom"` or `onWheel`).
- **`<GestureBinding>`**: Binds touchpad `swipe`, `pinch`, or `hold` with exact finger count (`fingers`, `modifiers`, `action: "pan" | "zoom"`, or `onBegin` / `onUpdate` / `onEnd`).
- Pointer and gesture bindings can share a `progress` ID, choose stops with `snap` and report the selection with `onSnap`. See [input-driven motion](/sdk/motion-shaders-layouts#input-driven-motion).
