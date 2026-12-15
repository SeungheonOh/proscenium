# Three.js in a Proscenium viewport

The optional `proscenium/three` entry point runs Three.js r187 in the Node
director. The compositor needs the `gpu-v1` feature and OpenGL ES 3.
`proscenium/three/fiber` adds React Three Fiber 9.8.2. Neither integration
loads when a world imports only `proscenium`. The development install includes
both packages. A production director that omits development dependencies
must provide the corresponding optional peers. Install `three@0.187` where
the SDK can resolve it. For JSX, also install `@react-three/fiber@9.8.2`.
TypeScript projects need `@types/three@0.187`.

## Put a live window on a mesh

```tsx
import { Screen, Text, Window } from "proscenium";
import { Surface } from "proscenium/gpu";
import { Three } from "proscenium/three/fiber";

export function Workspace({ id }: { id: number }) {
  return <Screen>
    <Three width={720} height={400} camera={{ position: [0, 0, 4], fov: 45 }}
      fallback={<Window window={id} width={640} height={400} />}
      surfaces={<Surface slot={1} width={640} height={400}>
        <Window window={id} width={640} height={400} />
        <Text size={22} x={16} y={16} color="white">A live view</Text>
      </Surface>}>
      <mesh rotation={[0, -.22, 0]}>
        <planeGeometry args={[4, 2.5]} />
        <meshBasicMaterial transparent>
          <surfaceTexture attach="map" args={[1]} />
        </meshBasicMaterial>
      </mesh>
      <mesh position={[1.8, -.8, .6]} onClick={e => console.log(e.point)}>
        <boxGeometry args={[.5, .5, .5]} />
        <meshStandardMaterial color="#c96e52" />
      </mesh>
      <ambientLight intensity={.35} />
      <directionalLight position={[3, 5, 4]} intensity={2.5} />
    </Three>
  </Screen>;
}
```

The two React trees have different hosts. The `surfaces` prop stays in
Proscenium's tree, so its layout, text, shaders and `Window` retain their
usual semantics. Fiber owns the meshes, lights and camera inside `Three`.
A positive slot number connects them within the viewport. Several materials
can sample one slot. A change inside a surface can update the rendered image
without calling Three again.

For a complete interactive stage, try [Cushions](../examples/cushions/README.md).
It uses Rapier to deform a Three.js mesh for each Wayland window. You can
throw one into another or click through any visible face to use the app.
The [Room variant](../examples/cushions/README.md#screen-as-a-window)
uses a simulated or attached motion sensor to shift the view and change
gravity while the windows stay interactive.

Use a single `Window` for the interactive presentation. For another view
of the same application, pass `windows={[preview]}` to `Three` or `Gpu`,
where `preview` is a `new WindowTexture(id, width, height, slot)` imported
from `proscenium/gpu`. Use that slot in the texture. This creates a mirror
and leaves configuration and application input with the original window.

The host sizes the viewport in logical pixels. Each surface has its own
pixel dimensions. A material's `map` samples a live surface as straight
linear color after decoding the compositor's premultiplied sRGB pixels.
Use `transparent` to preserve alpha. The default texture matrix flips the
vertical axis once between Three UVs and the top-left surface origin.

## Drive Three directly

```ts
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from "three/webgpu";
import type { GpuHandle } from "proscenium/gpu";
import { ProsceniumRenderer } from "proscenium/three";

export async function makeBox(view: GpuHandle) {
  const renderer = new ProsceniumRenderer({
    width: 480, height: 300, submit: frame => view.submit(frame),
  });
  await renderer.init();
  const camera = new PerspectiveCamera(50, 480 / 300, .1, 50);
  camera.position.z = 4;
  const scene = new Scene();
  const box = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ color: 0x6699ff }));
  box.userData.pickId = 42;
  scene.add(box);
  return {
    draw(angle: number) {
      box.rotation.y = angle;
      renderer.render(scene, camera);
    },
    async dispose() {
      box.geometry.dispose();
      box.material.dispose();
      await renderer.dispose();
    },
  };
}
```

Pass the handle of a mounted `<Gpu ref={view} width={480} height={300} />`.
Call `draw` once to show the box, then when its pose changes. For a mapped
panel, use `new SurfaceTexture(slot)` from `proscenium/three` as the
material's `map`. Dispose textures as well as their materials. After
editing a buffer, set the attribute's `needsUpdate` flag. The backend
retains an immutable copy per version, so a queued frame can safely use the
old geometry. Uniform groups are captured at draw time.

## Interaction and time

- Surface maps opt into native picking. The renderer submits the geometry,
  draw range, clip matrix and transformed UVs. C resolves the intersection
  and sends input through the existing UI and Wayland paths. Curving the
  actual position attribute changes the shape used by both drawing and
  picking. A deformation done only in a vertex shader cannot be inferred.
- For an ordinary mesh, set `mesh.userData.pickId` to a positive integer.
  The viewport receives `event.objectId`. Use `mesh.userData.pick = false`
  to exclude a decorative mesh. A mesh without a registered shape does
  not block picking through it.
- Fiber registers meshes with pointer handlers, including handlers on
  ancestors. The native hit selects the object. Fiber's raycaster computes
  its intersections and handles click, hover, movement and wheel events.
  The bridge models one mouse pointer and its implicit button grab. It
  does not implement a browser DOM, multitouch or browser controls.
- `Three` runs on demand. Pass `time={seconds}` to step Fiber's `useFrame`.
  Omit it for static content and event-driven updates. For a standalone
  Fiber tree, await `createThreeRoot({ width, height, submit })`, call
  `root.render(children, seconds)` and `root.advance(seconds)`, then await
  `root.dispose()`. The renderer starts no background animation loop.

## Backend and scope

[Three's common Renderer](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/Renderer.js)
owns traversal, culling, sorting, material updates and bindings.
`ProsceniumRenderer` uses the standard material library registered by
[WebGPURenderer](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgpu/WebGPURenderer.js).
[DirectRenderPipeline](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/DirectRenderPipeline.js)
applies output color conversion inside the material shader. This keeps the
visible geometry and its depth in the final pass. Blending occurs in output
space.

`ProsceniumBackend` implements [Backend](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/Backend.js).
It uses [GLSLNodeBuilder](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js)
to generate GLSL ES 3.00. It consumes the same named std140 groups and
sampled textures used by the [WebGL backend](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl-fallback/WebGLBackend.js).
The viewport receives one generic GPU frame. The compositor owns linking,
buffers, textures, depth testing and execution. The SDK depends on r187's
backend hooks, internal animation context and uniform layout. Recheck those
when upgrading. Fiber uses its [custom root API](https://r3f.docs.pmnd.rs/api/canvas#custom-canvas).

The tested subset covers indexed and nonindexed triangles, ordinary float
attributes, instance matrices and colors, basic and standard materials,
node materials, directional, hemisphere, point and ambient lighting,
RGBA8 data, the standard material's RG16F lookup texture and live UI maps.
Skeletal animation uses uniform blocks up to 16 KiB (256 bone matrices).
Larger skeletons require a floating-point bone texture, which this backend
does not support. Texture clones share one immutable upload per source
version. RGBA8 and RG16F use linear filtering. With `gpu-array-v1`, a
`DataArrayTexture` using RGBA, float and nearest filtering maps to a
layered RGBA32F resource. Three stores morph displacements in this texture
and updates expression weights in uniform blocks. The array stays resident
between expressions. Textures use clamp-to-edge.

Native picking requires one mesh per pick shape, xyz positions
and, for a surface, a two-component `uv` on channel zero. Geometry determines
hits even where a shader makes a pixel transparent.

The Three path targets one full viewport. Custom render targets, postprocessing,
shadow maps, transmission, raw ShaderMaterial, wireframe, compute, readback,
XR and arbitrary WebGL extensions are outside this subset. Use
`proscenium/gpu` for explicit shaders and multiple passes. Check
`useFeature("gpu-v1")` or provide `fallback` on older hosts. Fiber 9.8.2
can emit upstream deprecation warnings for Clock and CommonJS Three in Node.

## Checks

Run the SDK tests from `sdk`. With both builds in place, run
`node sdk/test/render-gpu.mjs` from the repository root. It checks the
actual scene socket, sampled colors, alpha, depth, input, Fiber state and
idle behavior. Use `MESA_GLES_VERSION_OVERRIDE=2.0` on Mesa to exercise the
fallback.
