import assert from "node:assert/strict";
import test from "node:test";
import { PacketEncoder } from "../dist/gpu/packet.js";
import { SurfaceTexture } from "../dist/gpu/types.js";

function triangle() {
  return {
    vertex: "#version 300 es\nlayout(location=0) in vec3 p;void main(){gl_Position=vec4(p,1.);}",
    fragment: "#version 300 es\nprecision highp float;out vec4 c;void main(){c=vec4(1.);}",
    attributes: [{ data: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), size: 3 }],
    indices: new Uint16Array([0, 1, 2]),
  };
}

const pass = (...draws) => ({ width: 480, height: 320, draws });
const frame = (...draws) => ({ passes: [pass(...draws)] });
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];

test("GPU packets keep immutable resources and replay a complete scene after reset", () => {
  const encoder = new PacketEncoder();
  const mesh = triangle();
  const data = frame(mesh, { ...mesh });
  const first = encoder.encode(data);
  assert.equal(first.toString("ascii", 0, 4), "GPU1");
  assert.equal(first.readUInt32LE(8), 0);
  assert.equal(first.readUInt32LE(12), 3);
  assert.ok(first.includes(mesh.vertex));
  const next = encoder.encode(data);
  assert.equal(next.readUInt32LE(8), first.readUInt32LE(4));
  assert.equal(next.includes(mesh.vertex), false);
  assert.ok(next.length < first.length);
  for (let i = 0; i < 3; ++i) {
    assert.equal(next.readUInt32LE(20 + i * 8), 0);
    assert.equal(next.readUInt32LE(24 + i * 8), i);
  }
  const edited = encoder.encode(frame({ ...mesh, indices: mesh.indices.slice() }));
  assert.equal(edited.readUInt32LE(36), 2);
  encoder.encode(frame()); // a resource absent from the last table is no longer resident
  const reappeared = encoder.encode(data);
  assert.equal(reappeared.readUInt32LE(8), 0);
  assert.equal(reappeared.length, first.length);
  encoder.reset();
  assert.deepEqual(encoder.encode(data), first);
});

test("GPU declaration errors leave the last valid resource table intact", () => {
  const encoder = new PacketEncoder();
  const mesh = triangle();
  encoder.encode(frame(mesh));
  const invalid = [
    { first: 1, count: 3 },
    { count: 2 },
    { indices: new Uint32Array([7, 4, 1]) },
    { attributes: [{ data: new Float32Array([1, NaN, 2]), size: 1 }] },
    { attributes: [...mesh.attributes, { data: new Float32Array([1]), size: 1, divisor: 1 }], instances: 2 },
    { blocks: { data: new Uint8Array(3) } },
    { uniforms: { color: [0, 1, Infinity] } },
    { textures: { image: new SurfaceTexture(0) } },
    { textures: { image: { pass: 0 } } },
    { textures: { image: { width: 2, height: 1, data: new Uint8Array(4) } } },
    { pick: { matrix: identity, position: 0, surface: 1 } },
    { pick: { matrix: identity, position: 0, uv: -1 } },
    { pick: { matrix: identity, position: 0, uv: -1, surface: 1 } },
    { first: 0x7ffffffe, count: 3, attributes: [], indices: undefined },
    { pick: { matrix: identity, position: 0 }, instances: 2 },
  ];
  for (const change of invalid)
    assert.throws(() => encoder.encode(frame({ ...mesh, ...change })), RangeError);
  assert.throws(() => encoder.encode({ passes: [] }), RangeError);
  assert.throws(() => encoder.encode({ passes: [{ ...pass(), width: 0 }] }), RangeError);
  const valid = encoder.encode(frame(mesh));
  assert.equal(valid.readUInt32LE(4), 2);
  assert.equal(valid.readUInt32LE(8), 1);
});

test("GPU supports indexed ranges, instancing, offscreen inputs and byte-exact views", () => {
  const encoder = new PacketEncoder();
  const mesh = triangle();
  const indices = new Uint32Array([0xffffffff, 0, 1, 2]);
  const texels = new Uint8Array([0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6]).subarray(1, 5);
  const packet = encoder.encode({ passes: [
    pass({ ...mesh, indices, first: 1, count: 3, instances: 2,
      attributes: [...mesh.attributes, { data: new Float32Array([1, 2]), size: 1, divisor: 1 }] }),
    pass({ ...mesh, textures: {
      image: { width: 1, height: 1, data: texels }, previous: { pass: 0 }, ui: new SurfaceTexture(2),
    }, pick: { matrix: identity, position: 0, id: 8 } }),
  ] });
  assert.equal(packet.readUInt32LE(16), 2);
  assert.ok(packet.includes(texels));
  assert.equal(packet.includes(new Uint8Array(texels.buffer)), false);
});

test("GPU string lengths count UTF-8 bytes and padding is always initialized", () => {
  for (const suffix of ["", "1", "12", "123"]) {
    const mesh = triangle();
    mesh.vertex += "\n// 篠 " + suffix;
    const packet = new PacketEncoder().encode(frame(mesh));
    const bytes = Buffer.byteLength(mesh.vertex);
    assert.equal(packet.readUInt32LE(24), bytes + 1);
    assert.equal(packet.toString("utf8", 28, 28 + bytes), mesh.vertex);
    const padding = 4 - bytes % 4;
    assert.deepEqual(packet.subarray(28 + bytes, 28 + bytes + padding), Buffer.alloc(padding));
  }
  assert.throws(() => new PacketEncoder().encode(frame({ ...triangle(), vertex: "a\0b" })), TypeError);
});

test("GPU layer textures require negotiation and reuse only matching layouts", () => {
  const encoder = new PacketEncoder(), mesh = triangle();
  const image = { format: "rgba32f-array", width: 2, height: 1, layers: 2,
    data: new Float32Array(16).fill(42.25) };
  const draw = patch => ({ ...mesh, textures: { morph: { ...image, ...patch } } });
  const submit = patch => encoder.encode(frame(draw(patch)), true);
  assert.throws(() => encoder.encode(frame(draw())), /gpu-array-v1/);
  const first = submit();
  const bytes = Buffer.from(image.data.buffer);
  assert.ok(first.includes(bytes));
  assert.throws(() => encoder.encode(frame(draw())), /gpu-array-v1/);
  for (const invalid of [{ layers: 0 }, { layers: 1.5 }, { layers: 257 }, { layers: 1 },
    { data: new Uint8Array(64) }, { data: new Float32Array(16).fill(NaN) }]) {
    assert.throws(() => submit(invalid), RangeError);
  }
  const kept = submit();
  assert.equal(kept.readUInt32LE(8), first.readUInt32LE(4));
  assert.equal(kept.includes(bytes), false);
  assert.ok(submit({ width: 1, layers: 4 }).includes(bytes));
  assert.ok(submit().includes(bytes));
  const both = encoder.encode(frame(draw(), draw({ width: 1, layers: 4 })), true);
  assert.equal(both.readUInt32LE(12), 5);
});
