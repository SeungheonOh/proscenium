# Scene operations

A `commit` applies an ordered list of operations before the next frame. Each valid operation takes effect, even if another fails. The compositor reports the number rejected and the first error.

This first commit draws a text label 24 pixels from the top left. Serialize the whole object on one line.

```json
{
  "type": "commit",
  "ops": [
    { "op": "reset" },
    {
      "op": "create", "id": 1, "type": "text",
      "props": {
        "text": "Connected", "x": 24, "y": 24,
        "color": [1, 1, 1, 1], "handlers": ["pointerdown"]
      }
    },
    { "op": "insert", "parent": 0, "id": 1, "before": null }
  ]
}
```

## Operations

| `op` | Fields and effect |
| --- | --- |
| `reset` | Clears root children without playing exits. Shader definitions survive. |
| `shader` | Registers an immutable [definition](#shaders). Reuse an ID only for an identical definition. |
| `create` | Creates a detached node with a unique positive integer `id`, `type` and `props`. |
| `insert` | Attaches or moves `id` under `parent` (`0` is the root). Set `before` to a sibling ID or `null` to append. Later children paint on top. |
| `set` | Patches `props` on `id`. `null` resets a field. Omitting it preserves its value. |
| `remove` | Removes `id` from `parent` and frees all IDs in its subtree immediately. A node with `exit` can keep drawing until it settles. |

[![An invalid set on node 9 leaves the text on node 1 visible.](../public/diagrams/scene-ops-model.svg)](../public/diagrams/scene-ops-model.svg)

## Node types

Use the names below in `create.type`. A node ID identifies a scene object. A `window` property identifies a client from the [snapshot](./messages.md#snapshot).

Most visual nodes accept these two groups of fields.

- **Transform** — `x`, `y`, `transform`, `opacity`, `originX`, `originY`, `visible`, `backface`, `minZoom`, `maxZoom`, `lodFade`, `cull`.
- **Box** — `width`, `height`, `radius`.

| Type | Properties |
| --- | --- |
| `group` | Transform, Box, `clip`, `draggable`, `interactive`, `cursor`, `scrollAxis` |
| `text` | Transform, `width`, `text`, `markup`, `font`, `fontSize`, `fontWeight`, `italic`, `color`, `align`, `lineHeight`, `maxLines`, `draggable`, `interactive`, `cursor` |
| `image` | Transform, Box, `src`, `fit`, `draggable`, `interactive`, `cursor`, `preload` |
| `web` | Transform, Box, `src`, `data`, `revision`, `focusable`, `interactive`, `autoFocus`, `frameTag`, `cursor`, `scrollAxis` |
| `window` | Transform, Box, `window`, `fullscreen`, `maximized`, `tiled`, `focusable`, `interactive`, `movable`, `resizable`, `resizeRequest`, `resizeBorder`, `scrollAxis`, `scrollTouchpad`, `scrollMouse`, `frameFit` |
| `mirror` | Transform, Box, `window` |
| `instances` | Transform, Box, `data`, `color`, `pulse`, `interactive`, `cursor` |
| `background` | `x`, `y`, `transform`, `opacity`, `visible`, `backface`, `pan`, `cursor` |
| `camera` | `output`, `x`, `y`, `zoom`, `rotation`, `minZoom`, `maxZoom` |
| `screen` | `output`, `x`, `y`, `transform`, `opacity`, `visible`, `backface` |
| `reserve` | `output`, `top`, `right`, `bottom`, `left` |
| `shortcut` | `key`, `modifiers`, `repeat`, `whileLocked` |
| `pointer-binding` | `button`, `modifiers`, `action` |
| `wheel-binding` | `modifiers`, `action` |
| `gesture-binding` | `gesture`, `fingers`, `modifiers`, `action` |

### Values and defaults

Use [wire units](./overview.md#wire-units). Numeric properties must have magnitude below 10¹². The [property table in C](https://github.com/SeungheonOh/proscenium/blob/master/src/ui/props.c) defines each type and default.

<details>
<summary>Numbers, strings and booleans</summary>

| Property | Default or format |
| --- | --- |
| `x`, `y`, `rotation`, `radius`, `resizeBorder`, `pulse` and reserve edges | 0 |
| `opacity`, `originX`, `originY` | 1, 0.5, 0.5 |
| `width`, `height`, `lineHeight`, `revision`, `frameTag` | Unset |
| `scrollTouchpad`, `scrollMouse` | Inherit device settings |
| `zoom`, `minZoom`, `maxZoom`, `lodFade` | 1 (positive), 0.05, 8, 0.25 |
| `fontSize`, `fontWeight`, `color` | 14 px, 400 and black for text. Instance borders default to transparent. |
| `window`, `maxLines`, `button`, `fingers` | Nonnegative integers. `button` defaults to 272 and `fingers` to 3. |
| `output`, `key`, `text`, `font`, `src`, `data` | Strings, unset by default |
| `visible`, `focusable`, `interactive` | True. Other boolean fields default to false. |

`web.data` contains JSON text. `instances.data` contains base64-encoded records of 12 little-endian float32 values (48 bytes). The order is `x`, `y`, `width`, `height`, `r`, `g`, `b`, `a`, `radius`, `borderWidth`, `phase`, `meta`.

</details>

<details>
<summary>Allowed names</summary>

| Field | Values, default first unless noted |
| --- | --- |
| `backface` | `visible`, `hidden` |
| `align` | `start`, `center`, `end` |
| `fit` | `fill`, `contain`, `cover` |
| `frameFit` | `auto`, `stretch`, `anchor` |
| `gesture` | `swipe`, `pinch`, `hold` |
| `action` | `none`, `move`, `resize`, `pan`, `zoom` |
| `modifiers` | Array of `shift`, `control`, `alt`, `logo`. Defaults to `[]`. |
| `scrollAxis` | Unset by default. `none`, `vertical`, `horizontal`, `both` |
| `cursor` | Inherited. `none`, `default`, `pointer`, `text`, `crosshair`, `move`, `grab`, `grabbing`, `not-allowed`, `help`, `wait`, `progress`, `zoom-in`, `zoom-out`, `ew-resize`, `ns-resize`, `nwse-resize`, `nesw-resize` |

</details>

<details>
<summary>Transforms</summary>

`transform` is an array of up to 32 tuples. Apply the last first about `originX` and `originY`. Positive y points down, positive z toward the viewer.

| Tuple | Meaning |
| --- | --- |
| `["translate", x, y, z]` | Offset |
| `["scale", x, y, z]` | Scale factors |
| `["rotate", x, y, z, angle]` | Turn about the given axis in radians |
| `["skew", ax, ay]` | Slant in radians |
| `["perspective", distance]` | Projection distance, 0 disables |
| `["matrix", …]` | 16 numbers in column-major order |

Matching lists interpolate by parameter. If one list is a prefix, the compositor pads it with identity transforms. Incompatible lists change instantly.

</details>

## Motions

Use a `transition` **map** on a node. Each key is an animated property or `default`. A new map replaces the old one and applies to values in the same operation. For example, fade the label to half opacity.

```json
{
  "type": "commit",
  "ops": [{
    "op": "set", "id": 1,
    "props": {
      "transition": { "opacity": { "type": "tween", "duration": 0.2 } },
      "opacity": 0.5
    }
  }]
}
```

Animated fields are `x`, `y`, `width`, `height`, `transform`, `opacity`, `radius`, `color` and shader uniforms. Camera targets also support `rotation` and logarithmic `zoom`. A `camera` **message** takes a single motion.

| Motion `type` | Fields |
| --- | --- |
| `instant` | Apply immediately |
| `spring` | Positive `stiffness` (170), `damping` (26), `mass` (1). Optional initial `velocity` in units per second. |
| `tween` | Positive `duration` (0.25). `ease` is a cubic Bézier `[x1, y1, x2, y2]` or `null` for linear. |
| `curve` | As `tween`, with 2–1,024 equally spaced `points` in place of `ease` |
| `decay` | Positive `duration` (time constant, 0.325) and `rest` (distance, 0.5) |

All timed motions accept a nonnegative `delay`. Tweens and curves accept `repeat`, from 0 to 10,000 extra runs or `"forever"`.

### Mount and removal

- `initial` sets starting values on `create`. The compositor ignores it on `set`.
- `exit` sets removal targets. Its optional `transition` replaces the node’s map for the exit.
- `layoutId` (up to 120 bytes) transfers displayed motion when a node replaces another in the same commit. Windows default to `window:<id>`.

### Keyframes

`animate` replaces the node’s list of up to 32 tracks. This fragment adds a shake to the current x position.

```json
{
  "animate": [{
    "id": "shake-1", "property": "x",
    "keyframes": [0, -14, 8, 0], "duration": 0.32,
    "composite": "add"
  }]
}
```

Reuse a track `id` (string or nonnegative integer) to keep its start time. Change it to replay. Supply 2–1,024 `keyframes` matching the `property` type, including `shaders.<use-id>.<uniform>`. Camera nodes do not take tracks.

<details>
<summary>Timing options</summary>

| Field | Meaning |
| --- | --- |
| `offsets` | One per frame, increasing from 0 to 1. Defaults to even spacing. |
| `duration`, `delay` | Seconds per iteration (1) and before playback (0) |
| `ease` | Optional cubic Bézier per iteration |
| `iterations` | 1–1,000,000 or `"forever"` |
| `direction` | `normal`, `reverse`, `alternate` or `alternate-reverse` |
| `composite` | `replace` or `add`. Additive transforms append to the list. |

</details>

## Shaders

Register a shader before its first use. Each use has a separate ID, unique on the node. This `ops` array defines a paint and attaches it to the label.

```json
[
  {
    "op": "shader", "id": "wash-v1", "stage": "paint",
    "uniforms": { "tint": 4 },
    "gate": { "uniform": "tint", "component": 3 },
    "source": "vec4 paint(vec2 p) { return vec4(tint.rgb * tint.a, tint.a); }"
  },
  {
    "op": "set", "id": 1,
    "props": {
      "shaders": [{
        "id": "wash", "shader": "wash-v1",
        "uniforms": { "tint": [0.1, 0.2, 0.3, 0.8] }
      }]
    }
  }
]
```

`group`, `text`, `image`, `web`, `window`, `mirror` and `background` take up to eight uses, including at most one filter and one effect. Groups cannot take filters. Backgrounds take only paints.

<details>
<summary>Shader definition</summary>

- `id` uses 1–64 ASCII letters, digits or `_-.:`. `source` is up to 64 KiB of [GLSL ES 1.0](../sdk/motion-shaders-layouts.md#shaders). `stage` selects `paint`, `filter` or `effect`.
- `uniforms` maps up to 16 names to widths 1, 2 or 4. Start with a letter and use up to 32 letters, digits or underscores. Avoid built-ins and the prefixes `gl_`, `u_`, `v_`, `a_` and `stage_`.
- `reads` declares `time`, `pointer`, `output`, `backdrop` or `local`. Only paints and effects can read the backdrop. A paint can specify `{ "backdrop": { "blur": "uniformName" } }`. Only effects sampling content at the current position may set `local`.
- `gate` accepts a component `{ uniform, component? }` or up to four. Component indices start at zero. At least one listed component must be positive for the shader to run.
- `extent` expands a paint or effect beyond its box. Each bound sums `pad`, `pixel`, `radius` and `uniforms` contributions with optional `floor` values. Supply one number for all sides or four in left, top, right, bottom order. For multiple bounds (up to four), the largest value wins on each side.
- `opaque` and `hole` describe regions with optional `inset` bounds and `when` components. Opaque regions require every component ≥ 1, holes every component ≤ 0. Only paints take holes. Filters only take `opaque` without an inset. Effects take neither.

</details>

<details>
<summary>Shader uses</summary>

Each entry in `shaders` needs an `id` (1–32 letters, digits, `_` or `-`) and `shader` (definition ID).

| Optional field | Meaning |
| --- | --- |
| `uniforms` | Numbers or arrays matching the definition. Omitted values are zero. |
| `transition` | One motion or a map keyed by uniform name and `default` |
| `layer` | Paint `under` (default) or `over` node content, below children |
| `area` | Paint or effect covering `box` (default) or `output` |
| `time` | Set to `false` to pause the clock |

Keep the use ID stable to animate changes. Target uniforms in `initial` or `exit` with `{ "shaders": { "wash": { "tint": [0, 0, 0, 0] } } }`.

</details>

## Events

Set `handlers` to an array of event names. Pointer events also reach subscribed ancestors. The compositor sends `type: "event"` with the target `node` ID, event `name` and the fields below.

Pointer coordinates include `output`, `screen-x`, `screen-y`, `world-x`, `world-y` and `modifiers`. A hit adds parent `x`, `y` and node `local-x`, `local-y`.

| Event names | Additional fields |
| --- | --- |
| `pointerdown`, `pointermove`, `pointerup` | `button` on down/up, `click-count` on down, `instance` on instance hits |
| `pointerenter`, `pointerleave` | `from` or `to` ID (possibly `null`), optional `warped` |
| `wheel` | `orientation`, `delta`, `discrete`, `source` and `window` for bindings |
| `press`, `release` | Shortcut, no extra fields |
| `down`, `move`, `up` | Pointer binding, `button` on down/up and `window` on first down |
| `begin`, `update`, `end` | Gesture `fingers`, `dx`, `dy`, `scale`, `rotation` in degrees and `cancelled` |
| `dragstart`, `drag`, `dragend` | Parent `x`, `y` and offsets `grabX`, `grabY` |
| `resizestart`, `resize`, `resizeend` | `x`, `y`, `width`, `height`, `edges` (top 1, bottom 2, left 4, right 8) |
| `moverequest`, `resizerequest` | Pointer coordinates, plus `edges` for resize |
| `fullscreenrequest`, `maximizerequest`, `minimizerequest` | Boolean `value` |
| `activaterequest` | No extra fields |
| `measure`, `load` | `width` and `height` for text and images. Web loads omit both. |
| `error` | `message` for a media or shader failure |
| `message` | Web `payload` containing JSON text for `{ name, value }` |
