// A self-contained wallpaper. Layered headlands, a disc behind the haze,
// and a broken reflection. It is still when the shell is at rest.
import { paintShader } from "proscenium";

export const coast = paintShader({
  source: `
float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 f = fract(p), i = floor(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1.,0.)), f.x),
             mix(hash(i + vec2(0.,1.)), hash(i + 1.), f.x), f.y);
}
float ridge(float t) {
  vec2 a = vec2(t, 1.73);
  return .050 * noise(a) + .021 * noise(2.4 * a) + .009 * noise(5.3 * a)
       + .0045 * noise(12. * a) + .002 * noise(31. * a) + .0012 * noise(90. * a);
}
vec4 paint(vec2 p) {
  vec2 uv = p / size, aspect = vec2(size.x / size.y, 1.);
  float x = uv.x, y = uv.y;
  float px = pixel / size.y;
  vec2 sun = vec2(.726, .418);
  float d = length((uv - sun) * aspect);
  vec3 ink = vec3(.052,.074,.134);
  vec3 dusk = mix(vec3(.133,.186,.345), vec3(.738,.529,.6), smoothstep(-.08,.54,y));
  float cloud = noise(uv * vec2(5.,30.)) * .05 + noise(uv * vec2(15.,110.)) * .013;
  vec3 sky = mix(dusk, vec3(1.,.53,.315), (1. - smoothstep(.02,.85,d)) * .88);
  sky += vec3(1.,.61,.34) * (.26 * exp(-5. * d) + .58 * exp(-18. * d));
  sky += vec3(.94,.8,.66) * (cloud - .02) * smoothstep(.18,.43,y);
  sky = mix(sky, vec3(1.,.966,.838), 1. - smoothstep(.082 - px,.082 + px,d));
  vec3 col = sky;
  float horizon = .624;
  for (int i = 0; i < 5; ++i) {
    float k = float(i);
    float z = .55 + k * .035 - .07 * cos(8. * x + 2.6 * k) - ridge(15. * x + k * 34.);
    z += .046 * smoothstep(.3, .72, x);
    vec3 rock = mix(vec3(.774,.484,.48), vec3(.143,.164,.29), k * .23);
    rock += vec3(.23,.13,.08) * exp(-abs(x - sun.x) * 5.) * (1. - .17 * k);
    rock += vec3(.115,.059,.041) * smoothstep(z, z + .14, y);
    col = mix(col, rock, smoothstep(z - px, z + px, y));
  }
  if (y > horizon) {
    float r = y - horizon;
    float wave = noise(vec2(x * 72., y * 578.)) * .63 + noise(vec2(22. * x, 401. * y)) * .37;
    float dx = (x - sun.x + (wave - .5) * (.07 + r * .25)) * aspect.x;
    col = mix(vec3(.556,.43,.514), ink, smoothstep(.0, .37, r));
    col += vec3(.59,.265,.095) * exp(-abs(dx) * 4.) * exp(-r * 6.);
    col += vec3(1.,.79,.45) * smoothstep(.48,.85,wave) * exp(-abs(dx) * 22. - r * 6.);
    col += (wave - .5) * .067;
  }
  float a = .96 - x * .32 - ridge(x * 13. + 81.) - .21 * smoothstep(.77,1.,x);
  float b = .63 + .25 * x - ridge(x * 16. + 3.8) + .15 * smoothstep(.22,.52,x);
  col = mix(col, vec3(.14,.157,.242), smoothstep(b-px,b+px,y));
  col = mix(col, mix(vec3(.103,.14,.22),ink,y), smoothstep(a-px,a+px,y));
  col = mix(col, ink * .54, smoothstep(.76,.762,y + ridge(x * 12.) - .45 * x));
  col += (hash(gl_FragCoord.xy) - .5) * .042;
  return vec4(col, 1.);
}`,
});
