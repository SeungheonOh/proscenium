# GPU viewports and live surfaces

A viewport is one item in the retained scene. Place it in a flex layout,
transform it, change its opacity, give it rounded corners, or apply a
normal paint, filter or effect. Its contents come from a list of GPU
passes. A surface goes the other way. It gives a subtree of ordinary UI
its own pixel space so a pass can sample it as a texture.

| Goal | Entry point |
| --- | --- |
| Indexed geometry, custom GLSL, instancing, depth and multiple passes | [`proscenium/gpu`](GPU-PACKET.md) |
| Three.js scene graph, materials, lighting and cameras | [`proscenium/three`](THREE.md) |
| Three.js JSX and pointer events | [`proscenium/three/fiber`](THREE.md) |

Only the last two imports need Three.js. The ordinary 2D renderer still
works with OpenGL ES 2. The SDK checks the compositor's `gpu-v1` feature
before mounting a viewport. Pass `fallback` to keep a usable shell on an
older host. For a production installation with development dependencies
omitted, install the optional peers alongside the SDK.

## A programmable, interactive crop

This example magnifies the center half of a window. The normalized UVs
are shared by the shader and the input path. The full client is 800 × 600.
A click in the middle of the viewport lands at client pixel (400, 300),
even if a parent transforms the viewport.

```tsx
import { Window } from "proscenium";
import { Gpu, Surface, SurfaceTexture, type GpuFrame } from "proscenium/gpu";

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const frame: GpuFrame = {
  passes: [{
    width: 800, height: 600,
    draws: [{
      vertex: `#version 300 es
        layout(location=0) in vec3 position;
        layout(location=1) in vec2 uv;
        out vec2 sampleAt;
        void main() { sampleAt = uv; gl_Position = vec4(position, 1.); }`,
      fragment: `#version 300 es
        precision highp float;
        uniform sampler2D page;
        in vec2 sampleAt;
        out vec4 color;
        void main() { color = texture(page, sampleAt); }`,
      attributes: [
        { size: 3, data: new Float32Array([-1,1,0, -1,-1,0, 1,-1,0, 1,1,0]) },
        { size: 2, data: new Float32Array([.25,.25, .25,.75, .75,.75, .75,.25]) },
      ],
      indices: new Uint16Array([0,1,2, 0,2,3]),
      textures: { page: new SurfaceTexture(1) },
      pick: { position: 0, uv: 1, surface: 1, matrix: identity },
    }],
  }],
};

export function Detail({ id }: { id: number }) {
  const client = <Window window={id} width={800} height={600} />;
  return <Gpu width={800} height={600} frame={frame} fallback={client}>
    <Surface slot={1} width={800} height={600}>{client}</Surface>
  </Gpu>;
}
```

Use one `Window` for configuration, input and focus. To display an extra
view in a shader, create `new WindowTexture(id, width, height, slot)` from
`proscenium/gpu`. Put it in the viewport's `windows` array and use it as
the texture source. It creates a `Mirror` and leaves configuration and
input with the original presentation. For another view object in the
same viewport, reuse the existing slot directly. Omit `pick` on a purely
decorative draw.

## How updates flow

1. React commits the viewport and its children. The SDK sends one
   [binary snapshot](GPU-PACKET.md) for a changed `frame`. An imperative
   producer can call `ref.current.submit(frame)`. Treat submitted arrays
   as immutable. Updates coalesce before encoding under backpressure.
2. C validates a complete resource table and its draws on the main thread.
   Resource references are local to a viewport. Replacing a frame releases
   its resources after the last retained draw list and grab let go. The
   render thread owns GL object creation and deletion.
3. A pass can read an earlier pass or a surface by slot. Each surface is
   a direct child of its viewport. It can contain UI, shaders, text, live
   windows, or a nested viewport with no surface dependencies of its own.
   This keeps the dependency graph acyclic. Nested projections and global
   cross-viewport surface references are outside this version.
4. Each referenced source draws once into retained GPU storage when its
   inputs change. A compatible full-size, unmodified RGBA Wayland texture
   can be sampled directly. Composed windows, subsurfaces, masks and other
   texture types use a local pass. No readback is needed. Damage inside a
   surface conservatively invalidates the consuming viewport because one
   texel may appear anywhere. Static surfaces survive camera movement.
5. `onFrame({ time })` is a request for the next pose, in seconds on the
   compositor's animation clock. It fires once after an output draws that
   submission. It can precede the flip. It is not presentation feedback.
   No new submission means no new tick. Conservative opaque coverage
   suppresses drawing. Independent timers, running shader clocks and
   Wayland clients may still request work.

Use a positive, unique integer slot within the viewport. Dimensions are
integer pixels in 1–8,192 per axis. The total source budget is 16,777,216
pixels per viewport, separate from the pass budget. The first valid
declaration wins. Missing, oversized and unreferenced sources allocate no
target. Missing sources sample transparent black. Surface slots are
independent of scene node IDs and of resource-table indices.

## Input and visibility

The output keeps the last committed projected display list while the
render thread prepares the next. C inverts the viewport transform,
applies its clip and intersects the clip-space ray with registered
triangles. A lazily built bounds tree accelerates large meshes. The
frontmost eligible hit follows the draw's culling and depth state.
Perspective-correct interpolation gives the source UV and a top-left
surface point. Ordinary clip, child transform, focus, client input region,
subsurface, popup and cursor handling follow. The seat cursor stays on the
output at its normal resolution.

A client grab follows the current projection and keeps the press geometry
as a fallback. Outside the mesh, coordinates extend from the nearest
projected edge. Reverse mapping supports warping to a
projected window. A registered object can return an `objectId` to the
director. Fiber can use it to narrow its raycast. Unregistered draws and
empty space pass through. To block a target behind another mesh, register
the occluding mesh as well.

This is geometric picking. C does not run fragment shaders, infer vertex
deformation or test alpha. Supply matching CPU positions and UVs.
Registration covers a single instance per final-pass draw. Popups are
constrained to the source texture and cannot extend beyond it. The
headless integration tests use a virtual mouse and keyboard. Direct
touch hardware and unusual popup chains need additional device testing.

## Transport limits

The scene and GPU packets share one socket. Unchanged geometry, programs
and textures travel as references. New geometry and pixel data still cross
the socket and are copied at both ends. For a large animated mesh, keep
its attributes resident and update uniforms when the deformation can run
in the vertex shader. See [the packet limits](GPU-PACKET.md#limits-and-diagnostics).

GPU packets provide neither a shared-memory upload path nor direct access
to the compositor's GL context. Importing external GL or Vulkan images
would also require descriptor passing, format negotiation and explicit
ownership through the last GPU read. These are outside `gpu-v1`.

## Checks

```sh
meson test -C build/meson --print-errorlogs
(cd sdk && npm test)
node sdk/test/gpu-lifecycle.mjs
node sdk/test/render-gpu.mjs
node sdk/test/render-wayland.mjs
```

The Wayland check starts a nested compositor as a client, projects its
output onto a curved surface and verifies input and mirror updates.
The lifecycle test deliberately sends one invalid packet. Set `PROSCENIUM_TRACE_GPU=1` on
the compositor for the [upload, residency and timing counters](GPU-PACKET.md).
