import { readFileSync } from "node:fs";
import RAPIER from "@dimforge/rapier3d-compat";
import {
  Bone, BufferAttribute, BufferGeometry, DataTexture, DoubleSide, LinearFilter, Matrix4,
  Mesh, MeshBasicNodeMaterial, Quaternion, Skeleton, SkinnedMesh, SRGBColorSpace,
  TSL, Vector3, type Node,
} from "three/webgpu";
import type { Room } from "./physics.js";
import { shadow } from "./studio.js";

// Static skin and texture stay resident. Only the cage vertices and skeleton
// change when the user picks the figure up or it collides with a window.
const illuminate = TSL.glslFn(`
  vec3 illuminate(vec3 p, vec3 n, vec3 eye, vec4 tint, vec3 albedo) {
    vec3 v = normalize(eye - p);
    vec3 l = normalize(vec3(-.65, .80, .72));
    vec3 sun = normalize(vec3(.45, .64, -.75));
    vec3 base = albedo * tint.rgb;
    float key = max(0., .18 + .82 * dot(n,l));
    float top = .5 + .5*n.y;
    float bounce = max(0., -n.y);
    float rim = pow(1. - clamp(dot(n,v), 0., 1.), 3.);
    vec3 light = vec3(.33, .37, .42) * (.65 + .69*top) + vec3(1.22,1.16,1.05)*key;
    light += vec3(.4,.28,.2)*bounce + vec3(.56,.42,.31)*max(0.,dot(n,sun));
    float h = max(0., dot(n,normalize(v+l)));
    float sheen = pow(h,32.) + .46*pow(h,8.) + 2.3*rim*top;
    vec3 rgb = base*light + tint.a*sheen*vec3(.97,.99,1.);
    return rgb*(.59+.41*smoothstep(.0,.65,p.y));
  }
`);

// The offline GLB conversion bakes the pose and atlas and embeds four
// particle weights per vertex. All lengths in the header count elements.
function readFigure(path: string) {
  const data = readFileSync(path);
  if (data.toString("ascii",0,4) !== "SFT1") throw new Error("Invalid soft figure");
  const [nodes, faces, vertices, indices, width, height] = new Uint32Array(data.buffer,data.byteOffset+4,6);
  if (!nodes || nodes > 256 || faces%3 || indices%3 || !width || !height ||
      data.length !== 28 + 4*(3*nodes + faces + indices + 20*vertices + width*height))
    throw new Error("Invalid soft figure dimensions");
  let offset = data.byteOffset+28;
  function floats(n: number) {
    const a = new Float32Array(data.buffer,offset,n);
    offset += n*4;
    return a;
  }
  function elements(n: number) {
    const a = new Uint32Array(data.buffer,offset,n);
    offset += n*4;
    return a;
  }
  const rest = new BufferAttribute(floats(nodes*3),3);
  const surface = elements(faces);
  const geometry = new BufferGeometry();
  geometry.setIndex(new BufferAttribute(elements(indices),1));
  for (const [name,size] of Object.entries({position:3,normal:3,uv:2,pigment:4,skinIndex:4,skinWeight:4}))
    geometry.setAttribute(name,new BufferAttribute(floats(vertices*size),size));
  const atlas = new DataTexture(new Uint8Array(data.buffer,offset,width*height*4),width,height);
  atlas.colorSpace = SRGBColorSpace;
  atlas.minFilter = atlas.magFilter = LinearFilter;
  atlas.needsUpdate = true;
  return { rest, surface, geometry, atlas };
}

export function figure(room: Room, path: string) {
  const { rest, surface, geometry, atlas } = readFigure(path);
  const scale = 2.34;
  const transform = new Matrix4().makeRotationY(-48*Math.PI/180).scale(new Vector3().setScalar(scale));
  geometry.applyMatrix4(transform);
  rest.applyMatrix4(transform);
  const material = RAPIER.SoftBodyMaterial.uniform(8,.35);
  material.shapeMatchingSoftness = { naturalFrequency: 4.1, dampingRatio: .38 };
  material.volumeSoftness = { naturalFrequency: 5, dampingRatio: .26 };
  // Put more mass near the feet so a tall, narrow toy can stand under
  // gravity. All particles remain free, including the points on the floor.
  const masses = Float32Array.from({length:rest.count}, (_,i) => 1+6*Math.max(0,1-rest.getY(i)/(.85*scale)));
  const total = masses.reduce((a,b) => a+b,0);
  const desc = RAPIER.SoftBodyDesc.trimesh(rest.array as Float32Array,surface)!
    .setTranslation({x:-4.35,y:.08,z:4.45}).setMaterial(material).setShapeMatching(true)
    .setVolumePreservation(true).setParticleRadius(.035).setLinearDamping(.66)
    .setMasses(masses.map(m => m/total))
    .setSurfaceCollider(RAPIER.ColliderDesc.ball(.04).setFriction(.62).setRestitution(.36));
  const body = room.world.createSoftBody(desc);
  room.toys.add(body);

  // Native picking and the Three raycaster both use Rapier's actual surface.
  const proxy = new BufferGeometry();
  const position = new BufferAttribute(body.particlePositions(),3);
  proxy.setAttribute("position",position).setIndex(new BufferAttribute(surface,1));
  const clear = new MeshBasicNodeMaterial({opacity:0,transparent:true,depthWrite:false,side:DoubleSide});
  clear.forceSinglePass = true;
  const mesh = new Mesh(proxy,clear);
  mesh.frustumCulled = false;
  mesh.userData.pickId = 2;

  const paint = new MeshBasicNodeMaterial({side:DoubleSide,alphaTest:.4});
  const texel = TSL.texture(atlas,TSL.uv());
  paint.opacityNode = texel.a;
  paint.colorNode = illuminate({
    p: TSL.positionWorld, n: TSL.normalWorld, eye: TSL.cameraPosition,
    tint: TSL.attribute("pigment","vec4"), albedo:texel.rgb,
  }) as Node<"vec3">;
  const model = new SkinnedMesh(geometry,paint);
  model.frustumCulled = false;
  const bones = Array.from({length:rest.count}, (_,i) => {
    const bone = new Bone();
    bone.matrixWorld.makeTranslation(rest.getX(i),rest.getY(i),rest.getZ(i));
    return bone;
  });
  const skeleton = new Skeleton(bones);
  model.bind(skeleton);
  mesh.add(model);

  // Contact shadows follow the four feet even when they are off the ground.
  const contacts = [[-.15,.63],[.15,.44],[-.15,-.54],[.15,-.76]].map(([x,z]) => {
    const point = new Vector3(x,0,z).applyMatrix4(transform);
    const points = bones.map((_,i) => i).filter(i => rest.getY(i) < .1 &&
      Math.hypot(rest.getX(i)-point.x, rest.getZ(i)-point.z)<.2*scale);
    const shade = shadow(true,true);
    mesh.add(shade.floor,shade.slope);
    return { points, shade };
  });
  const q = new Quaternion(), rotation = new Matrix4(), at = new Vector3();
  return {
    body, mesh, gripSpan:1.8*scale,
    update() {
      const p = body.particlePositions();
      position.array.set(p);
      position.needsUpdate = true;
      proxy.boundingSphere = null;
      const r = body.rootBody().rotation();
      rotation.makeRotationFromQuaternion(q.set(r.x,r.y,r.z,r.w));
      for (let i=0; i<bones.length; ++i)
        bones[i].matrixWorld.copy(rotation).setPosition(p[i*3],p[i*3+1],p[i*3+2]);
      for (const {points,shade} of contacts) {
        at.set(0,0,0);
        for (const i of points) {
          at.x += p[i*3]; at.y += p[i*3+1]; at.z += p[i*3+2];
        }
        at.multiplyScalar(1/points.length);
        at.y += .06*scale;
        shade.ballAt(at,.08*scale);
      }
    },
    dispose() {
      room.toys.delete(body);
      room.world.removeSoftBody(body);
      for (const {shade} of contacts) shade.dispose();
      proxy.dispose();
      clear.dispose();
      skeleton.dispose();
      geometry.dispose();
      paint.dispose();
      atlas.dispose();
    },
  };
}
