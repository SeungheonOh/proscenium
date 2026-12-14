import {
  BoxGeometry, Color, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  SphereGeometry, TSL, Vector3, Vector4, type Node, type Scene,
} from "three/webgpu";
import { grid, radius, ramp, room, waveRange } from "./physics.js";

const floorLight = TSL.glslFn(`
  vec3 floorLight(vec3 p, vec3 eye, vec3 sky, vec2 extent, vec4 field, float reach) {
    vec2 uv = p.xz;
    float poolLight = 0., glow = 0.;
    if (field.z > 0.) {
      vec2 q = uv - field.xy;
      float r = length(q), age = field.z, front = field.w;
      float hold = smoothstep(0.,.26,age)*(1.-smoothstep(0.,4.,front));
      float spin = hold*exp(-.077*r*r);
      float theta = -spin*(1.2+.16*sin(age*3.-r));
      float c = cos(theta), s = sin(theta);
      uv = field.xy + mat2(c,s,-s,c)*q;
      vec2 axis = vec2(cos(2.*age-.75*r),sin(2.*age-.75*r));
      float arcs = pow(abs(dot(axis,q)/max(r,.01)),4.);
      float ring = abs(r-3.4), width = max(.018,fwidth(r));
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
    ground = mix(ground,vec3(.016,.14,.29),min(1.,poolLight));
    vec2 edge = abs(p.xz)-extent;
    float limit = max(edge.x,edge.y);
    ground *= 1. - .11*smoothstep(-.06,.06,limit);
    ground *= 1. - .21*grid*(1.-smoothstep(12.,34.,distanceToEye));
    ground *= 1. - .18*(1.-smoothstep(.009,.027,abs(limit)));
    ground += glow*vec3(.36,.88,1.25);
    return mix(ground,sky,smoothstep(17.,55.,distanceToEye));
  }
`);

const coating = TSL.glslFn(`
  vec3 coating(vec3 n, vec3 p, vec3 eye, vec3 pigment) {
    vec3 key = normalize(vec3(-.62,1.,.42));
    vec3 v = normalize(eye-p);
    float h = max(dot(n,normalize(v+key)),0.);
    float gloss = pow(h,85.)*.75 + pow(h,9.)*.1;
    float rim = pow(1. - max(0.,dot(n,v)),4.);
    vec3 c = pigment * (.37+.75*max(dot(n,key),0.));
    return (c + gloss + .15*rim) * (.5+.5*smoothstep(0.,.25,p.y));
  }
`);

function enamel(color: number) {
  const material = new MeshBasicNodeMaterial();
  material.colorNode = coating({
    n: TSL.normalWorld, p: TSL.positionWorld, eye: TSL.cameraPosition,
    pigment: TSL.uniform(new Color(color)),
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

export function shadow(ball = false) {
  const frame = new Matrix4();
  const material = new MeshBasicNodeMaterial({ color: 0x182439, transparent: true, depthWrite: false });
  material.opacityNode = shade({
    p: TSL.positionWorld, box: TSL.uniform(frame), ball: TSL.float(ball ? 1 : 0),
  }) as Node<"float">;
  const floor = new Mesh(new PlaneGeometry(1, 1), material);
  floor.rotation.x = -Math.PI / 2;
  const slope = new Mesh(new PlaneGeometry(ramp.width, ramp.length), material);
  slope.rotation.x = ramp.angle - Math.PI / 2;
  slope.position.set(ramp.x, ramp.y, ramp.z).addScaledVector(
    new Vector3(0, Math.cos(ramp.angle), Math.sin(ramp.angle)), ramp.thickness / 2 + .005,
  );
  function place() {
    const [x, y, z] = frame.elements.slice(12);
    floor.position.set(x + .31*y, .004, z - .21*y);
    floor.scale.setScalar((ball ? 2.7 : 8.4) + 1.7*y);
    slope.visible = z < 3 && Math.abs(x) < 7;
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
    ballAt(p: Vector3) {
      frame.makeScale(radius, radius, radius).setPosition(p);
      place();
    },
    ramp() {
      frame.makeRotationX(ramp.angle).scale(new Vector3(ramp.width, ramp.thickness, ramp.length).multiplyScalar(.5));
      frame.setPosition(ramp.x, ramp.y, ramp.z);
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
  const sky = new Color(0xc7d9ed);
  scene.background = sky;
  const ground = new MeshBasicNodeMaterial();
  const field = new Vector4(0, 0, 0, 0);
  ground.colorNode = floorLight({
    p: TSL.positionWorld, eye: TSL.cameraPosition, sky: TSL.uniform(sky),
    extent: TSL.vec2(room.x, room.z), field: TSL.uniform(field), reach: TSL.float(waveRange),
  }) as Node<"vec3">;
  const floor = new Mesh(new PlaneGeometry(220, 220), ground);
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
  const graphite = new MeshBasicNodeMaterial();
  graphite.colorNode = grooves({ uv: TSL.uv(), n: TSL.normalWorld, p: TSL.positionWorld }) as Node<"vec3">;
  const incline = new Mesh(new BoxGeometry(ramp.width, ramp.thickness, ramp.length), graphite);
  incline.position.set(ramp.x, ramp.y, ramp.z);
  incline.rotation.x = ramp.angle;
  floor.userData.pickId = incline.userData.pickId = 1;
  const cast = shadow();
  cast.ramp();
  scene.add(floor, incline, cast.floor);
  const sphere = new SphereGeometry(radius, 32, 20), orange = enamel(0xff571a);
  const balls: { mesh: Mesh; cast: ReturnType<typeof shadow> }[] = [];
  function trim(count: number) {
    while (balls.length > count) {
      const b = balls.pop()!;
      scene.remove(b.mesh, b.cast.floor, b.cast.slope);
      b.cast.dispose();
    }
  }
  return {
    field,
    moveBalls(points: { x: number; y: number; z: number }[]) {
      trim(points.length);
      for (const [i, p] of points.entries()) {
        if (!balls[i]) {
          const mesh = new Mesh(sphere, orange), cast = shadow(true);
          mesh.userData.pickId = 1;
          scene.add(mesh, cast.floor, cast.slope);
          balls.push({ mesh, cast });
        }
        const b = balls[i];
        b.mesh.position.copy(p);
        b.cast.ballAt(b.mesh.position);
      }
    },
    dispose() {
      trim(0);
      for (const mesh of [floor, incline]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      cast.dispose();
      sphere.dispose();
      orange.dispose();
    },
  };
}
