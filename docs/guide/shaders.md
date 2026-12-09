# Shaders

Everything drawn around or over a node—fills, borders, shadows, frosted glass blur, dimming, and screen transitions—is a GLSL ES 1.0 shader. Custom stage shaders use the exact same pipeline.

![Per-node GLES2 shader and compositing pipeline](/diagrams/shader-pipeline.svg)

## Shader Stages

| Helper | Function Signature | Cost |
| --- | --- | --- |
| `paintShader` | `vec4 paint(vec2 position)` | One draw straight into the frame (under or over content) |
| `filterShader` | `vec4 filter(vec4 color, vec2 position)` | Zero extra passes; compiled directly into content draw |
| `effectShader` | `vec4 effect(vec2 position)` | Renders subtree offscreen first, reading via `content(p)` |

Choose the cheapest stage that works: `paintShader` unless reading node pixels, `filterShader` if sampling only at the fragment's own coordinate, `effectShader` when reading neighboring pixels or transforming a subtree as one layer.

```tsx
import { paintShader, Rect, spring } from "proscenium";

const ring = paintShader({
  uniforms: { tint: 4, width: 1 },
  extent: { pixel: 2, uniforms: { width: 2 } },
  gate: "width",
  source: `vec4 paint(vec2 p) {
    vec2 q = abs(p - size * 0.5) - size * 0.5 + radius;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
    float edge = clamp(0.5 - abs(d) / pixel + 2.0 * width, 0.0, 1.0);
    return vec4(tint.rgb * tint.a, tint.a) * edge;
  }`,
});

<Rect
  width={200}
  height={120}
  radius={16}
  fill="#334155"
  shaders={[{ id: "ring", shader: ring, layer: "over", uniforms: { tint: "#f59e0b", width: focused ? 1 : 0 } }]}
  transition={{ shaders: spring() }}
/>;
```

## Built-In Inputs and Output

Shaders automatically receive `size` (node box in local coordinates), `radius` (corner radius), `pixel` (local units per output pixel), and their declared `uniforms` (scalars, vec2s, vec4s, or colors in straight alpha). Paint and effect outputs must return premultiplied alpha; the compositor multiplies by node `opacity`.

Shaders compile asynchronously via `KHR_parallel_shader_compile` where supported (or on the render thread otherwise). Compilation failures skip the broken shader cleanly and report errors via `onError` with source line numbers intact.

## Definition Options

| Field | Purpose |
| --- | --- |
| `uniforms` | Component count per uniform: `1`, `2`, or `4` |
| `reads` | Optional reads: `time`, `pointer` (local units, tracked without director IPC), `output` (`to_output(p)`, `from_output(p)`, `output_size` in output pixels), `backdrop` (`backdrop(p)`; paint supports `{ blur: "uniform" }`), `local` (declares an `effectShader` reads `content(p)` only at `p`) |
| `extent` | Outward margin per side (`pad`, `pixel`, `radius`, `uniforms`, or array maximum) clipping shader quads and damage |
| `opaque` | For `paintShader`: `{ inset, when }` letting the renderer cull covered items. For `filterShader`: `true` if opaque pixels remain opaque |
| `hole` | For `paintShader`: `{ inset, when }` marking an unshaded interior so border rings repaint only edges |
| `gate` | Uniform name(s); shader is skipped at zero cost whenever gated components are `<= 0` |

## Use Props and Uniform Animation

Each entry in `shaders={[...]}` specifies:

- `id`: Stable name across renders so uniform changes animate cleanly (`"box"`, `"shadow"`, `"blur"`, `"dim"`, `"plane"` are reserved by standard decorations).
- `uniforms`: Values or colors (`number`, `[x, y]`, `[r, g, b, a]`, CSS color string).
- `layer`: `"under"` (default) or `"over"` node content for paint shaders.
- `area`: `"output"` expands coordinates to full output pixels.
- `time`: Set `false` to pause `time` (a running `time` uniform repaints every frame while visible).

Newly added shaders fade uniforms in from `0`; removed shaders animate uniforms down to `0` before detaching. `initial`, `exit`, and `animate` can target shader uniforms by `id`:

```tsx
<Window
  window={id}
  shaders={[{ id: "dissolve", shader: dissolve, uniforms: { amount: 0, margin: 64 } }]}
  initial={{ shaders: { dissolve: { amount: 1 } } }}
  exit={{ shaders: { dissolve: { amount: 1 } } }}
/>
```

Standard decoration props (`fill`, `border`, `shadow`, `blur`, `dim`) compile down to the SDK's built-in shader definitions in [`sdk/src/shader.ts`](../sdk/src/shader.ts). See [Shader Spec](/SHADERS) for full details.
