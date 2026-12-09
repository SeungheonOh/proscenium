# Motion, Transforms, Shaders & Layouts (`proscenium`)

All animations and GLSL shaders run inside the C compositor against output refresh intervals. Once declared in a commit, curves and uniform interpolations require zero per-frame IPC from Node.js.

## Motion & Keyframes

### Transition Builders

| Builder | Parameters & Semantics |
| --- | --- |
| `spring(options?)` | Physics spring defaulting to `stiffness = 170`, `damping = 26`, `mass = 1`. Passing `duration` (seconds) + `bounce` (`-1..1`) computes matching stiffness and damping. `velocity` overrides initial speed (for pointer flings—omit after the fling commits). |
| `tween(duration, ease?, opts?)` | Timed curve in seconds (`duration <= 0` returns `instant`). Accepts `"linear"`, `"ease"`, `"ease-in"`, `"ease-out"`, `"ease-in-out"`, `[x1, y1, x2, y2]`, or progress function (sampled at 120 Hz up to `511` points). `opts.repeat = Infinity` loops continuously. |
| `decay(timeConstant?, opts?)` | Exponential deceleration (`0.325` s default) settling within `opts.rest` units. |
| `instant` | Snaps immediately (`{ type: "instant" }`). |
| `ease` | Built-in functions: `anticipate(overshoot?)`, `back(overshoot?)`, `bounce`, `elastic(period?)`, `steps(count)`. |

Pass either one `Motion` for all animated props or a map targeting individual channels (`default`, `x`, `y`, `width`, `height`, `transform`, `opacity`, `radius`, `fill`, `color`, `border`, `shadow`, `grid`, `blur`, `dim`, `borderAngle`, `fillAngle`, or `shaders`):

```tsx
<Window
  window={id}
  transition={{
    default: spring(),
    opacity: tween(0.15, "ease-out"),
    borderAngle: tween(4, "linear", { repeat: Infinity }),
    shaders: spring({ duration: 0.25 }),
  }}
/>
```

### Mount, Unmount & Keyframe Tracks

- **`initial`**: Props the node starts from on creation before animating to its declared state.
- **`exit`**: Props the node animates toward before destruction, optionally carrying its own `transition` (`exit={{ opacity: 0, transition: tween(0.12) }}`). Windows with `exit` stay alive visually until settled even after the Wayland client disconnects.
- **`layoutId`**: Nodes sharing the same `layoutId` across a single commit hand over their in-flight displayed state to the incoming node (windows implicitly carry `window:<id>`).
- **`animate`**: Plays keyframe tracks (`duration`, `delay`, `ease`, `iterations`, `direction`, `offsets`, `composite: "replace" | "add"`, and `key` to restart). Use `"add"` for transient offsets such as nudges or shakes relative to layout coordinates.

```tsx
<Window
  window={id}
  animate={{
    x: [0, -14, 8, 0],
    composite: "add",
    duration: 0.32,
    key: nudgeCount,
  }}
/>
```

---

## 3D Transforms

| Helper | Output & Units |
| --- | --- |
| `translate(x, y?, z?)` / `translateZ(z)` | Translation in parent logical pixels |
| `scale(x, y?, z?)` | Axis scale (`y` defaults to `x`, `z` to `1`) |
| `rotate(deg)` / `rotateZ(deg)` | In-plane rotation (degrees converted to wire radians) |
| `rotateX(deg)` / `rotateY(deg)` | 3D pitch/yaw (`+rotateX` tilts top edge away; `+rotateY` right edge away) |
| `rotate3d(x, y, z, deg)` | Axis-angle 3D rotation |
| `skew(xDeg, yDeg?)` | Planar shear in degrees |
| `perspective(distance)` | Perspective projection distance (`0` disables) |
| `matrix3d(...values)` | Arbitrary column-major 4×4 matrix (requires 16 numbers) |

Transform lists apply **last entry first** around `(originX, originY)` and compose multiplicatively through ancestor `<Group>` and `<Box>` nodes.

---

## Shaders (`paintShader`, `filterShader`, `effectShader`)

![Per-node GLES2 shader and compositing pipeline](/diagrams/shader-pipeline.svg)

Every shader writes GLSL ES 1.0 targeting one of three compositor stages:

| Helper | GLSL Entrypoint | Execution & Cost |
| --- | --- | --- |
| `paintShader(def)` | `vec4 paint(vec2 position)` | Draws premultiplied RGBA under (`layer: "under"`) or over (`layer: "over"`) node content |
| `filterShader(def)` | `vec4 filter(vec4 color, vec2 position)` | Fuses directly into content draw with zero offscreen passes |
| `effectShader(def)` | `vec4 effect(vec2 position)` | Renders subtree into pooled offscreen FBO, reading pixels via `content(position)` |

### Built-In Shader Environment

- **Coordinates**: `size` (box `[w, h]` in local units), `radius` (corner radius), `pixel` (local units per output pixel).
- **Optional reads (`reads`)**:
  - `time`: Seconds clock (continuous repaint while `time !== false`).
  - `pointer`: Live local cursor coordinate tracked in C without director IPC.
  - `output`: Enables `to_output(p)`, `from_output(p)`, and `output_size`.
  - `backdrop`: Enables `backdrop(p)` behind the node (paints support `{ blur: "uniformName" }` dual Kawase blur).
  - `local`: Declares an `effectShader` reads `content(p)` only at `p`, keeping damage localized.
- **Bounds, gating & occlusion**: `extent` bounds shader quads and damage (`pad`, `pixel`, `radius`, `uniforms`, `floor`); `opaque` lets the renderer cull nodes hidden behind solid fills; `hole` punches out unshaded interiors (e.g. hollow border rings); `gate` skips shader evaluation at zero cost whenever listed uniform components are `<= 0`.

```tsx
const ring = paintShader({
  uniforms: { tint: 4, width: 1 },
  extent: { pixel: 2, uniforms: { width: 2 } },
  gate: "width",
  source: `vec4 paint(vec2 p) {
    vec2 q = abs(p - size * 0.5) - size * 0.5 + radius;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
    float a = clamp(0.5 - abs(d) / pixel + 2.0 * width, 0.0, 1.0);
    return vec4(tint.rgb * tint.a, tint.a) * a;
  }`,
});
```

Built-in shaders `boxPaint`, `boxShadow`, `backdropBlur`, `dimFilter`, and `planePaint` are exported directly from `"proscenium"`.

---

## Pure Tiling Layouts

Pure layout utilities compute `{ key, x, y, width, height }[]` placements from an ordered key array and bounding `Area`:

| Function | Algorithm & Options |
| --- | --- |
| `inset(area, amount)` | Shrinks `area` evenly on all four sides (clamped at `0`) |
| `dwindle(keys, area, opts?)` | Hyprland-style BSP splits along each remaining rectangle's longest axis (`gap`, `outer`, `ratio = 0.5`) |
| `masterStack(keys, area, opts?)` | Places `masters` (default `1`) on `side` (`"left" \| "right" \| "top" \| "bottom"`, `ratio = 0.55`), stacking remaining keys opposite |
| `columns(keys, area, opts?)` | Niri-style full-height columns returning `{ placements, scroll }`, minimally scrolling to keep `focused` visible (`width <= 1` fraction or pixels) |
| `grid(keys, area, opts?)` | Balanced 2D overview grid matching container aspect ratio |
