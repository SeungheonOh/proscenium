# Motion, shaders and layouts

Import these helpers from `proscenium`. Durations are in seconds, angles in degrees and distances in logical pixels.

## Transitions

`transition` takes one motion or a map with a `default` and overrides per property. The compositor starts from the displayed value when a target changes.

```tsx
import { Rect, spring, tween } from "proscenium";

export function Handle({ active }: { active: boolean }) {
  return (
    <Rect x={active ? 24 : 0} width={20} height={20} radius={10}
      fill={active ? "#e27632" : "#9c9c9c"}
      transition={{ x: spring(), fill: tween(0.12) }} />
  );
}
```

| Helper | Options |
| --- | --- |
| `spring(options?)` | `stiffness` 170, `damping` 26, `mass` 1. Set `duration` and `bounce` (−1 to 1) to calculate stiffness and damping. `velocity` overrides the initial speed in units per second. |
| `tween(duration, easing?, options?)` | Default easing `"ease"`. Nonpositive duration returns `instant`. `repeat` counts extra runs, or use `Infinity`. |
| `decay(timeConstant?, options?)` | Exponential approach to a target. Time constant defaults to 0.325, `rest` distance to 0.5. |
| `instant` | Apply immediately |

Timed motions accept `delay`. Easing accepts `"linear"`, `"ease"`, `"ease-in"`, `"ease-out"`, `"ease-in-out"`, a cubic Bézier `[x1, y1, x2, y2]` or a progress function. Built-ins include `ease.anticipate()`, `ease.back()`, `ease.bounce`, `ease.elastic()` and `ease.steps(n)`.

<details>
<summary>Transition properties</summary>

- Geometry — `x`, `y`, `width`, `height`, `transform` and `radius`
- Appearance — `opacity`, `color`, `fill`, `border`, `shadow`, `grid`, `blur`, `dim` and `shaders`
- Gradient angles alone — `fillAngle` and `borderAngle`

`initial` and `exit` set mount and removal targets. An `exit.transition` overrides the normal motion. An incoming node with the same `layoutId` (up to 120 bytes) as a departing node in one commit inherits its motion. Windows share by client ID automatically.

</details>

## Keyframes

`animate` takes an animation or a list. Supply values as arrays or functions of progress. To replay an animation, change its `key`. See [replay a shake](../guide/animation.md#replay-a-shake).

| Option | Default |
| --- | --- |
| `duration`, `delay`, `ease` | 0.5, 0, `"linear"` |
| `iterations` | 1, or `Infinity` to loop |
| `direction` | `"normal"`, also `"reverse"`, `"alternate"` or `"alternate-reverse"` |
| `offsets` | Evenly spaced, increasing from 0 to 1 |
| `composite` | `"replace"` overrides the property. `"add"` offsets it. |

Use flat keys for decorations, e.g. `borderWidth` or `shadowBlur`. For uniforms, use `shaders: { light: { amount: [0, 1, 0] } }`. See [all keyframe fields](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/animation.ts).

## Transforms

`transform={[perspective(800), rotateY(20), scale(1.1)]}` scales first, then turns, then projects. Keep function order consistent between targets for interpolation.

| Helper | Meaning |
| --- | --- |
| `translate(x, y?, z?)`, `translateZ(z)` | Offset in parent units. Positive z points toward the viewer. |
| `scale(x, y?, z?)` | `y` defaults to `x` and `z` to 1 |
| `rotate(deg)`, `rotateZ(deg)` | Clockwise on screen |
| `rotateX(deg)`, `rotateY(deg)` | Positive turns move the top or right edge away |
| `rotate3d(x, y, z, deg)` | Rotate about a vector |
| `skew(xDeg, yDeg?)` | Shear in the plane |
| `perspective(distance)` | Smaller positive values deepen perspective. Zero disables it. |
| `matrix3d(...values)` | 16 numbers in column-major order |

## Shaders

Define a GLSL ES 1.0 shader once. Attach it with `shaders={[{ id, shader, uniforms }]}`. See [a pointer highlight](../guide/shaders.md) for a complete example.

| Helper | Entry point | Input |
| --- | --- | --- |
| `paintShader` | `vec4 paint(vec2 p)` | Local position, `layer` under or over content |
| `filterShader` | `vec4 filter(vec4 color, vec2 p)` | Content pixel |
| `effectShader` | `vec4 effect(vec2 p)` | Offscreen subtree via `content(p)` |

Return premultiplied RGBA. The shader can read `size`, `radius` and `pixel` (local units per output pixel). Declare `uniforms` by width — 1 for `float`, 2 for `vec2`, 4 for `vec4`. Omitted uniform values are zero.

### Optional reads

| `reads` field | Enables |
| --- | --- |
| `time: true` | Elapsed seconds. Set `time: false` on a use to pause. |
| `pointer: true` | Local pointer position |
| `output: true` | `to_output(p)`, `from_output(p)` and `output_size` |
| `backdrop: true` | `backdrop(p)` for paints and effects. A paint can use `{ blur: "uniformName" }`. |
| `local: true` | Partial redraws for effects that sample `content(p)` only at the current pixel |

### Bounds

- `extent` adds space for a paint or effect, e.g. `{ pad: 8 }`. Supply one value per side in left, top, right, bottom order for uneven padding.
- `opaque` identifies solid coverage. `hole` identifies an empty interior. Both accept `when` conditions. Only paints take `hole`.
- `gate` skips a shader unless at least one listed uniform component is positive.

See [bound and region types](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/shader.ts) and the built-ins `boxPaint`, `boxShadow`, `backdropBlur`, `dimFilter` and `planePaint`.

## Layouts

Pass `(keys, area, options?)` with `area` shaped like `{ x, y, width, height }`. Set `gap` between items and `outer` around them. Each placement adds `key` to a rectangle.

| Helper | Result |
| --- | --- |
| `dwindle` | Split the longer side of each remaining rectangle. `ratio` defaults to 0.5. |
| `masterStack` | Give `masters` items (default 1) a `ratio` of the area (0.55) on `side` (`"left"`, `"right"`, `"top"` or `"bottom"`). Stack the rest opposite. |
| `grid` | Equal cells shaped to fit the area |
| `columns` | Full-height columns. `width` up to 1 is fractional (default 0.5), larger values are pixels. Pass `focused` and the previous `scroll` to keep a key in view. |

`columns` returns `{ placements, scroll }`. The others return placement arrays. `inset(area, amount)` shrinks a rectangle evenly. See [tile the first display](../guide/layout.md#tile-the-first-display).
