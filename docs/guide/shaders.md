# Write a shader

A paint shader chooses a color for each pixel. This one draws a glow around the pointer. Move it across the rectangle and try a different tint.

<ShaderExample />

## Add a pointer highlight

Save this stage as `examples/light.tsx`. The compositor updates `pointer` directly. The glow fades to transparent over 80 pixels, the second argument to `smoothstep`.

```tsx
import { Rect, paintShader } from "proscenium";

const light = paintShader({
  reads: { pointer: true },
  uniforms: { tint: 4 },
  source: `vec4 paint(vec2 p) {
    float d = distance(p, pointer);
    float a = tint.a * (1.0 - smoothstep(0.0, 80.0, d));
    return vec4(tint.rgb * a, a);
  }`,
});

export default function Highlight() {
  return (
    <Rect x={32} y={32} width={360} height={200} fill="#202328"
      shaders={[{
        id: "light", shader: light, layer: "over",
        uniforms: { tint: "#ffae6099" },
      }]}
      onError={({ message }) => console.error(message)}
    />
  );
}
```

Run `build/meson/proscenium --script examples/light.tsx`. Move the pointer across the rectangle to see the highlight follow it.

The `4` declares a `vec4`. The SDK sends colors as straight RGBA. Return premultiplied RGBA, multiplying RGB by the final alpha exactly once. The example uses `layer: "over"` because an opaque fill would cover a paint underneath.

## Choose a stage

For borders, blur, shadows, gradients or dimming, use [component props](../sdk/components.md). The SDK supplies those shaders.

[![Where paint, filter and effect shaders run relative to content and children](../public/diagrams/shader-pipeline.svg)](../public/diagrams/shader-pipeline.svg)

| Helper | GLSL ES 1.0 entry point | What it draws |
| --- | --- | --- |
| `paintShader` | `vec4 paint(vec2 p)` | A layer below or above content, before children. |
| `filterShader` | `vec4 filter(vec4 color, vec2 p)` | A new color for each content pixel in the same draw. |
| `effectShader` | `vec4 effect(vec2 p)` | The subtree, rendered offscreen first. Read it with `content(p)`. |

A node takes up to eight shader uses, including decorations. You get one filter and one effect. `dim` already occupies the filter on a window. A `Group`, `Rect` or `Box` has no content to filter. A `Background` takes paints only.

## Animate a uniform

Give each use a stable `id`. For a fade, set `transition={{ shaders: tween(0.2) }}` on the node and change `tint`. For a pulse, target the use and uniform by name.

```tsx
animate={{
  shaders: { light: { tint: ["#ffae6099", "#ffae60ff", "#ffae6099"] } },
  duration: 0.6,
}}
```

Avoid the decoration IDs `box`, `shadow`, `blur`, `dim` and `plane`. When adding or removing a use on an existing node, its uniforms transition from or to zero.

## Fix common rendering issues

| Symptom | Check |
| --- | --- |
| A glow stops at the box edge | Set `extent` on the definition. `{ pad: 12 }` adds 12 local units on each side. |
| An idle scene keeps painting | A shader reading `time` needs frames. Set `time: false` on the use to pause it. |
| Clicks miss a distorted image | Hit testing follows node transforms. A shader can move pixels independently. |
| A shader disappears | Log `onError`. The compiler reports lines relative to `source`. |

See [optional inputs and bounds](../sdk/motion-shaders-layouts.md) and [the built-in shaders](https://github.com/SeungheonOh/proscenium/blob/master/sdk/src/shader.ts).
