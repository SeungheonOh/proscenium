import { Matrix4, Plane, Vector4, type PerspectiveCamera } from "three/webgpu";
import type { Draw } from "proscenium/gpu";
import { room } from "./physics.js";
import type { Water } from "./water.js";

// Make the mean surface the reflected camera's near plane. Mirrored
// portions of a submerged window would otherwise stick up through it.
export function clipReflection(camera: PerspectiveCamera, level: number) {
  camera.updateMatrixWorld();
  const plane = new Plane().setComponents(0, -1, 0, level).applyMatrix4(camera.matrixWorldInverse);
  const { x, y, z } = plane.normal;
  const cut = new Vector4(x, y, z, plane.constant);
  const far = new Vector4(Math.sign(x), Math.sign(y), 1, 1).applyMatrix4(camera.projectionMatrixInverse);
  cut.multiplyScalar(2 / cut.dot(far));
  const p = camera.projectionMatrix.elements;
  // In OpenGL clip coordinates the near plane is row 3 + row 4.
  p[2] = cut.x;
  p[6] = cut.y;
  p[10] = cut.z + 1;
  p[14] = cut.w;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

const vertex = `#version 300 es
layout(location=0) in vec2 xz;
layout(location=1) in vec4 wave;
uniform mat4 clip;
uniform float level;
out vec3 p;
out vec3 slope;
void main() {
  p = vec3(xz.x, level + wave.x, xz.y);
  slope = wave.yzw;
  gl_Position = clip * vec4(p,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 p;
in vec3 slope;
uniform vec3 eye;
uniform vec2 pixels;
uniform float level, night, time;
uniform sampler2D mirror;
out vec4 color;

// Small intersecting capillary waves supply detail below the solver grid.
vec2 ripples(vec2 q, float t) {
  vec2 u = q + .14 * sin(q.yx * 2.7 + vec2(t, -t*.63));
  vec4 a = vec4(dot(u,vec2(2.3,4.7)), dot(u,vec2(6.,-3.3)),
                dot(u,vec2(-8.3,11.)), dot(u,vec2(14.8,7.2)));
  vec4 b = cos(a + t * vec4(1.8,-2.3,3.6,-4.1) + .7 * sin(a.yzwx * .46 - t));
  return vec2(dot(b,vec4(.016,.016,-.008,.009)), dot(b,vec4(.029,-.008,.013,.006)));
}

float focus(vec2 q, float t) {
  vec2 a = q + .55*sin(q.yx * 1.4 + vec2(.42,-.73)*t);
  vec2 b = a + .76*cos(a.yx * 1.7 + vec2(.82,-.44)*t);
  float line = sin(b.x*2.5+t*.65)+cos(b.y*2.2-t*.52)+.6*sin(dot(a,vec2(2.4,-1.7))+t*.36);
  return 1. / (1. + 65.*line*line);
}

void main() {
  vec3 v = normalize(eye-p);
  float dist = length(eye-p);
  float fade = 1. - smoothstep(15.,43.,dist);
  vec2 q = p.xz, wave = slope.xy;
  vec2 small = ripples(q,time) * fade;
  vec3 n = normalize(vec3(-wave.x-small.x,1.,-wave.y-small.y));
  vec3 r = reflect(-v,n);
  float fresnel = .022+.978*pow(1.-clamp(dot(v,n),0.,1.),5.);
  // Project the scene mirrored through the mean water plane. The wave
  // normal displaces the reflection, while submerged pixels stay pickable.
  vec2 screen = gl_FragCoord.xy / pixels;
  vec2 perturb = vec2(dot(n.xz,vec2(v.z,-v.x)),dot(n.xz,v.xz));
  vec2 uv = screen + perturb * vec2(.133,.266);
  vec4 image = texture(mirror,clamp(uv,0.,1.));
  float edge = min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
  image *= smoothstep(.0,.027,edge);
  vec3 horizon = mix(vec3(.76,.9,.97),vec3(.074,.19,.32),night);
  vec3 sky = mix(horizon, mix(vec3(.32,.61,.8),vec3(.028,.051,.12),night),
                 smoothstep(.04,.68,r.y));
  vec3 sun = normalize(vec3(-.39,.43,-.85));
  float glint = max(0.,dot(r,sun));
  float lamp = exp(-55.*abs(r.y-.59-.12*r.x)) * smoothstep(-.04,.5,r.x);
  sky += (vec3(1.,.84,.65)*(.9*pow(glint,18.)+3.*pow(glint,190.))+
          vec3(.51,.82,1.)*.88*lamp) * (1.-night*.37);
  vec3 reflection = sky*(1.-image.a) + image.rgb;
  vec2 bed = q - v.xz * level * .51 + wave*.35;
  float caustic = focus(bed + small * 3.,time) * (.38+.62*focus(bed*1.27,time+.35));
  float light = .34 + .66*exp(-.023*dot(q+vec2(3.,.8),q+vec2(3.,.8)));
  vec3 deep = mix(vec3(.008,.215,.37),vec3(.004,.036,.11),night);
  vec3 pool = mix(vec3(.10,.78,.765),vec3(.006,.33,.44),night);
  vec3 water = mix(deep,pool,light*max(0.,n.y*.73-.34*n.x+.26*n.z));
  water += vec3(.34,.76,.68)*caustic*fade*(1.-night*.6)*.42;
  water *= 1.+.33*clamp(p.y-level,-.6,.7);
  float reflectionAmount = mix(.24,.61,image.a) + fresnel*.72;
  vec3 c = mix(water,reflection,clamp(reflectionAmount,.0,1.));
  c += vec3(1.,.92,.8)*pow(glint,760.)*2.;
  float foam = smoothstep(.12,.78,slope.z + .23*length(wave) + small.y*1.23);
  c = mix(c,vec3(.88,.99,1.),foam);
  c = mix(c,horizon,smoothstep(27.,74.,dist));
  color = vec4(c,smoothstep(0.,.86,level)*min(1.,.9+.07*image.a+.09*fresnel+.24*foam));
}`;

const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);
const dropVertex = `#version 300 es
layout(location=0) in vec2 uv;
layout(location=1) in vec4 drop;
uniform mat4 clip;
uniform vec2 projection;
out vec2 local;
void main() {
  local = uv;
  gl_Position = clip * vec4(drop.xyz,1.);
  gl_Position.xy += projection * uv * drop.w * vec2(1.,1.37);
}`;
const dropFragment = `#version 300 es
precision highp float;
in vec2 local;
out vec4 color;
void main() {
  float r2 = dot(local,local);
  float light = max(0.,1.-length(local-vec2(-.26,.44))*1.32);
  color = vec4(mix(vec3(.3,.78,.92),vec3(1.),light*light+.4*r2),
               (.5+.5*light)*(1.-smoothstep(.49,1.,r2)));
}`;

// Extend the outer grid ring to the horizon, leaving the simulation's
// reflecting boundary at the same walls that contain the clients.
export function waterSurface(water: Water) {
  const { width, height, wave, foam } = water;
  const cols = width + 2, rows = height + 2;
  const xz = new Float32Array(cols * rows * 2);
  const indices = new Uint16Array((cols - 1) * (rows - 1) * 6);
  const dx = 2 * room.x / (width - 1);
  let offset = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    xz[2 * k] = i === 0 ? -100 : i === cols - 1 ? 100 : (i - 1) * dx - room.x;
    xz[2 * k + 1] = j === 0 ? -100 : j === rows - 1 ? 100 : (j - 1) * dx - room.z;
    if (i && j) {
      indices.set([k - cols - 1, k - 1, k, k - cols - 1, k, k - cols], offset);
      offset += 6;
    }
  }
  return (camera: PerspectiveCamera, night: number, w: number, h: number): Draw[] => {
    const samples = new Float32Array(cols * rows * 4);
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const k = j * width + i, a = 4 * ((j + 1) * cols + i + 1);
      samples[a] = wave[k];
      samples[a + 1] = (i && i < width - 1) ? (wave[k + 1] - wave[k - 1]) / (2 * dx) : 0;
      samples[a + 2] = (j && j < height - 1) ? (wave[k + width] - wave[k - width]) / (2 * dx) : 0;
      samples[a + 3] = foam[k];
    }
    const clip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    const draws: Draw[] = [{
      vertex, fragment, indices, blend: "alpha", depthTest: true, depthWrite: true,
      attributes: [{ data: xz, size: 2 }, { data: samples, size: 4 }],
      uniforms: {
        clip,
        eye: camera.position.toArray(), pixels: [w, h], night, time: water.time, level: water.level,
      },
      textures: { mirror: { pass: 0 } },
    }];
    if (water.drops.length) {
      const positions = new Float32Array(water.drops.length * 4);
      let k = 0;
      for (const d of water.drops) {
        positions[k++] = d.x;
        positions[k++] = d.y;
        positions[k++] = d.z;
        positions[k++] = d.radius;
      }
      const p = camera.projectionMatrix.elements;
      draws.push({
        vertex: dropVertex, fragment: dropFragment, instances: water.drops.length,
        blend: "alpha", depthTest: true, depthWrite: false, uniforms: { clip, projection: [p[0], p[5]] },
        attributes: [{ data: quad, size: 2 }, { data: positions, size: 4, divisor: 1 }],
      });
    }
    return draws;
  };
}
