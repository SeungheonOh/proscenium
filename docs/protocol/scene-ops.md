# Protocol v3: Scene Ops, Wire Props & Events

Every `{ "type": "commit", "ops": [...] }` applies a deterministic sequence of retained scene mutations validated against [`src/stage/link.c`](../src/stage/link.c), [`src/ui/scene.c`](../src/ui/scene.c), and [`src/ui/props.c`](../src/ui/props.c). Invalid individual ops are rejected cleanly while valid ops in the same batch still commit.

![Retained compositor state mutated by commit ops](/diagrams/scene-ops-model.svg)

## Commit Operations (`Op`)

### `reset` & `shader`

`reset` clears all top-level children attached to root (`0`). `shader` registers or updates a reusable GLSL ES 1.0 shader in the compositor registry and schedules driver compilation:

```json
{
  "op": "shader",
  "id": "ring-v1",
  "stage": "paint",
  "uniforms": { "tint": 4, "width": 1 },
  "gate": "width",
  "source": "vec4 paint(vec2 p) { return tint * width; }"
}
```

With `effect-velocity`, set `reads.velocity` to the name of a four-component
effect uniform. The compositor supplies the projected center's x and y
velocity, speed in local units per second and the frame interval in seconds.
Bind four zeros for fallback when the feature is absent.

### `create`, `set`, `insert` & `remove`

Nodes use positive integer IDs (`id > 0`) under root `parent = 0`. Passing `null` for a property in `set` resets it to its default; omitting `before` (`before: null`) in `insert` appends at the end of `parent`'s children. Removing a node with an active `exit` target plays the exit transition before freeing it.

```json
[
  { "op": "create", "id": 42, "type": "window", "props": { "window": 3, "x": 40, "y": 40 } },
  { "op": "insert", "parent": 0, "id": 42, "before": null },
  { "op": "set", "id": 42, "props": { "opacity": 0.9, "transition": { "type": "instant" } } },
  { "op": "remove", "parent": 0, "id": 42 }
]
```

---

## Node Kinds & Allowed Props (`KINDS[]`)

The shared **Transform** set comprises `x`, `y`, `transform`, `opacity`, `originX`, `originY`, `visible`, `backface`, `minZoom`, `maxZoom`, `lodFade`, `cull`. The shared **Box** set comprises `width`, `height`, `radius`.

| Wire Type | Accepted Wire Properties |
| --- | --- |
| `gpu` | Transform, Box, `draggable`, `interactive`, `cursor`, `scrollAxis`. Receives [GPU packets](../GPU-PACKET.md). |
| `surface` | `slot`, `width`, `height`. Direct child of a [GPU viewport](../GPU.md). |
| `group` | Transform, Box, `clip`, `draggable`, `interactive`, `cursor`, `scrollAxis` (SDK compiles `<Rect>` and `<Box>` into `group` + `boxPaint`) |
| `text` | Transform, `width`, `text`, `markup`, `font`, `fontSize`, `fontWeight`, `fontVariations`, `fontFeatures`, `opticalSize`, `letterSpacing`, `hinting`, `contrast`, `subpixel`, `italic`, `color`, `align`, `lineHeight`, `maxLines`, `draggable`, `interactive`, `cursor` |
| `image` | Transform, Box, `src`, `fit`, `draggable`, `interactive`, `cursor`, `preload` |
| `web` | Transform, Box, `src`, `data`, `revision`, `focusable`, `interactive`, `autoFocus`, `frameTag`, `cursor`, `scrollAxis` |
| `window` | Transform, Box, `window`, `fullscreen`, `maximized`, `tiled`, `focusable`, `interactive`, `movable`, `resizable`, `resizeRequest`, `resizeBorder`, `scrollAxis`, `scrollTouchpad`, `scrollMouse`, `frameFit` |
| `background` | `x`, `y`, `transform`, `opacity`, `visible`, `backface`, `pan`, `cursor` (paint shaders only) |
| `camera` | `output`, `x`, `y`, `zoom`, `rotation`, `minZoom`, `maxZoom` |
| `screen` | `output`, `x`, `y`, `transform`, `opacity`, `visible`, `backface` |
| `reserve` | `output`, `top`, `right`, `bottom`, `left` |
| `shortcut` | `key`, `modifiers`, `repeat`, `whileLocked` |
| `pointer-binding` | `button`, `modifiers`, `action` |
| `wheel-binding` | `modifiers`, `action` |
| `gesture-binding` | `gesture`, `fingers`, `modifiers`, `action` |
| `mirror` | Transform, Box, `window` |
| `instances` | Transform, Box, `data`, `color`, `pulse`, `interactive`, `cursor` |

---

## Wire Property Specifications (`PROP_SPECS`)

| Property | Wire Type | Animated (Tolerance) | Default & Valid Values |
| --- | --- | --- | --- |
| `x`, `y` | number | yes (`1e-2`) | `0` |
| `width`, `height` | number | yes (`1e-2`) | unset |
| `transform` | tuple[] | yes (`1e-3`) | `[]` (`translate`, `scale`, `rotate`, `skew`, `perspective`, `matrix`) |
| `rotation` | number (rad) | yes (`1e-3`) | `0` |
| `opacity` | number | yes (`1e-3`) | `1` |
| `originX`, `originY` | number | no | `0.5` |
| `visible` | boolean | no | `true` |
| `backface` | enum | no | `"visible"` (`"visible"`, `"hidden"`) |
| `color` | `[r,g,b,a]` | yes (`1e-3`) | `[0, 0, 0, 0]` |
| `radius` | number | yes (`1e-2`) | `0` |
| `clip` | boolean | no | `false` |
| `window`, `button`, `fingers`, `maxLines` | integer | no | `button: 272`, `fingers: 3` |
| `fullscreen`, `maximized`, `tiled`, `movable`, `resizable`, `draggable`, `pan`, `repeat`, `italic`, `markup`, `autoFocus`, `resizeRequest`, `whileLocked`, `preload`, `cull` | boolean | no | `false` |
| `focusable`, `interactive` | boolean | no | `true` |
| `output`, `key`, `text`, `font`, `src`, `data` | string | no | unset |
| `zoom` | number (log) | yes (`1e-4`) | `1` (`minZoom: 0.05`, `maxZoom: 8`) |
| `modifiers` | `Modifier[]` | no | `[]` |
| `gesture` | enum | no | `"swipe"` (`"swipe"`, `"pinch"`, `"hold"`) |
| `action` | enum | no | `"none"` (`"none"`, `"move"`, `"resize"`, `"pan"`, `"zoom"`) |
| `fontSize`, `fontWeight`, `lineHeight`, `revision`, `frameTag` | number | no | `fontSize: 14`, `fontWeight: 400` |
| `fontVariations`, `fontFeatures` | comma-separated OpenType settings with four-character tags | no | font defaults |
| `opticalSize`, `letterSpacing` | points (0 for auto), logical pixels | no | font default, 0 |
| `hinting`, `contrast`, `subpixel` | `auto` / `slight` / `none`, number (0.5 to 2), boolean | no | `auto`, adaptive, false |
| `align` | enum | no | `"start"` (`"start"`, `"center"`, `"end"`) |
| `fit` | enum | no | `"fill"` (`"fill"`, `"contain"`, `"cover"`) |
| `top`, `right`, `bottom`, `left` | number | no | `0` |
| `cursor` | enum | no | inherited (`"none"`, `"default"`, `"pointer"`, `"text"`, `"crosshair"`, `"move"`, `"grab"`, `"grabbing"`, `"not-allowed"`, `"help"`, `"wait"`, `"progress"`, `"zoom-in"`, `"zoom-out"`, `"ew-resize"`, `"ns-resize"`, `"nwse-resize"`, `"nesw-resize"`) |
| `scrollAxis` | enum | no | unset (`"none"`, `"vertical"`, `"horizontal"`, `"both"`) |
| `lodFade`, `pulse`, `resizeBorder`, `scrollTouchpad`, `scrollMouse` | number | no | `lodFade: 0.25`, `pulse: 0`, `resizeBorder: 0` |
| `frameFit` | enum | no | `"auto"` (`"auto"`, `"stretch"`, `"anchor"`) |

### Special Node Keys (`decode_props`)

- **`shaders`**: Array (max `8` per node; at most 1 `filter` and 1 `effect`) of `{ id, shader, uniforms?, transition?, layer?, area?, time? }`.
- **`transition`**: `Motion` or `{ default?: Motion, [channel]: Motion }`.
- **`initial` / `exit`**: Initial or unmount property targets (`exit` accepts nested `{ transition }`).
- `layoutId` links departing and entering nodes across a commit. It carries position and velocity between parent spaces.
- With `interactions`, a visual node's `interaction` object can hold `press`, `focus`, `hover` and `progress: { id, to }` targets in descending priority for each animated property. Optional `pressed` and `focused` booleans add keyboard state. On a gesture or pointer binding, `interaction: { id, axis, distance }` drives all matching progress targets. IDs are strings of 1–120 bytes. See [input-driven motion](/sdk/motion-shaders-layouts#input-driven-motion).
- **`animate`**: Array of keyframe tracks `{ prop, from?, values, times?, ease?, duration, delay?, repeat?, alternate?, add?, key? }`.
- With `progress-snap`, a driver accepts `interaction.snap` with optional `points` (increasing stops from 0 to 1), `threshold` (fraction between adjacent stops) and `projection` (seconds of momentum). The defaults are `[0, 1]`, `0.5` and `0.15`.
- **`handlers`**: String array of subscribed event names from `EVENT_NAMES[]`.

### `<Instances>` Binary Stride (`data`)

`data` is base64-encoded little-endian `float32` records, **12 floats (48 bytes)** per instance:

`[x, y, width, height, r, g, b, a, radius, borderWidth, phase, meta]`

---

## Wire Event Names (`EVENT_NAMES[]`)

The compositor emits `{ "type": "event", "node": id, "name": "...", ...fields }` only for event names subscribed in `handlers`:

- With `gpu-v1`, `frame` carries `time` in seconds after a visible submission. A pointer hit on a registered object can carry `object-id`.
- **Pointer**: `pointerdown`, `pointermove`, `pointerup`, `pointerenter`, `pointerleave`, `wheel`
- **Bindings**: `press`, `release`, `down`, `move`, `up`, `begin`, `update`, `end`, `snap` (with `progress-snap`, the release `value` and selected `destination` on a completed drag or gesture)
- **Window requests**: `moverequest`, `resizerequest`, `fullscreenrequest`, `maximizerequest`, `minimizerequest`, `activaterequest`
- **Direct manipulation**: `dragstart`, `drag`, `dragend`, `resizestart`, `resize`, `resizeend`
- **Content lifecycle**: `measure`, `load`, `error`, `message`

Payload fields use kebab-case on the wire (`screen-x`, `screen-y`, `world-x`, `world-y`, `local-x`, `local-y`, `click-count`, `related-target`, `grab-x`, `grab-y`, `warped`, `edges`, `instance`, `dx`, `dy`, `scale`, `rotation`, `cancelled`, `value`, `width`, `height`, `message`).
