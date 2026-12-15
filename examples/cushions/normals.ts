import { BufferAttribute, type BufferGeometry } from "three/webgpu";

// Both skins are indexed triangles with tightly packed positions. Accumulate
// the same area-weighted normals as computeVertexNormals directly on the typed
// arrays, avoiding per-component getters on every deformed triangle.
export function smoothNormals(geometry: BufferGeometry) {
  const index = geometry.index!.array;
  const p = geometry.getAttribute("position").array;
  const out = new Float32Array(p.length);
  const normals = new BufferAttribute(out, 3);
  geometry.setAttribute("normal", normals);
  return () => {
    out.fill(0);
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i]*3, b = index[i+1]*3, c = index[i+2]*3;
      const x = p[b]-p[a], y = p[b+1]-p[a+1], z = p[b+2]-p[a+2];
      const u = p[c]-p[a], v = p[c+1]-p[a+1], w = p[c+2]-p[a+2];
      const nx = y*w-z*v, ny = z*u-x*w, nz = x*v-y*u;
      out[a] += nx; out[a+1] += ny; out[a+2] += nz;
      out[b] += nx; out[b+1] += ny; out[b+2] += nz;
      out[c] += nx; out[c+1] += ny; out[c+2] += nz;
    }
    for (let i = 0; i < out.length; i += 3) {
      const x = out[i], y = out[i+1], z = out[i+2];
      const k = 1/(Math.sqrt(x*x + y*y + z*z) || 1);
      out[i] *= k;
      out[i+1] *= k;
      out[i+2] *= k;
    }
    normals.needsUpdate = true;
  };
}
