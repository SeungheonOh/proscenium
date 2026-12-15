import {
  BoxGeometry, Color, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  SphereGeometry, TSL, Vector3, Vector4, type Box3, type Node, type Scene,
} from "three/webgpu";
import { grid, ledge, radius, ramp, room, waveRange } from "./physics.js";
import type { RigidBody } from "@dimforge/rapier3d-compat";
import { sparks, trails } from "./trails.js";

const floorLight = TSL.glslFn(`
  vec3 floorLight(vec3 p, vec3 eye, vec3 sky, vec2 extent, vec4 field, float orbit, float reach, float night) {
    vec2 uv = p.xz;
    float poolLight = 0., glow = 0.;
    if (field.z > 0.) {
      vec2 q = uv - field.xy;
      float r = length(q), age = field.z, front = field.w;
      float hold = smoothstep(0.,.26,age)*(1.-smoothstep(0.,4.,front));
      float spin = hold*exp(-.89*r*r/(orbit*orbit));
      float theta = -spin*(1.2+.16*sin(age*3.-r));
      float c = cos(theta), s = sin(theta);
      uv = field.xy + mat2(c,s,-s,c)*q;
      vec2 axis = vec2(cos(2.*age-.75*r),sin(2.*age-.75*r));
      float arcs = pow(abs(dot(axis,q)/max(r,.01)),4.);
      float ring = abs(r-orbit), width = max(.018,fwidth(r));
      poolLight = spin + hold*.55*exp(-ring*2.);
      glow = hold*((.12+arcs)*(.55*exp(-ring*7.) + 1.-smoothstep(.018,.018+width,ring))
                   + .9*exp(-r*3.) + .65*exp(-abs(r-.63)*24.));
      if (front >= 0.) {
        float delta = r-front;
        float wave = (1.-smoothstep(3.,reach,front))*exp(-delta*delta*3.);
        uv -= q*wave*.23/max(r,.01);
        poolLight += wave;
        glow += wave*(.28+1.2*exp(-abs(delta)*12.));
      }
    }
    vec2 fw = max(fwidth(uv),vec2(.00001));
    vec2 d = abs(fract(uv+.5)-.5);
    vec2 line = 1. - smoothstep(vec2(.001),fw*1.08+.003,d);
    float grid = max(line.x,line.y) + .55*line.x*line.y;
    float distanceToEye = length(p - eye);
    float pool = exp(-.009*dot(p.xz+vec2(4.,2.),p.xz+vec2(4.,2.)));
    vec3 ground = mix(vec3(.52,.61,.7),vec3(.93,.93,.905),pool);
    vec3 slate = mix(vec3(.004,.007,.018),vec3(.046,.076,.13),pool*pool);
    slate += .017*grid*vec3(.47,.71,1.)*(1.-smoothstep(10.,31.,distanceToEye));
    vec2 edge = abs(p.xz)-extent;
    float limit = max(edge.x,edge.y);
    slate += vec3(.014,.13,.24)*exp(-abs(limit)*5.);
    ground = mix(ground,slate,night);
    ground = mix(ground,vec3(.016,.14,.29),min(1.,poolLight));
    ground *= 1. - .11*smoothstep(-.06,.06,limit);
    ground *= 1. - .21*grid*(1.-smoothstep(12.,34.,distanceToEye));
    ground *= 1. - .18*(1.-smoothstep(.009,.027,abs(limit)));
    ground += glow*vec3(.36,.88,1.25);
    return mix(ground,sky,smoothstep(19.,55.,distanceToEye));
  }
`);

const coating = TSL.glslFn(`
  vec3 coating(vec3 n, vec3 p, vec3 eye, vec3 pigment) {
    vec3 key = normalize(vec3(-.62,1.,.42));
    vec3 v = normalize(eye-p);
    float h = max(dot(n,normalize(v+key)),0.);
    vec3 r = reflect(-v,n);
    float strip = smoothstep(.81,.84,r.y)*(1.-smoothstep(.92,.95,r.y));
    float gloss = pow(h,90.)*.87 + pow(h,9.)*.16 + .43*strip;
    float rim = pow(1. - clamp(dot(n,v),0.,1.),3.);
    vec3 c = pigment * (.37+.75*max(dot(n,key),0.));
    if (p.y < 0.) return (c+gloss)*exp(.8*p.y);
    return (c + gloss + .36*rim) * (.5+.5*smoothstep(0.,.25,p.y));
  }
`);

function enamel(color: Color) {
  const material = new MeshBasicNodeMaterial();
  material.colorNode = coating({
    n: TSL.normalWorld, p: TSL.positionWorld, eye: TSL.cameraPosition,
    pigment: TSL.uniform(color),
  }) as Node<"vec3">;
  return material;
}

// Project the three half-axes onto the receiver. Each perpendicular gives
// one pair of silhouette edges. Widen the penumbra as the object lifts.
const shade = TSL.glslFn(`
  float shade(vec3 p, mat4 box, float ball) {
    vec3 a = box[0].xyz, b = box[1].xyz, c = box[2].xyz;
    vec3 center = box[3].xyz - p;
    float gap = max(0.,center.y - (abs(a.y)+abs(b.y)+abs(c.y)));
    float shadow = 0.;
    for (int i = 0; i < 2; ++i) {
      vec2 slope = i == 0 ? vec2(0.) : vec2(.62,-.42);
      vec2 u = a.xz + slope*a.y, v = b.xz + slope*b.y, w = c.xz + slope*c.y;
      vec2 q = center.xz + slope*center.y;
      float d = -100.;
      for (int j=0; j<3; j++) {
        vec2 e = j==0 ? u : (j==1 ? v : w);
        if (dot(e,e)<.00001) continue;
        vec2 n = normalize(vec2(-e.y,e.x));
        d = max(d,abs(dot(q,n))-abs(dot(u,n))-abs(dot(v,n))-abs(dot(w,n)));
      }
      d = mix(d+.055, length(q)-length(a), ball);
      float blur = i == 0 ? .26 + .47*gap : .22+.21*gap;
      float strength = i == 0 ? .6*exp(-gap*1.84) : .28/(1.+.14*gap);
      shadow += strength * (1.-smoothstep(-blur,blur*1.35,d));
    }
    return shadow * smoothstep(-.15,.15,center.y);
  }
`);

export function shadow(ball = false, shelf = false) {
  const frame = new Matrix4();
  const material = new MeshBasicNodeMaterial({ color: 0x182439, transparent: true, depthWrite: false });
  material.opacityNode = shade({
    p: TSL.positionWorld, box: TSL.uniform(frame), ball: TSL.float(ball ? 1 : 0),
  }) as Node<"float">;
  const floor = new Mesh(new PlaneGeometry(1, 1), material);
  floor.rotation.x = -Math.PI / 2;
  const slope = new Mesh(shelf ? new PlaneGeometry(ledge.width, ledge.depth)
    : new PlaneGeometry(ramp.width, Math.hypot(ramp.run, ramp.rise)), material);
  slope.rotation.x = -Math.PI / 2 + (shelf ? 0 : Math.atan2(ramp.rise, ramp.run));
  if (shelf) slope.position.set(ledge.x, ledge.y + .005, ledge.z);
  else slope.position.set(ramp.x, ramp.rise / 2 + .005, ramp.z);
  function place() {
    const [x, y, z] = frame.elements.slice(12);
    if (shelf) {
      slope.visible = y > ledge.y && z < 3 && x > -9;
      floor.visible = !ball || y < 5;
      floor.position.set(x + .31*y, .004, z - .21*y);
      floor.scale.setScalar(8.4 + 1.7*y);
      return;
    }
    if (ball && y > 4) {
      floor.visible = slope.visible = false;
      return;
    }
    floor.visible = true;
    floor.position.set(x + .31*y, .004, z - .21*y);
    floor.scale.setScalar((ball ? 2.7 : 8.4) + 1.7*y);
    slope.visible = ball ? z < 0 && Math.abs(x) < 4 : z < 3 && Math.abs(x) < 7;
  }
  const mid = (grid.x * grid.y * grid.z - 1) / 2;
  const halfAxis = (p: Float32Array, stride: number) => new Vector3().fromArray(p, (mid + stride) * 3)
    .sub(new Vector3().fromArray(p, (mid - stride) * 3)).multiplyScalar(.5);
  return {
    floor, slope,
    update(p: Float32Array) {
      frame.makeBasis(halfAxis(p, 2 * grid.y * grid.z), halfAxis(p, grid.z), halfAxis(p, 1));
      frame.setPosition(p[mid * 3], p[mid * 3 + 1], p[mid * 3 + 2]);
      place();
    },
    ballAt(p: Vector3, r = radius) {
      frame.makeScale(r, r, r).setPosition(p);
      place();
    },
    bounds(box: Box3) {
      const {min, max} = box;
      frame.makeScale((max.x-min.x)/2, (max.y-min.y)/2, (max.z-min.z)/2);
      frame.setPosition((max.x+min.x)/2, (max.y+min.y)/2, (max.z+min.z)/2);
      place();
    },
    ramp() {
      frame.makeScale(ramp.width / 2, ramp.rise / 2, ramp.run / 2);
      frame.setPosition(ramp.x, ramp.rise / 2, ramp.z);
      place();
      slope.visible = false;
    },
    dispose() {
      floor.geometry.dispose();
      slope.geometry.dispose();
      material.dispose();
    },
  };
}

export function studio(scene: Scene) {
  const day = new Color(0xc7d9ed), dusk = new Color(0x0b1121);
  const horizon = new Color(0xc2e6f7), midnight = new Color(0x133052);
  const sky = day.clone(), night = TSL.uniform(0);
  scene.background = sky;
  // Render mirrored geometry below the floor, then the floor, then shadows.
  const ground = new MeshBasicNodeMaterial({ transparent: true });
  const field = new Vector4(0, 0, 0, 0);
  const orbit = TSL.uniform(3.4);
  ground.colorNode = floorLight({
    p: TSL.positionWorld, eye: TSL.cameraPosition, sky: TSL.uniform(sky),
    extent: TSL.vec2(room.x, room.z), field: TSL.uniform(field), orbit, reach: TSL.float(waveRange), night,
  }) as Node<"vec3">;
  const floor = new Mesh(new PlaneGeometry(220, 220), ground);
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI / 2;
  const grooves = TSL.glslFn(`
    vec3 grooves(vec2 uv, vec3 n, vec3 p) {
      float strip = abs(fract(uv.y*36.)-.5);
      float edge = min(uv.x,1.-uv.x);
      float inset = smoothstep(.033,.037,edge) * smoothstep(.012,.02,min(uv.y,1.-uv.y));
      float ridges = (.55 - smoothstep(.19,.4,strip)) * (1.-smoothstep(.1,.47,fwidth(uv.y)*36.));
      vec3 steel = mix(vec3(.068,.105,.155),vec3(.145,.218,.29),uv.y);
      steel *= 1. + (.15*ridges - .23)*inset + .55*exp(-edge*250.);
      return mix(vec3(.042,.06,.09),steel,smoothstep(.6,.9,n.y)) * (.63+.37*smoothstep(0.,.78,p.y));
    }
  `);
  const graphite = new MeshBasicNodeMaterial({ transparent: true });
  graphite.colorNode = grooves({ uv: TSL.uv(), n: TSL.normalWorld, p: TSL.positionWorld }) as Node<"vec3">;
  const wedge = new BoxGeometry(ramp.width, 1, ramp.run);
  const points = wedge.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    const top = ramp.rise * (.5 - points.getZ(i) / ramp.run);
    points.setY(i, points.getY(i) > 0 ? top : -.1);
  }
  wedge.computeVertexNormals();
  const incline = new Mesh(wedge, graphite);
  incline.position.set(ramp.x, 0, ramp.z);
  floor.userData.pickId = incline.userData.pickId = 1;
  const cast = shadow();
  cast.ramp();
  scene.add(floor, incline, cast.floor);
  const sphere = new SphereGeometry(radius, 16, 9);
  const colors = [0xff4d1b, 0x46d5ff, 0xffb025, 0x4e7aff, 0xffebe3].map(c => new Color(c));
  const coatings = colors.map(enamel);
  const streaks = trails(colors), flash = sparks(field);
  scene.add(streaks.mesh, flash);
  let level = 0;
  const balls: { mesh: Mesh; reflection: Mesh; cast: ReturnType<typeof shadow> }[] = [];
  function trim(count: number) {
    while (balls.length > count) {
      const b = balls.pop()!;
      scene.remove(b.mesh, b.reflection, b.cast.floor, b.cast.slope);
      b.cast.dispose();
    }
  }
  return {
    field, orbit, flash, sample: streaks.sample,
    light(value: number, water: number) {
      level = water;
      night.value = value;
      sky.lerpColors(day, dusk, value);
      const wet = Math.min(1, level * 1.8);
      sky.lerp(horizon.clone().lerp(midnight, value), wet);
      ground.opacity = 1 - .35 * value * (1 - wet);
      for (const b of balls) b.reflection.visible = level > 0 || value > 0;
    },
    moveBalls(bodies: RigidBody[]) {
      trim(bodies.length);
      streaks.update(bodies);
      for (const [i, body] of bodies.entries()) {
        if (!balls[i]) {
          const mesh = new Mesh(sphere, coatings[i % coatings.length]), cast = shadow(true);
          const reflection = new Mesh(sphere, mesh.material);
          reflection.layers.set(1);
          reflection.visible = level > 0 || night.value > 0;
          mesh.userData.pickId = 1;
          scene.add(mesh, reflection, cast.floor, cast.slope);
          balls.push({ mesh, reflection, cast });
        }
        const b = balls[i];
        b.mesh.position.copy(body.translation());
        b.reflection.position.copy(b.mesh.position);
        b.reflection.position.y = 2 * level - b.mesh.position.y;
        b.cast.ballAt(b.mesh.position);
      }
    },
    dispose() {
      trim(0);
      for (const mesh of [floor, incline, flash]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      cast.dispose();
      sphere.dispose();
      streaks.dispose();
      for (const material of coatings) material.dispose();
    },
  };
}
