import {
  Mesh, PlaneGeometry, Vector3, type Camera, type Material, type Ray, type Scene,
} from "three/webgpu";
import { aspect, depth } from "./physics.js";
import { bind } from "./binding.js";

// BoxGeometry's six UV charts, in group order. The surface texture flips V
// for Wayland input, but the Three.js hit here is still bottom-up.
function onFace(face: number, u: number, v: number) {
  switch (face) {
    case 0: return new Vector3(1, v, 1 - u);
    case 1: return new Vector3(0, v, u);
    case 2: return new Vector3(u, 1, 1 - v);
    case 3: return new Vector3(u, 0, v);
    case 4: return new Vector3(u, v, 1);
    default: return new Vector3(1 - u, v, 0);
  }
}

export function pin(scene: Scene, source: number, material: Material) {
  // Share the source's material and SurfaceTexture. The plane has its own
  // pick triangles, so the compositor maps events back to the source.
  const geometry = new PlaneGeometry(1, 1, 9, 6);
  const uv = geometry.getAttribute("uv"), vertices = geometry.getAttribute("position");
  const mesh = new Mesh(geometry, material), reflection = new Mesh(geometry, material);
  mesh.frustumCulled = reflection.frustumCulled = false;
  mesh.userData.pick = reflection.userData.pick = false;
  reflection.layers.set(1);
  reflection.scale.y = -1;
  mesh.visible = reflection.visible = false;
  scene.add(mesh, reflection);
  let width = .53, face = -1, u = 0, v = 0;
  let deform: ReturnType<typeof bind> | undefined;

  function place(side: number, x: number, y: number) {
    const ratio = side < 2 ? depth : side < 4 ? aspect / depth : aspect;
    const height = width * ratio / aspect;
    const margin = (v: number, span: number) => Math.min(1 - span / 2 - .05, Math.max(.05 + span / 2, v));
    face = side;
    u = margin(x, width);
    v = margin(y, height);
    const points = [];
    for (let i = 0; i < uv.count; i++) {
      points.push(onFace(face, u + (uv.getX(i) - .5) * width, v + (uv.getY(i) - .5) * height));
    }
    deform = bind(points);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
  }

  function update(particles: Float32Array) {
    if (!deform) return;
    const p = vertices.array as Float32Array;
    deform(particles, p);
    geometry.computeVertexNormals();
    const n = geometry.getAttribute("normal").array;
    // A small clearance keeps the curved surfaces apart as the host flexes.
    for (let i = 0; i < p.length; i++) p[i] += .023 * n[i];
    vertices.needsUpdate = true;
    geometry.boundingSphere = null;
  }

  return {
    source, mesh, reflection, place, update,
    resize(delta: number) {
      width = Math.min(.74, Math.max(.24, width * Math.exp(-delta * .009)));
      place(face, u, v);
    },
    carry(ray: Ray, camera: Camera) {
      for (let i = 0; i < uv.count; i++) {
        vertices.setXYZ(i, uv.getX(i) - .5, (uv.getY(i) - .5) / aspect, 0);
      }
      vertices.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.boundingSphere = null;
      ray.at(.8, mesh.position);
      mesh.quaternion.copy(camera.quaternion);
      mesh.scale.setScalar(.18);
    },
    dispose() {
      scene.remove(mesh, reflection);
      geometry.dispose();
    },
  };
}
