import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicNodeMaterial,
  IcosahedronGeometry, SphereGeometry, TorusGeometry, TSL, type Node,
} from "three/webgpu";
import { smoothNormals } from "./normals.js";
import { figure } from "./figure.js";
import { bindLip, blossom, clawd, frameGrip, gemini, omarchy, weld, type Relief } from "./marks.js";
import { size, type Room } from "./physics.js";

const vinyl = TSL.glslFn(`
  vec3 vinyl(vec3 n, vec3 p, vec3 rest, vec3 eye, vec3 pigment, float style) {
    vec3 v = normalize(eye-p), r = reflect(-v,n);
    vec3 light = normalize(vec3(-.68,.94,.56));
    vec3 base = pigment;
    vec3 q = normalize(rest);
    if (style == 1.) {
      float band = sin(13.*dot(q,normalize(vec3(-.45,1.,.3))));
      base = mix(pigment,vec3(.99,.96,.84),smoothstep(-.08,.08,band));
    }
    if (style == 2.) {
      float center = smoothstep(.876,.882,abs(q.z));
      base = mix(pigment,vec3(1.,.31,.03),center);
    }
    if (style == 3.) {
      float angle = atan(q.y,q.x);
      float band = abs(sin(3.*angle));
      base = mix(pigment,vec3(1.,.84,.68),1.-smoothstep(.19,.25,band));
    }
    if (style == 4.) {
      vec2 cell = abs(vec2(abs(rest.x),rest.y)/.245-vec2(3.5,2.));
      float edge = max(cell.x-.50,cell.y-1.);
      float aa = max(.01,fwidth(edge)*.6);
      base = mix(vec3(.005,.006,.009),base,smoothstep(-aa,aa,edge));
    }
    if (style == 5.) {
      vec3 u = rest/2.02;
      vec3 green = vec3(.004,.49,.11), gold = vec3(1.,.61,.012), red = vec3(.96,.048,.033);
      vec3 warm = mix(gold,red,smoothstep(-.42,.42,u.x));
      vec3 cool = mix(green,base,smoothstep(-.68,.02,u.x));
      base = mix(cool,warm,1.-smoothstep(-.49,.06,u.z+.13));
    }
    float direct = .5+.5*dot(n,light);
    float rim = pow(1.-clamp(dot(n,v),0.,1.),3.);
    float gloss = pow(max(dot(r,light),0.),30.);
    vec2 box = abs(r.xy - vec2(-.52,.54));
    float strip = (1.-smoothstep(.09,.14,box.x))*(1.-smoothstep(.28,.38,box.y))*smoothstep(.1,.5,r.z);
    float ceiling = smoothstep(.72,.77,r.y) * (1.-smoothstep(.85,.9,r.y));
    float seam = style<4. ? 1.-smoothstep(.003,.017,abs(q.z)) : 0.;
    vec3 c = base*(.19+.96*direct*direct + .16*max(-n.y,0.));
    c += vec3(.90,.91,1.)*(.19*gloss+.37*strip+.19*ceiling+.25*rim);
    c += vec3(.12,.062,.026)*max(-n.y,0.) + vec3(.045)*pow(direct,5.);
    if (style >= 4.) {
      float pane = smoothstep(.42,.47,-r.x) * (1.-smoothstep(.44,.54,abs(r.y-.24)));
      c += vec3(.8,.93,1.)*pane*(.105+.089*smoothstep(.25,.58,-r.x));
      c *= .84+.16*smoothstep(-.4,.35,rest.z);
    }
    c *= 1.-seam*.16;
    return c*(.56+.44*smoothstep(0.,.54,p.y));
  }
`);

// Loop subdivision on a closed triangle mesh. Cache adjacency once. At
// runtime only the vertex positions change, including on the picking mesh.
function refine(faces: Uint32Array, count: number) {
  const edges = new Map<number, number>();
  const adjacent = Array.from({ length: count }, () => new Set<number>());
  const edgeVerts: number[] = [], triangles: number[] = [];
  function split(a: number, b: number, opposite: number) {
    const key = Math.min(a,b)*count + Math.max(a,b);
    const index = edges.get(key);
    if (index !== undefined) {
      edgeVerts[4*index+3] = opposite;
      return count + index;
    }
    adjacent[a].add(b);
    adjacent[b].add(a);
    const i = edges.size;
    edges.set(key, i);
    edgeVerts.push(a,b,opposite,opposite);
    return count + i;
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i], b = faces[i+1], c = faces[i+2];
    const u = split(a,b,c), v = split(b,c,a), w = split(c,a,b);
    triangles.push(a,u,w, u,b,v, w,v,c, u,v,w);
  }
  const neighbors = adjacent.map(set => [...set]);
  const out = new Float32Array(3*(count + edges.size));
  return {
    faces: new Uint32Array(triangles), count: out.length/3,
    update(p: Float32Array) {
      for (let i = 0; i < count; i++) {
        const ring = neighbors[i], beta = ring.length === 3 ? 3/16 : 3/(8*ring.length);
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (const j of ring) sum += p[j*3+k];
          out[i*3+k] = p[i*3+k]*(1-beta*ring.length) + beta*sum;
        }
      }
      for (let i = 0, j = count*3; i < edgeVerts.length; i += 4) {
        const a = edgeVerts[i]*3, b = edgeVerts[i+1]*3, c = edgeVerts[i+2]*3, d = edgeVerts[i+3]*3;
        for (let k = 0; k < 3; k++) out[j++] = .375*(p[a+k]+p[b+k]) + .125*(p[c+k]+p[d+k]);
      }
      return out;
    },
  };
}

function flower() {
  const mesh = new SphereGeometry(1, 20, 6);
  const p = mesh.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const s = 1.62 + .47 * Math.cos(5*Math.atan2(z,x))*(1-y*y);
    p.setXYZ(i, x*s, -z*s, y*.92);
  }
  return mesh.rotateZ(.28);
}

function subdivide(faces: Uint32Array, vertices: Float32Array) {
  const first = refine(faces, vertices.length / 3), second = refine(first.faces, first.count);
  const update = (positions: Float32Array) => second.update(first.update(positions));
  const geometry = new BufferGeometry();
  geometry.setIndex(new BufferAttribute(second.faces, 1));
  const positions = update(vertices);
  geometry.setAttribute("rest", new BufferAttribute(positions.slice(), 3));
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  return { geometry, update };
}

export function toys(room: Room) {
  function make(template: BufferGeometry | Relief, x: number, y: number, z: number, color: number, style: number) {
    // A seam in the UVs would split the pressure vessel. Weld first and
    // shade using the rest position so stripes follow the material.
    const shape = weld("cage" in template ? template.cage : template);
    const vertices = new Float32Array(shape.getAttribute("position").array);
    const faces = new Uint32Array(shape.index!.array);
    shape.dispose();
    const desc = RAPIER.SoftBodyDesc.trimesh(vertices, faces)!;
    const material = RAPIER.SoftBodyMaterial.uniform(3.6, .27);
    material.shapeMatchingSoftness = style >= 4 ? { naturalFrequency: 5.6, dampingRatio: .48 }
      : { naturalFrequency: 2.25, dampingRatio: .28 };
    material.volumeSoftness = { naturalFrequency: 5, dampingRatio: .26 };
    desc.setTranslation({ x,y,z }).setMaterial(material).setShapeMatching(true)
      .setVolumePreservation(true).setParticleRadius(.035).setLinearDamping(.66)
      .setSurfaceCollider(RAPIER.ColliderDesc.ball(.04).setFriction(.36).setRestitution(.58));
    // The hollow marks are light enough to ride on top of a client.
    desc.setMass("cage" in template ? .14 : 1);
    const body = room.world.createSoftBody(desc);
    room.toys.add(body);
    const { geometry, update } = "skin" in template
      ? bindLip(template.skin, vertices, body) : subdivide(faces, vertices);
    update(body.particlePositions());
    const position = geometry.getAttribute("position");
    const normals = smoothNormals(geometry);
    const paint = new MeshBasicNodeMaterial();
    paint.colorNode = vinyl({
      n: TSL.normalWorld, p: TSL.positionWorld, rest: TSL.attribute("rest", "vec3"),
      eye: TSL.cameraPosition, pigment: TSL.uniform(new Color(color)), style: TSL.float(style),
    }) as Node<"vec3">;
    const mesh = new Mesh(geometry, paint);
    mesh.frustumCulled = false;
    mesh.userData.pickId = 2;
    return {
      body, mesh, gripSpan:size, topAngle:style === 5 ? Math.PI/4 : 0, relief:"cage" in template,
      frame: "frame" in template && template.frame ? frameGrip(geometry) : undefined,
      update() {
        update(body.particlePositions());
        position.needsUpdate = true;
        normals();
        geometry.boundingSphere = null;
      },
      dispose() {
        room.toys.delete(body);
        room.world.removeSoftBody(body);
        geometry.dispose();
        paint.dispose();
      },
    };
  }

  const path = process.env.ROOM_FIGURE;
  if (path || process.env.ROOM_LOGOS === "1") return [
    ...(path ? [{ ...figure(room,path), topAngle:0, relief:false, frame:undefined }] : []),
    make(omarchy(), -8.14, 1.65, 6.42, 0x9ece6a, 6),
    make(clawd(), -.52, 10.78, -3.2, 0xf07447, 4),
    make(blossom(), 2.94, 11.03, -3.2, 0x24252e, 6),
    make(gemini(), 7.18, 6.06, -4.55, 0x3186ff, 5),
  ];
  return [
    make(new TorusGeometry(1.34,.61,6,14), -7.85, 6.3, 1.3, 0xff4718, 3),
    make(flower(), 7.95, 8.15, -3.1, 0xffc01f, 2),
    make(new IcosahedronGeometry(1.42, 1), -7.75, 4.9, -3.8, 0x1563ec, 1),
    make(new TorusGeometry(1.1,.61,6,14).rotateX(-.42), 5.3, 7.8, -5.65, 0x12bc95, 0),
    make(new IcosahedronGeometry(.94, 1), .8, 2.5, .4, 0xfe4163, 0),
    make(new IcosahedronGeometry(.78, 1), 8.81, 3.9, 3.1, 0x8149f7, 1),
  ];
}
