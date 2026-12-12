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

### Input-driven motion

```tsx
<Rect width={96} height={36} radius={18} fill="#303441" transition={spring()}
  whileHover={{ fill: "#444956" }} whilePress={{ transform: scale(.96) }}
  onPointerDown={select} />
```

Pointer targets cover the node and its descendants. A primary press stays
active while over the pressed control. `whileFocus` follows keyboard focus on
a window, web view or `Pressable`. For each animated value, press wins over
focus, then hover, then progress. The compositor uses the declared transition
on entry and exit.

```tsx
<GestureBinding gesture="swipe" fingers={3} axis="y" distance={240}
  progress="tray" transition={spring()}
  snap={{ points: [0, .5, 1], projection: .09 }}
  onSnap={({ destination }) => setTrayStop(destination)} />
<Rect y={-240} width={360} height={240} fill="#181a23"
  progress={{ id: "tray", to: { y: 0 } }} />
```

A `PointerBinding` can share the same progress ID. The signed distance sets
the direction and travel for a full transition. Here the tray can rest
closed, half open or fully open. C handles each input sample and spring
frame. React receives `onSnap({ value, destination })` once on release.
Cancelling a gesture restores the previous destination without calling
`onSnap`.

- `points` defaults to `[0, 1]`. Supply 2 to 1024 strictly increasing stops starting at 0 and ending at 1.
- `projection` uses release velocity to look ahead in seconds. The default is 0.15. Use 0 to choose by position alone.
- `threshold` defaults to 0.5. Choose a fraction strictly between 0 and 1. At or above this fraction of the gap between stops, the upper stop wins.

Check `useFeature("progress-snap")` if application logic depends on the
selection. Older compositors with `interactions` settle at either endpoint
and send no `onSnap`. When replacing a moving element under another parent,
keep its `layoutId` stable to transfer its position and velocity.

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
  - `velocity` names a declared `vec4` uniform on an effect. The compositor supplies local x and y velocity, speed and elapsed seconds before evaluating the gate. Bind four zeros as the fallback for older compositors.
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

## Materials and lighting

All these helpers produce regular shader uses. Import them from `proscenium`.
Keep the choice of finish, light, tint and text color in the shell.

```tsx
<Rect width={360} height={210} radius={28}
  shaders={[...elevation(18), material("glass", { blur: 16, flute: 24, pointer: true })]}>
  <Text x={24} y={24} color="white" size={20}>Saturday</Text>
</Rect>
```

Glass and acrylic sample the backdrop. Metal and paper shade an opaque
surface by default. `{ mode: "light" }` pairs with dark ink.
`light` is an output-relative point, `pointer` adds a moving highlight,
and `flute` sets the width of each glass rib in logical pixels. Leave it
at zero for smooth glass.

```tsx
<Window window={id} width={640} height={360} radius={24}
  shaders={[spillLight(48, .4)]} />
<Mirror window={id} width={640} height={360} y={368} radius={24}
  {...reflection(.35, 12)} />
```

`spillLight(reach, strength)` takes the colors near each edge from the
actual content. `reflection(strength, softness)` supplies a vertical flip,
opacity and a fading blur. Apply `lens({ blur: 4, shutter: 1 / 120 })` to
a surrounding group for defocus and motion blur. The shutter is seconds of
exposure, with sampling capped by `maxTravel` (24 local pixels by default).
Give shadows extra room with `margin`. A node accepts one effect. Nest a
group when combining two effects.

Run `build/meson/proscenium --script "$PWD/examples/materials.tsx"` in a
nested session. Click a finish or press 1–4. Drag with the middle button
or swipe horizontally with three fingers to move the clock between three
positions. The clock displays local time.
The scene uses the first Wayland window as its backdrop and reflection,
and draws a procedural landscape when there is no window.

## Color and gradients

```tsx
<Rect width={360} height={210} radius={28} shaders={[linearGradient([
  "#181932", { offset: .62, color: oklch(.68, .14, 34) }, "#ffddab",
], { angle: 35, space: "oklab" })]} />
```

- `linearGradient` and `radialGradient` accept 2–8 stops. The linear angle increases clockwise in degrees. Radial `center` and `radii` are fractions of box size. `meshGradient` takes a rectangular array of colors with 2 or 3 rows and 2 or 3 columns.
- The gradients and `mixColor(a, b, t, space)` support `oklab` (default), `oklch` (short hue arc), `linear-srgb` and `srgb`. Set `dither: false` to disable screen-stable dithering.
- `linearBlend()` composites a rendered group over its backdrop in linear light. Set translucency on its children. The group's opacity applies afterward.
- `oklab`, `oklch`, `displayP3` and `toneMap` return colors for an sRGB stage. Use `sourceColor("display-p3")` or `sourceColor("rec2100-pq")` only on textures known to have that encoding. These are explicit conversions to SDR. Output settings stay unchanged.

## Pure Tiling Layouts

Pure layout utilities compute `{ key, x, y, width, height }[]` placements from an ordered key array and bounding `Area`:

| Function | Algorithm & Options |
| --- | --- |
| `inset(area, amount)` | Shrinks `area` evenly on all four sides (clamped at `0`) |
| `dwindle(keys, area, opts?)` | Hyprland-style BSP splits along each remaining rectangle's longest axis (`gap`, `outer`, `ratio = 0.5`) |
| `masterStack(keys, area, opts?)` | Places `masters` (default `1`) on `side` (`"left" \| "right" \| "top" \| "bottom"`, `ratio = 0.55`), stacking remaining keys opposite |
| `columns(keys, area, opts?)` | Niri-style full-height columns returning `{ placements, scroll }`, minimally scrolling to keep `focused` visible (`width <= 1` fraction or pixels) |
| `grid(keys, area, opts?)` | Balanced 2D overview grid matching container aspect ratio |
