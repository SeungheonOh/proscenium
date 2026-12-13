# Native GPU packets

A GPU viewport consumes an immutable list of passes. The SDK sends one
binary snapshot when its producer submits work. The compositor executes
that list on the render thread when the viewport needs drawing. No client
receives the compositor's GL context.

A simple director can submit a triangle directly.

```tsx
import { Gpu, type GpuFrame } from "proscenium/gpu";

const frame: GpuFrame = {
  passes: [{
    width: 960, height: 540,
    draws: [{
      attributes: [{
        size: 2,
        data: new Float32Array([-.7, -.6, .7, -.6, 0, .7]),
      }],
      indices: new Uint16Array([0, 1, 2]),
      vertex: `#version 300 es
        layout(location=0) in vec2 position;
        void main() { gl_Position = vec4(position, 0., 1.); }`,
      fragment: `#version 300 es
        precision highp float;
        uniform vec3 ink;
        out vec4 color;
        void main() { color = vec4(ink, 1.); }`,
      uniforms: { ink: [.9, .5, .2] },
    }],
  }],
};

export function Triangle() {
  return <Gpu width={480} height={270} frame={frame} fallback={null} />;
}
```

The pass dimensions are physical pixels, independent of the node's logical
size. The output is premultiplied RGBA8 with a 24-bit depth attachment.
Use premultiplied clear colors. A transparent viewport defaults to black
with zero alpha and clears depth to one. Geometry uses OpenGL clip space,
counterclockwise front faces and a less-than-or-equal depth test. Disabling
the test also disables depth writes. The last pass supplies the visible
texture.

## Transport and lifetimes

Only send packets after receiving `gpu-v1` in the protocol v3 welcome. This
requires an OpenGL ES 3 renderer. Create the viewport in an ordinary scene
commit first. The next JSON line may be a header of this form.

```json
{"type":"gpu","node":37,"bytes":1248}
```

Follow its newline with exactly `bytes` binary bytes. The next line starts
immediately after the packet. There is no extra separator. A malformed
header loses the framing boundary and closes the connection. If payload
validation fails, the compositor keeps the last accepted snapshot. Send
a complete packet with base zero to recover. Shader compilation happens
later on first use. A shader error fails that draw and the compositor
reports it through the viewport's error handler or log.

The SDK retains immutable resources by typed-array identity, including
pixel dimensions, layer count and format, and programs by source text. Change the
array object to replace its bytes. Uniforms and std140 blocks are in the
changing command section. Each packet declares the entire live resource
table. A resource missing from a table expires after earlier frames stop
using it. A reconnect, viewport replacement or producer reset starts with
a complete table. Apply backpressure **before** encoding so later packets
never refer to a dropped one.

The renderer allocates buffers, textures and programs lazily. Matching
pass sizes reuse color and depth storage. The completed output is reusable
as long as the snapshot and input texture generation are unchanged. A
change to an input can rerun a list without uploading the geometry again.
The render thread issues passes in dependency order and destroys GL
objects after the final owner releases them. No readback is needed to use
an earlier pass or a live surface.

## Binary format

All words are little-endian unsigned 32-bit integers unless marked
`f32`. A blob consists of a byte count, that many bytes, and padding to
a multiple of four bytes. A string is a blob containing nonempty UTF-8
with one terminating zero included in the count. New encoders write zero
padding. Slots, pass numbers and attribute locations start at zero.

The header contains five words in order.

| Word | Meaning |
| --- | --- |
| 0 | ASCII `GPU1` (`0x31555047`) |
| 1 | Nonzero snapshot serial in this viewport |
| 2 | Previous serial when reusing resources, otherwise 0 |
| 3 | Number of resource entries |
| 4 | Number of passes |

Each resource entry starts with its tag.

| Tag | Following fields |
| --- | --- |
| 0 | Slot in the previous table |
| 1 | Blob of packed finite `f32` vertex components |
| 2 | Blob of unsigned 16-bit indices |
| 3 | Blob of unsigned 32-bit indices |
| 4 | Width, height, tightly packed RGBA8 blob |
| 5 | Vertex and fragment shader source strings |
| 6 | Width, height, tightly packed RG16F blob with two half floats per pixel |
| 7 | Width, height, layer count, tightly packed RGBA32F blob in layer order. Requires `gpu-array-v1` |

Tag 7 accepts 1–256 equal-size layers, four finite floats per texel,
with no gaps between rows or layers. Both the packet size and the
resident resource budget still apply. The SDK checks the optional feature
even when referencing an existing array. A host with only `gpu-v1` accepts
the original resource tags 0–6.

After the table, each pass supplies width, height, four `f32` clear
components, draw count and then its draws. A draw is a triangle list.
Its first ten words are the program slot, flags, first, count, instance
count, index slot plus one (zero for arrays), attribute count, float
uniform count, block count and texture count. First and count are in
indices for an indexed draw and vertices otherwise. Count must be a
positive multiple of three. Empty passes have a draw count of zero.

| Flag bits | Meaning |
| --- | --- |
| 0–1 | Cull 0 none, 1 back, 2 front |
| 2–3 | Blend 0 none, 1 premultiplied, 2 straight alpha, 3 additive |
| 4 | Depth test |
| 5 | Depth write |
| 6 | Pick declaration follows |
| 7–31 | Reserved, must be zero |

The variable fields follow in this order.

1. Each attribute supplies its resource slot, component count (1–4)
   and instance divisor. A divisor of zero advances once per vertex.
   The first attribute is location zero. Consecutive locations use
   separate tightly packed float arrays.
2. Each float uniform supplies a name string and blob of 1, 2, 3, 4, 9
   or 16 finite `f32` values. Matrices are column-major. Reflection
   distinguishes a two-by-two matrix from a four-component vector.
3. Each uniform block supplies its GLSL block name string and a blob
   holding the complete std140 layout, including padding.
4. Each texture supplies its sampler name string, source tag and index.
   Tag 0 reads a positive UI surface ID. A missing surface samples
   transparent black. Tag 1 reads an earlier pass number. Tag 2 reads a
   pixel resource slot. Sampling uses clamp-to-edge and linear filtering
   except for RGBA32F arrays, which use nearest filtering.
   Surface textures and uploaded pixels have row zero at `v = 0`.
   For the UI that is the top edge. An earlier GL pass has its bottom
   edge at `v = 0`.
5. When flag 6 is set, supply the position location, UV location plus
   one (zero if absent), surface ID, object ID and 16 column-major
   `f32` values mapping local coordinates to clip space. IDs can be
   zero when absent.

The driver may optimize away unused inputs. Every linked input must have
a matching binding. Ordinary uniforms support float scalars, vectors,
square matrices, individual `sampler2D` textures and `sampler2DArray`
for resource tag 7. The sampler must match its resource. Put integer values
and arrays into std140 blocks. This interface does not expose compute,
storage writes, mipmaps, stencil, multisampling or direct
DMA-BUF import from a separate rendering engine.

Picking uses the registered triangle range and transform on the final
pass. Positions are local xyz triples. A surface requires top-left UV
pairs. Both attributes must advance per vertex. Explicit picks support
one instance per draw. Registration does not execute arbitrary vertex
deformation or fragment discard logic. Supply matching geometry and
UVs, or leave the mesh out of picking.

## Limits and diagnostics

| Scope | Limit |
| --- | --- |
| Packet and combined resident resource data | 64 MiB each |
| Resource entries | 8,192 |
| Passes and distinct input surfaces | 16 passes, 64 surfaces |
| Pass and image dimensions | 1–8,192 per axis, subject to device limits |
| Total render target pixels | 16,777,216 |
| Draws and triangles per viewport snapshot | 4,096 draws, 16,777,216 triangles including instances |
| Pickable triangles | 262,144 |
| Per draw | 16 attributes, 256 float uniforms, 12 uniform blocks, 16 textures |
| Shader string, binding name and uniform block | 1 MiB, 256 bytes, 64 KiB respectively |

These bounds protect the packet reader and resource tables. A trusted
director still controls shader cost and the number of viewports.

Set `PROSCENIUM_TRACE_GPU=1` to log each mesh submission to stderr.
`cache=1` records reuse of a completed viewport. On a fresh render,
`reused` counts entries from the previous table. `uploads` and
`upload_bytes` count actual vertex, index and pixel transfers. `programs`
counts new links. `block_bytes` counts streamed uniform blocks.
`resident_bytes` counts declared resource bytes including shader sources,
and `target_bytes` estimates color and depth storage at eight bytes per
pixel. These two figures exclude driver bookkeeping, transient allocations
and copies held by earlier snapshots.

`cpu_us` measures render-thread submission time. With
[EXT_disjoint_timer_query](https://registry.khronos.org/OpenGL/extensions/EXT/EXT_disjoint_timer_query.txt),
`sample` identifies an earlier snapshot whose query completed and
`gpu_us` gives its elapsed microseconds. The renderer never waits for a
query. Freedreno follows the output timer driver exclusion. A missing
or disjoint result reports `sample=0 gpu_us=-1`.
This timer covers GPU passes inside the viewport. The surrounding
compositor and UI surface preparation fall outside its scope.
