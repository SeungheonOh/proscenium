import {
  BoxGeometry, Mesh, MeshBasicNodeMaterial, TSL, Vector3, type Node, type Vector4,
} from "three/webgpu";
import { SurfaceTexture } from "proscenium/three";
import { aspect, depth } from "./physics.js";
import { smoothNormals } from "./normals.js";
import { bind } from "./binding.js";

// Keep the app legible in shadow. The soft key, reflected sky and contact
// darkening follow the deformed normals, even when the window turns over.
const print = TSL.glslFn(`
  vec3 printWindow(vec3 ink, vec3 n, vec3 p, vec3 eye, vec4 field) {
    if (p.y < 0.) return ink*(.84*exp(.43*p.y));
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

// The six UV charts of a single closed box all sample the same Wayland
// surface. Build the binding once, then deform the actual pick mesh too.
const template = new BoxGeometry(aspect, 1, depth, 24, 16, 14);
const position = template.getAttribute("position"), uv = template.getAttribute("uv");
const points: Vector3[] = [], half = new Vector3(aspect, 1, depth).multiplyScalar(.5);
const spread = (t: number) => t * (1.4 - .4 * t * t);
for (let i = 0; i < position.count; i++) {
  // Concentrate vertices near the fillets without stretching app content.
  const p = new Vector3().fromBufferAttribute(position, i).divide(half);
  points.push(p.set(spread(p.x), spread(p.y), spread(p.z)).multiplyScalar(.5).addScalar(.5));
  uv.setXY(i, .5 + .5 * spread(2 * uv.getX(i) - 1), .5 + .5 * spread(2 * uv.getY(i) - 1));
}
const deform = bind(points);

export function pillow(id: number, field: Vector4) {
  const map = new SurfaceTexture(id);
  const geometry = template.clone(), vertices = geometry.getAttribute("position");
  const normals = smoothNormals(geometry);
  const material = new MeshBasicNodeMaterial({ map });
  material.colorNode = print({
    ink: TSL.texture(map).rgb, n: TSL.normalWorld, p: TSL.positionWorld, eye: TSL.cameraPosition,
    field: TSL.uniform(field),
  }) as Node<"vec3">;
  const mesh: Mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  // Reuse the vertex buffers and the live surface for the floor reflection.
  const reflection: Mesh = new Mesh(geometry, material);
  reflection.layers.set(1);
  reflection.scale.y = -1;
  reflection.userData.pick = false;
  reflection.frustumCulled = false;
  reflection.visible = false;
  return {
    mesh, reflection, material,
    update(particles: Float32Array) {
      deform(particles, vertices.array as Float32Array);
      vertices.needsUpdate = true;
      normals();
      geometry.boundingSphere = null;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
