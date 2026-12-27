// Each instance is the same rounded window frame. Transport it along an
// ellipse and turn it through three half-twists before the ends meet.
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform float phase;
uniform vec2 orbit;
uniform float count;
out vec3 N;
out vec3 P;

mat2 rotate(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

void main() {
  float a = float(gl_InstanceID) * 6.2831853 / count + phase * .34;
  vec3 center = vec3(1.627 * cos(a), 1.50 * sin(a), .23 * cos(2. * a + phase * .36));
  mat2 twist = rotate(1.5 * a + phase);
  vec2 point = twist * position.xy;
  vec2 norm = twist * normal.xy;
  vec3 p = vec3(point.x, position.z, -point.y);
  vec3 n = vec3(norm.x, normal.z, -norm.y);
  p.xy = rotate(a) * p.xy;
  n.xy = rotate(a) * n.xy;
  p += center;

  p.yz = rotate(1.06) * p.yz;
  n.yz = rotate(1.06) * n.yz;
  p.xy = rotate(.345) * p.xy;
  n.xy = rotate(.345) * n.xy;
  p.xz = rotate(orbit.x) * p.xz;
  n.xz = rotate(orbit.x) * n.xz;
  p.yz = rotate(orbit.y) * p.yz;
  n.yz = rotate(orbit.y) * n.yz;
  N = n;
  P = p;
  gl_Position = vec4((p.xy - vec2(0., .12)) * vec2(.26, .39), -.25 * p.z, 1. - .086 * p.z);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 N;
in vec3 P;
out vec4 outColor;

float strip(float v, float width) {
  return exp(-abs(v) / width);
}

void main() {
  vec3 eye = normalize(vec3(0., 0., 11.6) - P);
  vec3 n = normalize(N);
  vec3 r = reflect(-eye, n);
  float rim = 1. - abs(dot(eye, n));
  float fresnel = rim * rim;
  float v = P.x * .138 + P.y * .055 + .356;
  vec3 tint = mix(vec3(1.17,.48,.07), vec3(1.,.154,.378), smoothstep(.0,.44,v));
  tint = mix(tint, vec3(.337,.12,.78), smoothstep(.32,.72,v));
  tint = mix(tint, vec3(.15,.24,.74), smoothstep(.6,1.,v));

  // Three reflected strips of light, with a narrower highlight on each edge.
  float a = dot(r, vec3(.36,.82,-.44)) - .033 * P.y;
  float b = dot(r, vec3(.85,-.45,.3)) - .09 * P.x + .1 * sin(P.y * 2.);
  float c = dot(r, vec3(-.64,-.27,-.7)) + .035 * P.z;
  float band = sin((r.x + r.y * 1.2 + P.x * .3) * 6.1);
  float base = strip(a+.13,.21) + strip(c-.63,.22) + strip(b-.39,.13) + strip(a-.6,.09);
  float light = strip(a,.065) + strip(b-.49,.044) + strip(b+.34,.023) + strip(c+.34,.05) + strip(a-.62,.052);
  float depth = smoothstep(-1.1,2.,P.z) * .81 + .18;
  vec3 metal = tint * (.035 + base*.52 + .093*band + .4*fresnel) * depth;
  metal += tint * (.31*strip(c-.54,.082) + .56*strip(b+.42,.16) + .21*smoothstep(.7,.87,r.y));
  metal += mix(tint, vec3(1.), .49) * light * 1.21;
  metal += fresnel * .36 * mix(tint,vec3(1.),.55);
  metal *= .22 + smoothstep(-1.3,1.7,P.z) * .83;
  metal = pow(max(metal,vec3(0.)),vec3(1.36)) + vec3(.04,.034,.06);
  float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.005838))));
  outColor = vec4(metal + .065 * (grain - .5), 1.);
}`;

// Sweep a small bevelled cross section around the perimeter. The four
// straight edges connect the last sample of each corner to the next one.
function frame() {
  const vertices: number[] = [];
  const indices: number[] = [];
  const corners = 4 * 14;
  const bevel = 4 * 4;
  function arc(i: number, samples: number) {
    const steps = samples / 4;
    const q = Math.floor(i / steps);
    const angle = (q + (i % steps) / (steps - 1)) * Math.PI / 2;
    return { x: Math.cos(angle), y: Math.sin(angle), sx: q === 0 || q === 3 ? 1 : -1, sy: q < 2 ? 1 : -1 };
  }
  for (let i = 0; i < corners; i++) {
    const edge = arc(i, corners);
    for (let j = 0; j < bevel; j++) {
      const face = arc(j, bevel);
      const radius = .18 + face.sx * .04 + .027 * face.x;
      vertices.push(
        edge.sx * .86 + edge.x * radius, edge.sy * .56 + edge.y * radius, face.sy * .008 + .008 * face.y,
        edge.x * face.x, edge.y * face.x, face.y,
      );
      const here = i * bevel + j;
      const next = ((i + 1) % corners) * bevel + j;
      const across = (j + 1) % bevel - j;
      indices.push(here, next, next + across, here, next + across, here + across);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

export function createFrames(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { antialias: true });
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const { vertices, indices } = frame();
  const mesh = gl.createBuffer();
  const faces = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  const count = 75;
  const phase = gl.getUniformLocation(program, "phase");
  const orbit = gl.getUniformLocation(program, "orbit");
  gl.uniform1f(gl.getUniformLocation(program, "count"), count);

  return {
    draw(angle: number, x: number, y: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(phase, .27 + angle);
      gl.uniform2f(orbit, .06 + x, .14 + y);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, count);
    },
    dispose() {
      gl.deleteBuffer(mesh);
      gl.deleteBuffer(faces);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
