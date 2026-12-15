import { BackSide, BoxGeometry, Color, Mesh, MeshBasicNodeMaterial, TSL, type Node } from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ledge, room } from "./physics.js";

// The visible planes coincide with the six Rapier boundaries. The open
// face is the display. Keep the light pattern in room space as the eye moves.
const plaster = TSL.glslFn(`
  vec3 plaster(vec3 p, vec3 n, vec3 eye, float ceiling, vec2 lip) {
    vec3 gap = vec3(10.-abs(p.x),min(p.y,ceiling-p.y),8.-abs(p.z));
    vec3 edge = gap + abs(n)*100.;
    float d = min(edge.x,min(edge.y,edge.z));
    float occlusion = 1.-.42*exp(-d*1.65)-.12*exp(-d*16.);
    vec2 uv = abs(n.y)>.5 ? p.xz : vec2(abs(n.z)>.5 ? p.x : p.z,p.y);
    float height = p.y/ceiling;
    vec3 wall = mix(vec3(.39,.50,.54),vec3(.72,.79,.80),height);
    if (abs(n.x)>.5) wall = mix(vec3(.31,.42,.43),vec3(.60,.68,.67),height);
    if (p.y<.001) wall = vec3(.68,.64,.56);
    if (p.y>ceiling-.001) wall = vec3(.43,.50,.53);
    // Broad skylight and a bank of sunlit glazing on the left.
    float skylight = exp(-.025*dot(p.xz,p.xz));
    float wash = exp(-.012*dot(p-vec3(-8.,8.,-1.),p-vec3(-8.,8.,-1.)));
    wall *= .6+.18*skylight+.47*wash;
    vec2 q = vec2(p.z+.39*(p.x+10.), p.y+.48*(p.x+10.)-6.3);
    float penumbra = .016+.012*(p.x+10.);
    float opening = 1.-smoothstep(-penumbra,penumbra,max(abs(q.x)-6.8,abs(q.y)-3.25));
    vec2 pane = abs(fract(q/vec2(3.4,6.5)+.5)-.5)*vec2(3.4,6.5);
    float mullion = smoothstep(.07-penumbra,.07+penumbra,min(pane.x,pane.y));
    float sun = opening*(.22+.78*mullion);
    wall += vec3(.43,.32,.19)*sun;
    if (p.x < -9.999) {
      // Look through the opening onto a second plane past the glass.
      vec2 outside = p.zy + 5.*(p-eye).zy/(eye.x-p.x);
      vec3 sky = mix(vec3(1.36,1.22,.98),vec3(.34,.66,1.08),smoothstep(5.1,11.,outside.y));
      float ridge = outside.y-.24*sin(.92*outside.x)-.52*sin(.49*outside.x);
      sky = mix(vec3(.65,.81,.83),sky,smoothstep(4.05,4.38,ridge));
      sky = mix(vec3(.38,.60,.62),sky,smoothstep(3.55,3.85,ridge+.4*sin(.72*outside.x)));
      wall = mix(wall,sky,mullion*opening);
    }
    if (p.y > ceiling-.001) {
      vec2 h = abs(p.xz);
      float panel = 1.-smoothstep(.0,.035,max(abs(h.x-4.)-.48,h.y-6.45));
      wall += vec3(1.5,1.45,1.4)*panel;
    }
    // Recessed wall panels, a timber floor and a satin base rail.
    if (abs(n.y)<.5) {
      float groove = abs(fract(uv.x*.25+.5)-.5)*4.;
      wall *= 1.-.15*(1.-smoothstep(.006,.019+fwidth(uv.x),groove));
      wall *= 1.-.22*exp(-abs(p.y-.39)*32.);
      if (p.y < .35) wall *= .69;
    } else if (p.y < .001) {
      float plank = floor(p.x*1.15);
      float grain = sin(73.*p.x+sin(2.*p.z+plank)+.52*sin(19.*p.x));
      wall *= 1.+.034*sin(plank*219.)+.012*grain;
      wall *= 1.-.1*exp(-abs(fract(p.x*1.15+.5)-.5)*68.);
      vec3 v = normalize(eye-p);
      wall += vec3(.27,.26,.22)*wash*pow(1.-max(v.y,0.),3.);
    }
    vec2 corner = vec2(lip.x-p.x, p.z-lip.y);
    float under = 1.-smoothstep(-.12,1.5,max(corner.x,corner.y));
    wall *= 1.-.47*under*(1.-smoothstep(3.48,4.,p.y));
    wall *= 1.-.27*under*exp(-abs(4.-p.y)*2.);
    wall += vec3(.56,.29,.11)*exp(-abs(p.y-3.35)*2.)*under*step(p.y,3.5);
    wall *= occlusion;
    wall += vec3(.34,.31,.23)*exp(-abs(ceiling-.32-p.y)*7.);
    wall *= .88+.12*smoothstep(0.,1.,8.-p.z);
    return wall;
  }
`);

const veneer = TSL.glslFn(`
  vec3 veneer(vec3 p, vec3 n) {
    float across = abs(n.y)>.5 ? p.z : 4.*p.y;
    float grain = sin(67.*across + sin(2.*p.x+across) + sin(11.*across));
    vec3 color = mix(vec3(.42,.19,.09),vec3(.84,.57,.31),.55+n.y*.4);
    float edge = min(10.-p.x, 8.+p.z);
    color *= (.54+.46*smoothstep(0.,2.,edge))*(.96+.04*grain);
    color *= .79+.21*smoothstep(3.62,4.,p.y);
    color *= 1.-.42*exp(-abs(p.y-3.64)*46.);
    return color;
  }
`);

export function chamber(ceiling: number) {
  const material = new MeshBasicNodeMaterial({ side: BackSide });
  material.colorNode = plaster({
    p: TSL.positionWorld, n: TSL.normalWorld, eye: TSL.cameraPosition,
    ceiling: TSL.float(ceiling), lip: TSL.vec2(ledge.x-ledge.width/2, ledge.z+ledge.depth/2),
  }) as Node<"vec3">;
  const mesh = new Mesh(new BoxGeometry(room.x*2, ceiling, room.z*2), material);
  mesh.position.y = ceiling/2;
  mesh.userData.pickId = 1;
  const oak = new MeshBasicNodeMaterial();
  oak.colorNode = veneer({ p: TSL.positionWorld, n: TSL.normalWorld }) as Node<"vec3">;
  const shelf = new Mesh(new RoundedBoxGeometry(ledge.width, ledge.height, ledge.depth, 2, .1), oak);
  shelf.position.set(ledge.x, ledge.y-ledge.height/2, ledge.z);
  shelf.userData.pickId = 1;
  return { mesh, shelf, background: new Color(0x182325) };
}
