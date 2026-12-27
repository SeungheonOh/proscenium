<script setup lang="ts">
import { computed, ref } from "vue";
import { spring } from "../../../sdk/src/motion";

const bounce = ref(0.4);
const track = ref<SVGCircleElement>();
const step = 1 / 120;
const seconds = 1.2;

// Sample the compositor's damped spring from rest. The slider stays in
// the critical and underdamped ranges of src/core/motion.c, spring_state.
const samples = computed(() => {
  const motion = spring({ duration: 0.4, bounce: bounce.value });
  if (motion.type !== "spring") return [];
  const decay = motion.damping / (2 * motion.mass);
  const frequency = Math.sqrt(Math.max(0, motion.stiffness / motion.mass - decay ** 2));
  return Array.from({ length: seconds / step + 1 }, (_, i) => {
    const t = i * step;
    const wave = frequency < 1e-6
      ? 1 + decay * t
      : Math.cos(frequency * t) + decay / frequency * Math.sin(frequency * t);
    return 1 - Math.exp(-decay * t) * wave;
  });
});
const points = computed(() => samples.value.map((value, i) => [i * 4, +(144 - value * 84).toFixed(2)]));
const peak = computed(() => Math.round(40 + 320 * Math.max(...samples.value)));

function stop() {
  track.value?.getAnimations().forEach(animation => animation.cancel());
}

function replay() {
  stop();
  track.value?.animate(points.value.map(([x, y]) => ({ transform: `translate(${x}px, ${y}px)` })), {
    duration: seconds * 1000,
    easing: "linear",
  });
}
</script>

<template>
  <figure class="spring" data-demo>
    <div class="graph">
      <svg viewBox="-54 0 666 180" role="img" :aria-label="'Spring from x = 40 to x = 360. Peak x = ' + peak">
        <defs>
          <linearGradient id="fade" x2="0" y2="1">
            <stop stop-color="currentColor" stop-opacity=".26"/>
            <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <g stroke="var(--rule)" stroke-width="1">
          <path d="M0 12v132h576M576 12v132M192 12v132M384 12v132"/>
          <path d="M0 60h576" stroke="var(--muted)" stroke-dasharray="3 6"/>
        </g>
        <g fill="var(--muted)" stroke="none" text-anchor="middle">
          <text x="-29" y="65">360</text><text x="-29" y="149">40</text>
          <text x="0" y="169">0s</text><text x="192" y="169">0.4s</text>
          <text x="384" y="169">0.8s</text><text x="576" y="169">1.2s</text>
        </g>
        <polygon :points="points.join(' ') + ' 576,144'" fill="url(#fade)" stroke="none"/>
        <polyline :points="points.join(' ')" stroke-width="2.5" />
        <circle ref="track" fill="currentColor" r="5.5" :style="{ transform: 'translate(' + points.at(-1)?.join('px,') + 'px)' }"/>
      </svg>
    </div>
    <div class="controls">
      <label>Bounce <input type="range" v-model.number="bounce" min="0" max="0.8" step="0.05"
        @input="stop"/><output>{{ bounce }}</output>
      </label>
      <button type="button" @click="replay"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2v12l9-6z"/></svg>Replay</button>
    </div>
    <figcaption>
      <code class="example-code">spring({ duration: 0.4, bounce: {{ bounce }} })</code>
      <span>Peak x = {{ peak }}</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.spring {
  background: var(--panel);
  border: 1px solid var(--rule);
  border-radius: 12px;
  margin-bottom: 30px;
  container-type: inline-size;
  color: var(--text);
}
.graph { padding: 14px 18px 0; }
.graph svg { width: 100%; height: auto; color: var(--link); font: 400 13px var(--mono); }
.controls, figcaption, label, button { display: flex; align-items: center; gap: 12px; }
.controls, figcaption { padding: 12px 20px; justify-content: space-between; flex-wrap: wrap; font-size: .9rem; }
figcaption { border-top: 1px solid var(--rule); font: .835rem/1.6 var(--mono); }
figcaption span { color: var(--muted); }
output { font: .8rem var(--mono); min-width: 4ch; }
input { width: 27cqw; max-width: 200px; margin: 0; accent-color: var(--link); cursor: pointer; }
button { gap: 7px; padding: 6px 10px; border-radius: 6px; }
button:hover { background: var(--hover); }
button svg { width: 12px; height: 12px; fill: currentColor; stroke: none; }
@container (width < 510px) {
  .graph { padding: 8px; }
  .graph svg { font-size: 18px; }
  .controls, figcaption { padding: 9px 12px; gap: 7px; font-size: .81rem; }
  label { gap: 5px; }
  button { padding: 4px; }
  figcaption { font-size: .745rem; }
}
</style>
