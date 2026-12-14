import {
  BoxGeometry, Mesh, MeshBasicNodeMaterial, TSL, Vector3, type Node, type Vector4,
} from "three/webgpu";
import { SurfaceTexture } from "proscenium/three";
import { aspect, depth, grid } from "./physics.js";

// Keep the app legible in shadow. The soft key, reflected sky and contact
// darkening follow the deformed normals, even when the window turns over.
const print = TSL.glslFn(`
  vec3 printWindow(vec3 ink, vec3 n, vec3 p, vec3 eye, vec4 field) {
    vec3 v = normalize(eye - p);
    float key = max(dot(n, normalize(vec3(-.62,1.,.42))),0.);
    float fresnel = pow(1. - clamp(dot(n,v),0.,1.),4.);
    vec3 r = reflect(-v,n);
    float sheen = smoothstep(.67,.99,r.y) * (.12 + .88*fresnel);
    float softbox = pow(max(0.,dot(r,normalize(vec3(-.6,1.,.54)))),13.);
    vec3 c = ink * (.69 + key*.34 + n.y*.06);
    vec3 reflection = vec3(.7,.85,1.) * (.115*sheen+.037*fresnel) + vec3(1.,.92,.81)*(.06*softbox);
    if (field.z > 0.) {
      vec3 light = vec3(field.x,0.,field.y) - p;
      float d = length(light.xz);
      float power = smoothstep(0.,.23,field.z)*(1.-smoothstep(0.,4.,field.w));
      if (field.w >= 0.) power += exp(-abs(d-field.w));
      float lambert = max(0., dot(n,light)/max(.001,length(light)));
      reflection += vec3(.055,.54,.95)*power*lambert/(1.+.059*dot(light,light));
    }
    c += reflection * (1. - min(c,1.));
    return c * (.69 + .31*smoothstep(0.,.36,p.y));
  }
`);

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

// The six UV charts of a single closed box all sample the same Wayland
// surface. Build the binding once, then deform the actual pick mesh too.
const template = new BoxGeometry(aspect, 1, depth, 24, 16, 14);
const position = template.getAttribute("position"), uv = template.getAttribute("uv");
const weights = new Float32Array(position.count * grid.x * grid.y * grid.z);
const half = new Vector3(aspect, 1, depth).multiplyScalar(.5);
const round = .084;
const hi = half.clone().subScalar(round), lo = hi.clone().negate();
const spread = (t: number) => t * (1.4 - .4 * t * t);
let cursor = 0;
for (let i = 0; i < position.count; i++) {
  // Concentrate vertices near the fillets without stretching app content.
  const p = new Vector3().fromBufferAttribute(position, i).divide(half);
  p.set(spread(p.x), spread(p.y), spread(p.z)).multiply(half);
  uv.setXY(i, .5 + .5 * spread(2 * uv.getX(i) - 1), .5 + .5 * spread(2 * uv.getY(i) - 1));
  const core = p.clone().clamp(lo, hi);
  p.sub(core).setLength(round).add(core).divide(half).multiplyScalar(.5).addScalar(.5);
  // Rapier stores this lattice x-major, then y, then z.
  const x = weightsAt(p.x, grid.x), y = weightsAt(p.y, grid.y), z = weightsAt(p.z, grid.z);
  for (const u of x) for (const v of y) for (const w of z) weights[cursor++] = u * v * w;
}

export function pillow(id: number, field: Vector4) {
  const map = new SurfaceTexture(id);
  const geometry = template.clone(), vertices = geometry.getAttribute("position");
  const material = new MeshBasicNodeMaterial({ map });
  material.colorNode = print({
    ink: TSL.texture(map).rgb, n: TSL.normalWorld, p: TSL.positionWorld, eye: TSL.cameraPosition,
    field: TSL.uniform(field),
  }) as Node<"vec3">;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(particles: Float32Array) {
      let k = 0;
      for (let i = 0; i < vertices.count; i++) {
        let x = 0, y = 0, z = 0;
        for (let j = 0; j < particles.length; j += 3) {
          const w = weights[k++];
          x += w * particles[j];
          y += w * particles[j + 1];
          z += w * particles[j + 2];
        }
        vertices.setXYZ(i, x, y, z);
      }
      vertices.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.boundingSphere = null;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
