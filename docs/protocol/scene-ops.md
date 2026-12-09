# Protocol v3: Scene Ops, Wire Props & Events

Every `{ "type": "commit", "ops": [...] }` applies a deterministic sequence of scene graph operations defined in [`src/stage/link.c`](../src/stage/link.c), [`src/ui/scene.c`](../src/ui/scene.c), and [`src/ui/props.c`](../src/ui/props.c).

## Commit Ops (`Op`)

| Op | Fields | Behavior |
| --- | --- | --- |
| `reset` | `{ "op": "reset" }` | Clears every top-level child of the root node (`0`); typically leads the first commit of a director |
| `shader` | `{ "op": "shader", "id", "stage", "source", "uniforms", "reads"?, "extent"?, "opaque"?, "hole"?, "gate"? }` | Registers a reusable GLSL ES 1.0 shader (`"paint"`, `"filter"`, `"effect"`) by ID and triggers compilation |
| `create` | `{ "op": "create", "id": number, "type": string, "props": WireProps }` | Instantiates a node with an integer `id > 0` |
| `set` | `{ "op": "set", "id": number, "props": WireProps }` | Patches props on an existing node (send `null` to reset a prop to default) |
| `insert` | `{ "op": "insert", "parent": number, "id": number, "before": number \| null }` | Inserts node `id` under `parent` (`0` = root) before sibling `before` (or appends when `null`) |
| `remove` | `{ "op": "remove", "parent": number, "id": number }` | Detaches node `id` from `parent` (running `exit` transition if configured) |

## Node Kinds and Allowed Props (`KINDS[]`)

| Wire Kind | Accepted Properties |
| --- | --- |
| `group` | `Transform`, `Box`, `clip`, `draggable`, `interactive`, `cursor`, `scrollAxis` |
| `rect` (SDK -> `group` + `boxPaint`) | Handled on wire as `group` with generated `shaders` |
| `text` | `Transform`, `width`, `text`, `markup`, `font`, `fontSize`, `fontWeight`, `italic`, `color`, `align`, `lineHeight`, `maxLines`, `draggable`, `interactive`, `cursor` |
| `image` | `Transform`, `Box`, `src`, `fit`, `draggable`, `interactive`, `cursor`, `preload` |
| `web` | `Transform`, `Box`, `src`, `data`, `revision`, `focusable`, `interactive`, `autoFocus`, `frameTag`, `cursor`, `scrollAxis` |
| `window` | `Transform`, `Box`, `window`, `fullscreen`, `maximized`, `tiled`, `focusable`, `interactive`, `movable`, `resizable`, `resizeRequest`, `resizeBorder`, `scrollAxis`, `scrollTouchpad`, `scrollMouse`, `frameFit` |
| `background` | `x`, `y`, `transform`, `opacity`, `visible`, `backface`, `pan`, `cursor` |
| `camera` | `output`, `x`, `y`, `zoom`, `rotation`, `minZoom`, `maxZoom` |
| `screen` | `output`, `x`, `y`, `transform`, `opacity`, `visible`, `backface` |
| `reserve` | `output`, `top`, `right`, `bottom`, `left` |
| `shortcut` | `key`, `modifiers`, `repeat`, `whileLocked` |
| `pointer-binding` | `button`, `modifiers`, `action` |
| `wheel-binding` | `modifiers`, `action` |
| `gesture-binding` | `gesture`, `fingers`, `modifiers`, `action` |
| `mirror` | `Transform`, `Box`, `window` |
| `instances` | `Transform`, `Box`, `data`, `color`, `pulse`, `interactive`, `cursor` |

- `Transform` group: `x`, `y`, `transform`, `opacity`, `originX`, `originY`, `visible`, `backface`, `minZoom`, `maxZoom`, `lodFade`, `cull`.
- `Box` group: `width`, `height`, `radius`.

## Wire Property Specification (`PROP_SPECS`)

| Property | Wire Type | Animated (Tolerance) | Default / Choices |
| --- | --- | --- | --- |
| `x`, `y` | number | yes (`1e-2`) | `0` |
| `width`, `height` | number | yes (`1e-2`) | unset |
| `transform` | `[[op, ...args], ...]` | yes (`1e-3`) | empty (`translate`, `scale`, `rotate`, `skew`, `perspective`, `matrix`) |
| `rotation` | number (rad) | yes (`1e-3`) | `0` |
| `opacity` | number | yes (`1e-3`) | `1` |
| `originX`, `originY` | number | no | `0.5` |
| `visible` | boolean | no | `true` |
| `backface` | string | no | `"visible"` (`"visible"`, `"hidden"`) |
| `color` | `[r, g, b, a]` | yes (`1e-3`) | `[0, 0, 0, 0]` |
| `radius` | number | yes (`1e-2`) | `0` |
| `clip` | boolean | no | `false` |
| `window`, `button`, `fingers`, `maxLines` | integer ID | no | `button: 272`, `fingers: 3` |
| `fullscreen`, `maximized`, `tiled`, `movable`, `resizable`, `draggable`, `pan`, `repeat`, `italic`, `markup`, `autoFocus`, `resizeRequest`, `whileLocked`, `preload`, `cull` | boolean | no | `false` |
| `focusable`, `interactive` | boolean | no | `true` |
| `output`, `key`, `text`, `font`, `src`, `data` | string | no | unset |
| `zoom` | number (log) | yes (`1e-4`) | `1` (`minZoom: 0.05`, `maxZoom: 8`) |
| `modifiers` | `Modifier[]` | no | `[]` |
| `gesture` | string | no | `"swipe"` (`"swipe"`, `"pinch"`, `"hold"`) |
| `action` | string | no | `"none"` (`"none"`, `"move"`, `"resize"`, `"pan"`, `"zoom"`) |
| `fontSize`, `fontWeight`, `lineHeight`, `revision`, `frameTag` | number | no | `fontSize: 14`, `fontWeight: 400` |
| `align` | string | no | `"start"` (`"start"`, `"center"`, `"end"`) |
| `fit` | string | no | `"fill"` (`"fill"`, `"contain"`, `"cover"`) |
| `top`, `right`, `bottom`, `left` | number | no | `0` |
| `cursor` | string | no | inherited (`"none"`, `"default"`, `"pointer"`, `"text"`, `"crosshair"`, `"move"`, `"grab"`, `"grabbing"`, `"not-allowed"`, `"help"`, `"wait"`, `"progress"`, `"zoom-in"`, `"zoom-out"`, `"ew-resize"`, `"ns-resize"`, `"nwse-resize"`, `"nesw-resize"`) |
| `scrollAxis` | string | no | unset (`"none"`, `"vertical"`, `"horizontal"`, `"both"`) |
| `lodFade`, `pulse`, `resizeBorder`, `scrollTouchpad`, `scrollMouse` | number | no | `lodFade: 0.25`, `pulse: 0`, `resizeBorder: 0` |
| `frameFit` | string | no | `"auto"` (`"auto"`, `"stretch"`, `"anchor"`) |

### Special Wire Keys (`decode_props`)

Beyond `PROP_SPECS`, nodes accept seven reserved keys:

- **`shaders`**: Array (max `8` per node, at most 1 `filter` and 1 `effect`) of `{ id, shader, uniforms?, transition?, layer?, area?, time? }`.
- **`transition`**: Single `Motion` object or `{ default?: Motion, [propName]: Motion }`.
- **`initial`**: Target values applied only at node creation (`creating === true`).
- **`exit`**: Target values + optional `{ transition }` animated when removing the node.
- **`layoutId`**: String up to `120` bytes pairing departing/entering nodes across commits.
- **`animate`**: Array of keyframe tracks `{ prop, from?, values, times?, ease?, duration, delay?, repeat?, alternate?, add?, key? }`.
- **`handlers`**: String array of subscribed event names from `EVENT_NAMES[]`.

### `<Instances>` `data` Stride Layout

`instances.data` encodes a tightly packed little-endian `Float32Array` as base64 with **12 floats (48 bytes)** per instance:

`[x, y, width, height, r, g, b, a, radius, borderWidth, phase, meta]`

## Event Names & Wire Payloads (`EVENT_NAMES[]`)

Nodes receive `{ "type": "event", "node": id, "name": "...", ...fields }` only for event names subscribed in `handlers`:

- **Pointer**: `pointerdown`, `pointermove`, `pointerup`, `pointerenter`, `pointerleave`, `wheel`
- **Bindings**: `press`, `release`, `down`, `move`, `up`, `begin`, `update`, `end`
- **Window requests**: `moverequest`, `resizerequest`, `fullscreenrequest`, `maximizerequest`, `minimizerequest`, `activaterequest`
- **Direct manipulation**: `dragstart`, `drag`, `dragend`, `resizestart`, `resize`, `resizeend`
- **Lifecycle / content**: `measure`, `load`, `error`, `message`

Wire payload fields use kebab-case (`screen-x`, `screen-y`, `world-x`, `world-y`, `local-x`, `local-y`, `click-count`, `related-target`, `grab-x`, `grab-y`, `warped`, `edges`, `instance`, `dx`, `dy`, `scale`, `rotation`, `cancelled`, `value`, `width`, `height`, `message`).
