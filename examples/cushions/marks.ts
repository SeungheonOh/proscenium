import {
  BufferAttribute, BufferGeometry, ExtrudeGeometry, Matrix4, Path, Quaternion, type Ray, Shape, Vector2, Vector3,
} from "three/webgpu";
import type { SoftBody } from "@dimforge/rapier3d-compat";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// A closed extrusion is the collision surface. Only its rounded lip needs
// extra vertices. Keep the solver off the tiny triangles along that lip.
export type Relief = { cage: BufferGeometry; skin: BufferGeometry; frame?: boolean };
type Point = [number, number];

function solid(outline: Point[], holes: Point[][], scale: number, depth: number, radius: number): Relief {
  const loop = (points: Point[]) => points.map(([x,y]) => new Vector2(x*scale,y*scale));
  const shape = new Shape(loop(outline));
  shape.holes = holes.map(ring => new Path(loop(ring)));
  const cage = new ExtrudeGeometry(shape, { depth, bevelEnabled:false }).translate(0,0,-depth/2);
  const skin = new ExtrudeGeometry(shape, {
    depth:depth-2*radius, bevelSegments:3, bevelSize:radius, bevelThickness:radius,
  }).translate(0,0,radius-depth/2);
  return { cage, skin };
}

export function weld(template: BufferGeometry) {
  template.deleteAttribute("normal").deleteAttribute("uv");
  const mesh = mergeVertices(template);
  template.dispose();
  return mesh;
}

export function bindLip(template: BufferGeometry, vertices: Float32Array, body: SoftBody) {
  const geometry = weld(template);
  const attr = geometry.getAttribute("position");
  const rest = new Float32Array(attr.array);
  geometry.setAttribute("rest", new BufferAttribute(rest,3));
  const offsets = rest.slice(), owners = new Uint16Array(attr.count);
  for (let i=0; i<rest.length; i+=3) {
    let nearest = Infinity, owner = 0;
    for (let j=0; j<vertices.length; j+=3) {
      const d = (rest[i]-vertices[j])**2 + (rest[i+1]-vertices[j+1])**2 + (rest[i+2]-vertices[j+2])**2;
      if (d<nearest) { nearest=d; owner=j; }
    }
    owners[i/3] = owner;
    for (let k=0;k<3;++k) offsets[i+k] -= vertices[owner+k];
  }
  const q = new Quaternion(), matrix = new Matrix4();
  return {
    geometry,
    update(p: Float32Array) {
      const r = body.rootBody().rotation();
      const m = matrix.makeRotationFromQuaternion(q.set(r.x,r.y,r.z,r.w)).elements;
      const out = attr.array;
      for (let i=0;i<owners.length;++i) {
        const j=i*3, a=owners[i], x=offsets[j], y=offsets[j+1], z=offsets[j+2];
        for (let k=0;k<3;++k) out[j+k] = p[a+k] + m[k]*x + m[k+4]*y + m[k+8]*z;
      }
    },
  };
}

// Span the open frame with its actual moving corners. This is only a
// fallback hit target, leaving the holes open for contacts and clients.
export function frameGrip(geometry: BufferGeometry) {
  const rest = geometry.getAttribute("rest"), p = geometry.getAttribute("position");
  function corner(x: number, y: number) {
    let best = -Infinity, index = 0;
    for (let i=0; i<rest.count; ++i) {
      const score = x*rest.getX(i) + y*rest.getY(i) + rest.getZ(i);
      if (score > best) { best = score; index = i; }
    }
    return () => new Vector3().fromBufferAttribute(p, index);
  }
  const a = corner(-1,-1), b = corner(1,-1), c = corner(1,1), d = corner(-1,1);
  return (ray: Ray) => ray.intersectTriangle(a(),b(),c(),false,new Vector3())
    ?? ray.intersectTriangle(a(),c(),d(),false,new Vector3());
}

// The two interrupted square rings share a spine on the 15-unit grid.
export function omarchy() {
  const grid = (points: Point[]): Point[] => points.map(([x,y]) => [x-7.5,7.5-y]);
  const mark = solid(grid([[15,15],[9,15],[9,14],[14,14],[14,1],[8,1],[8,3],[3,3],[3,12],[12,12],
    [12,3],[11,3],[11,2],[13,2],[13,13],[8,13],[8,15],[0,15],[0,0],[15,0]]), [
    grid([[1,14],[7,14],[7,13],[2,13],[2,8],[1,8]]),
    grid([[1,7],[2,7],[2,2],[7,2],[7,1],[1,1]]),
  ],.196,.82,.034);
  return { ...mark, frame:true };
}

export function clawd() {
  return solid([[-5,5],[5,5],[5,1],[7,1],[7,-1],[5,-1],[5,-3],[4,-3],[4,-5],[3,-5],[3,-3],
    [2,-3],[2,-5],[1,-5],[1,-3],[-1,-3],[-1,-5],[-2,-5],[-2,-3],[-3,-3],[-3,-5],[-4,-5],
    [-4,-3],[-5,-3],[-5,-1],[-7,-1],[-7,1],[-5,1]], [],.245,1.38,.058);
}

// Six identical circular lobes around a hexagonal opening.
export function blossom() {
  const outer: Point[] = [], holes: Point[][] = [], hex: Point[] = [];
  for (let i=0;i<6;++i) {
    const a = i*Math.PI/3, c = Math.cos(a), s = Math.sin(a);
    const turn = (x: number, y: number): Point => [c*x-s*y, s*x+c*y];
    const arc = (radius: number, angle: number) => turn(-1.8+radius*Math.cos(angle),5.95+radius*Math.sin(angle));
    for (let j=0;j<7;++j) outer.push(arc(5.95,.80+2.14*j/7));
    const opening = [turn(-4.2,-.8),turn(-6.34,.44)];
    for (let j=0;j<=7;++j) opening.push(arc(4.54,Math.PI-2.21*j/7));
    opening.push(turn(-4.2,6.6));
    holes.push(opening);
    hex.push(turn(0,3.22));
  }
  return solid(outer,[...holes,hex],.123,1.04,.032);
}

// A concave square seen along its diagonal is the Gemini sparkle. Its
// four corners taper down to separate feet. The two shells share their
// boundary so the volume is closed and the space under the arch is open.
export function gemini() {
  const points: number[] = [], faces: number[] = [];
  const n = 10, span = 2.30;
  const grid = (i: number) => Math.sin(Math.PI*(i/n-.5));
  // At each toe profile'(1) = -profile(1). The two edges meet tangentially.
  const profile = (t: number) => .65+.35*t*t-(1.7/9)*t**8;
  for (const side of [1,-1]) {
    const first = points.length/3;
    for (let j=0;j<=n;++j) for (let i=0;i<=n;++i) {
      const u = grid(i), v = grid(j);
      const x = u*profile(v), z = v*profile(u);
      const crown = (1-u*u)*(1-v*v);
      const r = u*v, curve = .48*(1-r*r)**2*(1-.76*r**4);
      const h = curve + (side>0 ? .52*Math.sqrt(crown) : -.045*crown);
      points.push(span*x, 3.70*(h-.5), span*z);
    }
    for (let j=0;j<n;++j) for (let i=0;i<n;++i) {
      const a = first+j*(n+1)+i, b = a+1, c = a+n+1, d = c+1;
      // Split toward each foot so no triangle is shared by both skins.
      const cell = (i<n/2)===(j<n/2) ? [a,c,d, a,d,b] : [a,c,b, b,c,d];
      faces.push(...(side>0 ? cell : cell.reverse()));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points),3));
  geometry.setIndex(faces);
  return geometry;
}
