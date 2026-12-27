# Shader implementation

[Write a shader](guide/shaders.md) covers paints, filters, effects and animated uniforms.

## From definition to draw

1. [`shader.ts`](../sdk/src/shader.ts) gives each distinct definition a content ID. This identifies the program. The `id` on a use identifies its animated values on one node.
2. [`props.ts`](../sdk/src/props.ts) turns decorations into uses of `box`, `shadow`, `blur`, `plane` and `dim` alongside custom shaders.
3. [`shader.c`](../src/ui/shader.c) validates definitions. [`scene.c`](../src/ui/scene.c) tracks changes to the uniform channels.
4. [`display.c`](../src/stage/display.c) uses the current values to calculate visibility and damage. [`render.c`](../src/render/render.c) compiles and draws the programs.

## Bounds and visibility

The renderer needs to know what a paint can touch before it runs the GLSL. Underestimating `extent` clips pixels. Overstating `opaque` can erase an item behind a translucent edge.

| Field | Meaning |
| --- | --- |
| `extent` | Expand the node box to include all pixels drawn. |
| `opaque` | The inset area hides everything behind it when all `when` components are at least 1. |
| `hole` | The inset area draws nothing when all `when` components are at most 0. |
| `gate` | If supplied, skip this use unless at least one listed component is positive. |

For an extent or inset, combine up to four forms by taking the largest distance on each side. A form adds the following terms.

- `pad` in local units
- `pixel` times the local size of one output pixel
- `radius` times the corner radius
- Each uniform coefficient times its component value, raised to the specified `floor` if lower

Use a scalar for every side or `[left, top, right, bottom]` for separate distances. Vector uniforms take one row per component. [`shader.h`](../src/ui/shader.h) sets limits of 16 uniforms, 16 component terms per form and four components per condition list.

For example, the built-in box uses `b = border − outset`. Its interior starts `max(b, 0.7b + 0.3 × radius)` plus one output pixel inside the box. This leaves room for rounded corners and antialiasing.

## Draw costs

The renderer can batch paints with different uniform values by passing them as vertex attributes. Backdrop, output and time reads prevent batching. A paint can still draw individually while a batched program compiles. Drivers with `KHR_parallel_shader_compile` can compile in parallel.

Backdrop blur uses a dual Kawase pass. An effect first renders the subtree to a texture. Compare costs on the same stage and output size. The [historical benchmarks](https://github.com/SeungheonOh/proscenium/blob/998159be16d29554d47829a377d75876056c81b4/docs/SHADERS.md#performance) include the original test conditions.
