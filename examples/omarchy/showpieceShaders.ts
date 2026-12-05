/**
 * 3D Joy Division / Unknown Pleasures Request Latency Ridgeline Shader (GLSL ES 1.00)
 *
 * 24-layer depth-occluded perspective wave terrain with crisp white p50 waves,
 * glowing amber p99 tail-latency anomalies, and pointer-interactive surge spikes.
 * Unmounts cleanly when toggled off (`Super+X`) -> 0% idle GPU cost.
 */
import { paintShader } from "proscenium";

export const latencyRidgelineShader = paintShader({
  uniforms: {
    accent: 4,
  },
  reads: { time: true, pointer: true },
  source: `
float ridgeHeight(float x, float row, float t, float ptrX, float ptrHot) {
  float scroll = row * 0.42 - t * 1.15;
  float c1 = -0.14 + 0.09 * sin(scroll * 0.55) + 0.04 * cos(scroll * 1.1);
  float d1 = (x - c1) / 0.19;
  float p50 = exp(-d1 * d1) * (0.58 + 0.26 * sin(scroll * 0.85 + x * 6.0));
  float d1b = (x - (c1 + 0.14)) / 0.13;
  float sub = exp(-d1b * d1b) * (0.28 + 0.14 * cos(scroll * 1.4 - x * 9.0));
  float jitter = (sin(x * 26.0 + scroll * 2.1) * 0.5 + cos(x * 43.0 - scroll * 1.7) * 0.5) * 0.025 * (0.25 + p50);
  float c2 = 0.52 + 0.06 * sin(scroll * 0.72);
  float d2 = (x - c2) / 0.115;
  float tailPulse = smoothstep(0.15, 0.95, 0.5 + 0.5 * sin(row * 0.28 - t * 1.45));
  float p99 = exp(-d2 * d2) * (0.14 + 0.58 * tailPulse);

  float dPtr = (x - ptrX) / 0.11;
  float ptrSpike = exp(-dPtr * dPtr) * ptrHot * 0.52;

  return max(0.0, p50 + sub + jitter + p99 + ptrSpike);
}

vec4 paint(vec2 position) {
  vec2 res = max(size, vec2(1.0));
  vec2 uv = position / res;
  vec3 bg = mix(vec3(0.030, 0.035, 0.048), vec3(0.016, 0.019, 0.028), uv.y);
  vec3 col = bg;

  float ptrX = 2.0;
  float ptrHot = 0.0;
  if (pointer.x > -1e4 && pointer.y > -1e4) {
    vec2 puv = pointer / res;
    if (puv.x >= 0.0 && puv.x <= 1.0 && puv.y >= 0.0 && puv.y <= 1.0) {
      ptrX = (puv.x - 0.5) * 1.9;
      ptrHot = 1.0;
    }
  }

  float py = 1.0 - uv.y;
  float px = (uv.x - 0.5) * 2.0;

  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    float depth = fi / 23.0;
    float persp = mix(0.60, 1.06, depth);
    float lx = px / persp;

    if (abs(lx) < 0.88) {
      float baseY = mix(0.76, 0.13, depth);
      float amp = mix(0.11, 0.22, depth);
      float h = ridgeHeight(lx, fi, time, ptrX, ptrHot * smoothstep(0.25, 0.95, depth));
      float lineY = baseY + h * amp;

      if (py < lineY) {
        col = mix(bg, vec3(0.018, 0.022, 0.032), 0.85);
      }

      float thickness = mix(0.0038, 0.0056, depth);
      float dist = abs(py - lineY);
      float stroke = smoothstep(thickness, thickness * 0.22, dist);

      float amberZone = smoothstep(0.28, 0.44, lx) * smoothstep(0.84, 0.64, lx) * smoothstep(0.09, 0.28, h);
      float ptrZone = exp(-pow((lx - ptrX) / 0.13, 2.0)) * ptrHot * smoothstep(0.14, 0.38, h);
      float hot = clamp(max(amberZone, ptrZone), 0.0, 1.0);

      vec3 coolCol = mix(vec3(0.32, 0.37, 0.46), vec3(0.94, 0.96, 1.0), depth);
      vec3 hotCol = mix(vec3(1.0, 0.64, 0.16), vec3(1.0, 0.82, 0.34), depth);
      vec3 strokeCol = mix(coolCol, hotCol, hot);

      float glow = exp(-dist * 52.0) * hot * 0.22 * depth;
      col = mix(col, strokeCol, stroke);
      col += hotCol * glow;
    }
  }

  return vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
});
