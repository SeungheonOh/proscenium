import type { RigidBody } from "@dimforge/rapier3d-compat";
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicNodeMaterial,
  TSL, type Node, type Vector4,
} from "three/webgpu";
import { ballLimit, radius, waveRange } from "./physics.js";

// Expand a strip toward the camera in the vertex shader. A frozen trail can
// be viewed from any angle without rebuilding it or advancing its clock.
const ribbon = TSL.glslFn(`
  vec3 ribbon(vec3 p, vec3 tangent, vec3 eye, vec2 uv) {
    vec3 side = cross(eye-p,tangent);
    return p + side*(uv.y*uv.x*${radius.toFixed(3)})/max(length(side),.0001);
  }
`);
const fade = TSL.glslFn(`
  float fade(vec2 uv) {
    return uv.x*uv.x*(.43*exp(-3.*uv.y*uv.y)+.53*exp(-49.*uv.y*uv.y));
  }
`);

const samples = 30;
export function trails(colors: Color[]) {
  const geometry = new BufferGeometry();
  const count = ballLimit * samples * 2;
  const position = new BufferAttribute(new Float32Array(count * 3), 3);
  const tangent = new BufferAttribute(new Float32Array(count * 3), 3);
  const tint = new BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new BufferAttribute(new Float32Array(count * 2), 2);
  const indices = [];
  for (let i = 0; i < ballLimit; i++) {
    const c = colors[i % colors.length];
    for (let j = 0; j < samples; j++) {
      const k = 2 * (i * samples + j), t = 1 - j / (samples - 1);
      uv.setXY(k, t, -1).setXY(k + 1, t, 1);
      tint.setXYZ(k, c.r, c.g, c.b).setXYZ(k + 1, c.r, c.g, c.b);
      if (j) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
    }
  }
  geometry.setAttribute("position", position).setAttribute("direction", tangent);
  geometry.setAttribute("tint", tint).setAttribute("uv", uv).setIndex(indices);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  material.forceSinglePass = true;
  material.positionNode = ribbon({
    p: TSL.positionLocal, tangent: TSL.attribute("direction", "vec3"), eye: TSL.cameraPosition, uv: TSL.uv(),
  }) as Node<"vec3">;
  material.opacityNode = fade({ uv: TSL.uv() }) as Node<"float">;
  material.colorNode = TSL.attribute("tint", "vec3");
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const owners: RigidBody[] = [];
  // Keep both sides at the same center until the shader expands them.
  function sample(balls: RigidBody[], advance = true) {
    for (let i = 0; i < balls.length; i++) {
      const ball = balls[i];
      if (!advance && owners[i] === ball) continue;
      const p = ball.translation();
      const begin = 2 * i * samples, end = begin + 2 * samples;
      if (owners[i] !== ball) {
        owners[i] = ball;
        for (let j = begin; j < end; j++) {
          position.setXYZ(j, p.x, p.y, p.z);
          tangent.setXYZ(j, 0, 0, 0);
        }
        continue;
      }
      const a = position.array, offset = begin * 3;
      const x = p.x - a[offset], y = p.y - a[offset + 1], z = p.z - a[offset + 2];
      for (const attr of [position, tangent])
        attr.array.copyWithin(offset + 6, offset, end * 3 - 6);
      position.setXYZ(begin, p.x, p.y, p.z).setXYZ(begin + 1, p.x, p.y, p.z);
      tangent.setXYZ(begin, x, y, z).setXYZ(begin + 1, x, y, z);
    }
  }
  return {
    mesh, sample,
    update(balls: RigidBody[]) {
      // A shot can be drawn immediately, before its first physics step.
      sample(balls, false);
      const count = balls.length;
      mesh.visible = count > 0;
      owners.length = count;
      geometry.setDrawRange(0, count * (samples - 1) * 6);
      position.needsUpdate = tangent.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

// Draw all the sparks in a single mesh. Derive their age from the physical
// wavefront so a freeze or a camera orbit cannot desynchronize the two.
const streak = TSL.glslFn(`
  vec3 streak(vec3 v, vec2 uv, vec3 eye, vec4 field, float reach) {
    float t = field.w/reach;
    float h = max(0., t - uv.x*(.064+.067*t));
    vec3 start = vec3(field.x,.04,field.y);
    vec3 p = start + v*(h-.38*h*h);
    p.y -= 5.*h*h;
    vec3 velocity = v*(1.-.76*h) - vec3(0.,10.*h,0.);
    vec3 side = cross(eye-p,velocity);
    return p + side * (.048*uv.y*(1.-.82*uv.x)/max(length(side),.0001));
  }
`);

const ember = TSL.glslFn(`
  vec4 ember(vec2 uv, float t) {
    float core = exp(-8.*uv.y*uv.y);
    float a = (1.-uv.x*uv.x)*(1.-smoothstep(.36,1.,t));
    return vec4(1., .22+.69*core, .015+.68*core, (.37+.63*core)*a);
  }
`);

export function sparks(field: Vector4) {
  const geometry = new BufferGeometry();
  const velocity = [], uv = [], indices = [];
  for (let i = 0; i < 2048; i++) {
    const angle = i * 2.399963, speed = 5 + 13 * ((i * .754877) % 1);
    const height = 1 + 14 * ((i * .56984) % 1) ** 2;
    for (let j = 0; j < 4; j++) {
      velocity.push(Math.cos(angle) * speed, height, Math.sin(angle) * speed);
      uv.push(j >> 1, j % 2 ? 1 : -1);
    }
    const k = i * 4;
    indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
  }
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(velocity), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2)).setIndex(indices);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  material.forceSinglePass = true;
  const source = TSL.uniform(field);
  material.positionNode = streak({
    v: TSL.positionLocal, uv: TSL.uv(), eye: TSL.cameraPosition, field: source, reach: TSL.float(waveRange),
  }) as Node<"vec3">;
  const color = ember({ uv: TSL.uv(), t: source.w.div(waveRange) }) as Node<"vec4">;
  material.colorNode = color.rgb;
  material.opacityNode = color.a;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
