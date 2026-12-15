import { Vector3 } from "three/webgpu";
import { aspect, depth, grid } from "./physics.js";

// Cubic Hermite interpolation with centered tangents. Each particle lies
// on the curve so a localized contact produces a dent at the hit point.
function weightsAt(t: number, count: number) {
  const x = Math.max(0, Math.min(1, t)) * (count - 1);
  const i = Math.min(Math.floor(x), count - 2), u = x - i;
  const basis = new Array<number>(count).fill(0);
  function tangent(at: number, scale: number) {
    const left = Math.max(0, at - 1), right = Math.min(count - 1, at + 1);
    basis[left] -= scale / (right - left);
    basis[right] += scale / (right - left);
  }
  basis[i + 1] = u * u * (3 - 2 * u);
  basis[i] = 1 - basis[i + 1];
  tangent(i, u * (1 - u) ** 2);
  tangent(i + 1, u * u * (u - 1));
  return basis;
}

const half = new Vector3(aspect, 1, depth).multiplyScalar(.5);
const round = .084;
const hi = half.clone().subScalar(round), lo = hi.clone().negate();

// Bind the skin and any attached app to the same lattice. Points are
// expressed in unit cube coordinates.
export function bind(points: Vector3[]) {
  // A flat face touches just one layer of the lattice. Cache the nonzero
  // terms in particle order so deformation never visits the other layers.
  const ends = new Uint32Array(points.length);
  const offsets: number[] = [], coefficients: number[] = [];
  for (const [i, point] of points.entries()) {
    const p = point.clone().multiplyScalar(2).subScalar(1).multiply(half);
    const core = p.clone().clamp(lo, hi);
    p.sub(core).clampLength(0, round).add(core).divide(half).multiplyScalar(.5).addScalar(.5);
    // Rapier stores this lattice x-major, then y, then z.
    const x = weightsAt(p.x, grid.x), y = weightsAt(p.y, grid.y), z = weightsAt(p.z, grid.z);
    let offset = 0;
    for (const u of x) for (const v of y) for (const w of z) {
      const weight = u * v * w;
      if (weight) {
        offsets.push(offset);
        coefficients.push(weight);
      }
      offset += 3;
    }
    ends[i] = offsets.length;
  }
  const indices = new Uint16Array(offsets), weights = new Float32Array(coefficients);
  return (particles: Float32Array, out: Float32Array) => {
    let k = 0;
    for (let i = 0, vertex = 0; i < out.length; i += 3, ++vertex) {
      let x = 0, y = 0, z = 0;
      for (const end = ends[vertex]; k < end; ++k) {
        const j = indices[k], w = weights[k];
        x += w * particles[j];
        y += w * particles[j + 1];
        z += w * particles[j + 2];
      }
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
    }
  };
}
