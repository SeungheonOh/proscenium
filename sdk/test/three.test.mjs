// Node-only tests. The native probe checks the same draws against actual GLES pixels.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h, useState } from "react";
import {
  AmbientLight, Backend, Bone, BoxGeometry, DataTexture, DataUtils, DirectionalLight, DoubleSide,
  Float16BufferAttribute, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  MeshBasicNodeMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Renderer, Scene,
  Skeleton, SkinnedMesh, SRGBColorSpace, Uint16BufferAttribute,
} from "three/webgpu";
import { ivec2, texture, textureLoad } from "three/tsl";
import { PacketEncoder } from "../dist/gpu/packet.js";
import { ProsceniumBackend, ProsceniumRenderer, SurfaceTexture } from "../dist/three/index.js";

async function setup(t, geometry, material) {
  const frames = [];
  const renderer = new ProsceniumRenderer({ width: 400, height: 300, submit: f => frames.push(f) });
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 4 / 3, .1, 100);
  camera.position.z = 3;
  const mesh = new Mesh(geometry, material);
  scene.add(mesh);
  await renderer.init();
  t.after(async () => {
    material.map?.dispose();
    material.dispose();
    geometry.dispose();
    await renderer.dispose();
  });
  function render() {
    const count = frames.length;
    renderer.render(scene, camera);
    assert.equal(frames.length, count + 1);
    const { passes } = frames.at(-1);
    assert.equal(passes.length, 1);
    assert.equal(passes[0].draws.length, 1);
    return passes[0].draws[0];
  }
  return { frames, renderer, scene, camera, mesh, render };
}

test("Three.js renders a real indexed box, retaining geometry while the camera moves", async t => {
  const box = new BoxGeometry();
  const { frames, renderer, render, mesh, camera, scene } = await setup(t, box, new MeshBasicMaterial({ color: 0x6699ff }));
  assert.ok(renderer instanceof Renderer);
  assert.ok(renderer.backend instanceof Backend && renderer.backend instanceof ProsceniumBackend);
  mesh.userData.pickId = 7;
  const draw = render();
  assert.equal(draw.count, 36);
  assert.equal(draw.cull, "back");
  assert.equal(draw.pick.id, 7);
  assert.deepEqual(draw.indices, box.index.array);
  assert.deepEqual(draw.attributes[draw.pick.position].data, box.attributes.position.array);
  assert.match(draw.vertex, /^#version 300 es/);
  assert.match(draw.vertex, /gl_Position/);
  assert.match(draw.fragment, /fragColor/);
  assert.ok(draw.blocks.object.byteLength && draw.blocks.render.byteLength);
  assert.equal(renderer.info.render.triangles, 12);
  const bytes = draw.blocks.render.slice();
  camera.position.x = .5;
  const moved = render();
  assert.deepEqual(draw.blocks.render, bytes);
  assert.notDeepEqual(moved.blocks.render, bytes);
  assert.notDeepEqual(moved.pick.matrix, draw.pick.matrix);
  assert.equal(moved.indices, draw.indices);
  assert.equal(moved.attributes[0], draw.attributes[0]);
  const unchanged = render();
  assert.equal(unchanged.blocks.object, moved.blocks.object);
  assert.equal(unchanged.blocks.render, moved.blocks.render);
  const encoder = new PacketEncoder();
  const first = encoder.encode(frames[0]);
  const second = encoder.encode(frames[1]);
  assert.ok(second.length < first.length);
  box.attributes.position.setX(0, .25);
  box.attributes.position.needsUpdate = true;
  const edited = render();
  assert.notEqual(edited.attributes[0].data, moved.attributes[0].data);
  assert.equal(edited.attributes[0].data[0], .25);
  assert.equal(moved.attributes[0].data[0], .5);
  mesh.visible = false;
  renderer.setClearColor(0x6699ff, .5);
  renderer.render(scene, camera);
  assert.deepEqual(frames.at(-1).passes[0].draws, []);
  const clear = frames.at(-1).passes[0].clear;
  assert.ok(clear.every((n, i) => Math.abs(n - [.2, .3, .5, .5][i]) < .0001));
});

test("half-float positions use the same decoded coordinates for drawing and picking", async t => {
  const plane = new PlaneGeometry();
  const positions = plane.attributes.position.array;
  const half = new Float16BufferAttribute(Array.from(positions, DataUtils.toHalfFloat), 3);
  plane.setAttribute("position", half);
  const { render, mesh } = await setup(t, plane, new MeshBasicMaterial());
  mesh.userData.pickId = 1;
  const draw = render();
  assert.deepEqual(draw.attributes[draw.pick.position].data, positions);
});

test("nonindexed draw ranges and reversed transforms reach the native raster state", async t => {
  const source = new BoxGeometry();
  const box = source.toNonIndexed();
  source.dispose();
  box.setDrawRange(3, 6);
  const { render, mesh, renderer } = await setup(t, box, new MeshBasicMaterial());
  mesh.scale.x = -1;
  const draw = render();
  assert.equal(draw.count, 6);
  assert.equal(draw.first, 3);
  assert.equal(draw.cull, "front");
  assert.equal(draw.indices, undefined);
  await assert.rejects(renderer.setAnimationLoop(() => {}), /director/);
});

test("r187 instance transforms use four per-instance columns and refresh on mutation", async t => {
  const geometry = new BoxGeometry();
  const material = new MeshBasicMaterial();
  const { render, scene, mesh } = await setup(t, geometry, material);
  const instances = new InstancedMesh(geometry, material, 2);
  scene.remove(mesh);
  scene.add(instances);
  t.after(() => instances.dispose());
  instances.setMatrixAt(1, new Matrix4().makeTranslation(.5, 0, 0));
  instances.instanceMatrix.needsUpdate = true;
  const first = render();
  const columns = first.attributes.filter(a => a.divisor === 1);
  assert.equal(first.instances, 2);
  assert.equal(columns.length, 4);
  assert.deepEqual(Array.from(columns[3].data), [0, 0, 0, 1, .5, 0, 0, 1]);
  instances.setMatrixAt(1, new Matrix4().makeTranslation(-.5, 0, 0));
  instances.instanceMatrix.needsUpdate = true;
  assert.equal(render().attributes.filter(a => a.divisor === 1)[3].data[4], -.5);
  assert.equal(columns[3].data[4], .5);
});

test("a live surface samples and picks in the same top-left space", async t => {
  const map = new SurfaceTexture(3);
  const { render, mesh } = await setup(t, new PlaneGeometry(), new MeshBasicMaterial({ map, side: DoubleSide }));
  const first = render();
  assert.equal(first.cull, "none");
  assert.equal(first.pick.surface, 3);
  assert.equal(Object.values(first.textures)[0].surface, 3);
  const uv = first.attributes[first.pick.uv];
  assert.deepEqual(Array.from(uv.data), [0, 0, 1, 0, 0, 1, 1, 1]);
  assert.equal(render().attributes[first.pick.uv], uv);
  map.offset.x = .125;
  const changed = render();
  assert.equal(changed.attributes[changed.pick.uv].data[0], .125);
  mesh.userData.pick = false;
  assert.equal(render().pick, undefined);
});

test("TSL level and texel reads decode the same surface color as regular sampling", async t => {
  const map = new SurfaceTexture(2);
  t.after(() => map.dispose());
  const material = new MeshBasicNodeMaterial();
  material.colorNode = texture(map).level(0).add(textureLoad(map, ivec2(0, 0)));
  const { render } = await setup(t, new PlaneGeometry(), material);
  const { fragment, uniforms } = render();
  assert.match(fragment, /stage_sample\(textureLod\(/);
  assert.match(fragment, /stage_sample\(texelFetch\(/);
  assert.equal(Object.values(uniforms)[0], 2);
});

test("surfaces sharing geometry retain their own pick UV buffers across frames", async t => {
  const geometry = new PlaneGeometry();
  const map = new SurfaceTexture(1);
  const { renderer, frames, scene, camera } = await setup(t, geometry, new MeshBasicMaterial({ map }));
  const crop = new SurfaceTexture(2);
  crop.offset.x = .125;
  const material = new MeshBasicMaterial({ map: crop });
  t.after(() => { material.dispose(); crop.dispose(); });
  scene.add(new Mesh(geometry, material));
  function uvs() {
    renderer.render(scene, camera);
    return frames.at(-1).passes[0].draws.map(draw => draw.attributes[draw.pick.uv]);
  }
  const first = uvs(), next = uvs();
  assert.equal(first.length, 2);
  assert.notEqual(first[0].data[0], first[1].data[0]);
  assert.equal(first[0], next[0]);
  assert.equal(first[1], next[1]);
});

test("Three packs lighting and its RG16F DFG table for a standard material", async t => {
  const { render, scene } = await setup(t, new BoxGeometry(), new MeshStandardMaterial({ roughness: .3 }));
  const light = new DirectionalLight(0xffffff, 1);
  scene.add(light, new AmbientLight(0xffffff, .4));
  const a = render();
  const lut = Object.values(a.textures).find(texture => texture.format === "rg16f");
  assert.ok(lut && lut.data instanceof Uint16Array);
  assert.equal(lut.data.length, lut.width * lut.height * 2);
  light.intensity = 3;
  const b = render();
  assert.ok(Object.values(b.textures).includes(lut));
  assert.notDeepEqual(a.blocks.render, b.blocks.render);
});

test("data texture uploads are versioned and old frame bytes remain valid", async t => {
  const data = new Uint8Array([120, 220, 30, 255]);
  const map = new DataTexture(data, 1, 1);
  map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;
  const { render } = await setup(t, new PlaneGeometry(), new MeshBasicMaterial({ map }));
  const pixels = () => Object.values(render().textures)[0].data;
  const first = pixels();
  assert.equal(first, pixels());
  data[0] = 82;
  map.needsUpdate = true;
  assert.equal(pixels()[0], 82);
  assert.equal(first[0], 120);
});

test("cloned texture views share source uploads and snapshot Node buffers", async t => {
  const data = Buffer.from([100, 120, 140, 255]);
  const map = new DataTexture(data, 1, 1);
  const view = map.clone();
  view.offset.x = .25;
  t.after(() => view.dispose());
  const { render } = await setup(t, new PlaneGeometry(), new MeshBasicMaterial({ map, alphaMap: view }));
  const pixels = () => Object.values(render().textures).map(texture => texture.data);
  const first = pixels();
  assert.equal(first.length, 2);
  assert.equal(first[0], first[1]);
  data[0] = 3;
  view.needsUpdate = true;
  const next = pixels();
  assert.equal(next[0], next[1]);
  assert.equal(next[0][0], 3);
  assert.equal(first[0][0], 100);
});

test("skeletal animation updates the bone block without rebuilding geometry", async t => {
  const geometry = new PlaneGeometry();
  geometry.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(16), 4));
  geometry.setAttribute("skinWeight", new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0,
    1, 0, 0, 0, 1, 0, 0, 0], 4));
  const material = new MeshBasicMaterial();
  const { scene, mesh, render } = await setup(t, geometry, material);
  const model = new SkinnedMesh(geometry, material);
  const bone = new Bone();
  model.add(bone);
  model.bind(new Skeleton([bone]));
  t.after(() => model.skeleton.dispose());
  scene.remove(mesh);
  scene.add(model);
  const first = render();
  const key = Object.keys(first.blocks).find(name => name.startsWith("NodeBuffer"));
  assert.ok(key);
  assert.equal(first.blocks[key].length, 64);
  bone.position.x = .25;
  const next = render();
  assert.equal(next.attributes[0], first.attributes[0]);
  assert.equal(new DataView(first.blocks[key].buffer).getFloat32(48, true), 0);
  assert.equal(new DataView(next.blocks[key].buffer).getFloat32(48, true), .25);
});

test("Fiber uses the director's clock, raycasts clicks and sleeps after the state update", async t => {
  const { createThreeRoot } = await import("../dist/three/fiber.js");
  const { useFrame } = await import("@react-three/fiber");
  const frames = [], times = [], hits = [];
  const root = await createThreeRoot({ width: 400, height: 300, submit: frame => frames.push(frame) });
  t.after(() => root.dispose());
  function Box() {
    const [selected, set] = useState(false);
    useFrame((_state, delta) => times.push(delta));
    return h("mesh", { onClick: e => { hits.push(e.distance); set(true); } },
      h("boxGeometry"), h("meshBasicMaterial", { color: selected ? "blue" : "red" }));
  }
  root.render(h(Box), 0);
  root.advance(.25);
  assert.deepEqual(times, [0, .25]);
  const first = frames[0].passes[0].draws[0];
  assert.ok(first.pick.id > 0);
  function click(x, y) {
    const event = { localX: x, localY: y, modifiers: [], button: 272 };
    root.dispatch("onPointerDown", event);
    root.dispatch("onPointerUp", event);
  }
  click(2, 3);
  assert.equal(hits.length, 0);
  click(200, 150);
  assert.deepEqual(hits, [4.5]);
  await new Promise(done => setImmediate(done));
  assert.equal(frames.length, 3);
  assert.notDeepEqual(frames.at(-1).passes[0].draws[0].blocks.object, first.blocks.object);
  await new Promise(done => setImmediate(done));
  assert.equal(frames.length, 3);
});

test("Fiber ignores in-frame invalidation and cannot reopen a closing root", async () => {
  const { createThreeRoot } = await import("../dist/three/fiber.js");
  const { useFrame } = await import("@react-three/fiber");
  let draws = 0;
  const options = { width: 400, height: 300, submit: () => draws++ };
  const root = await createThreeRoot(options);
  function Scene() {
    useFrame(state => { if (draws < 3) state.invalidate(); });
    return null;
  }
  root.render(h(Scene));
  await new Promise(done => setImmediate(done));
  const disposing = root.dispose();
  await assert.rejects(root.configure(options), /disposed/);
  await disposing;
  assert.equal(draws, 1);
});

test("Three morph targets share one retained float array texture across expressions", async t => {
  const geometry = new PlaneGeometry(1, 1);
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [0.25, -0.5].map(dx =>
    new Float32BufferAttribute([dx,0,0, 0,0,0, 0,0,0, 0,0,0], 3));
  const { frames, mesh, render } = await setup(t, geometry, new MeshBasicMaterial());
  const initial = render();
  const morph = draw => Object.values(draw.textures).find(map => map.format === "rgba32f-array");
  const layer = morph(initial);
  assert.equal(layer.layers, 2);
  assert.ok(layer.data instanceof Float32Array);
  assert.equal(layer.data[0], .25);
  assert.equal(layer.data[layer.width * layer.height * 4], -.5);
  const encoder = new PacketEncoder();
  const full = encoder.encode(frames[0], true);
  mesh.morphTargetInfluences[1] = .7;
  const smile = render();
  assert.equal(morph(smile).data, layer.data);
  assert.notDeepEqual(smile.blocks, initial.blocks);
  assert.ok(encoder.encode(frames[1], true).length < full.length);
});
