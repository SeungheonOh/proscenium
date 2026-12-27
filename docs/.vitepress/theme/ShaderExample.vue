<script setup lang="ts">
import { ref } from "vue";

const colors = { Apricot: "#ffae60", Rose: "#ff517d", Violet: "#ad76ff", Sky: "#65caff", Mint: "#6fffc3" };
const tint = ref(colors.Apricot);
const radius = ref(80);
const x = ref(180);
const y = ref(100);

// Sample the same falloff as the GLSL. The browser can move the gradient
// without running a render loop or allocating a WebGL context.
const stops = Array.from({ length: 25 }, (_, i) => {
  const t = i / 24;
  return { t, alpha: 0.6 * (1 - t * t * (3 - 2 * t)) };
});

function place(left: number, top: number) {
  x.value = Math.max(0, Math.min(360, Math.round(left)));
  y.value = Math.max(0, Math.min(200, Math.round(top)));
}

function follow(event: PointerEvent) {
  const bounds = (event.currentTarget as SVGElement).getBoundingClientRect();
  place((event.clientX - bounds.left) * 360 / bounds.width, (event.clientY - bounds.top) * 200 / bounds.height);
}

function reset() {
  place(180, 100);
  radius.value = 80;
  tint.value = colors.Apricot;
}
</script>

<template>
  <figure data-demo class="light" aria-label="Pointer highlight preview">
    <div class="studio">
      <div class="surface">
        <svg class="sample" viewBox="0 0 360 200" role="group" tabindex="0"
          aria-label="Move the highlight with the pointer or arrow keys"
          @pointerdown="follow" @pointermove="follow"
          @keydown.left.prevent="place(x - 5, y)" @keydown.right.prevent="place(x + 5, y)"
          @keydown.up.prevent="place(x, y - 5)" @keydown.down.prevent="place(x, y + 5)">
          <defs>
            <radialGradient id="highlight" gradientUnits="userSpaceOnUse" :cx="x" :cy="y" :r="radius">
              <stop v-for="{ t, alpha } in stops" :key="t" :offset="t" :stop-color="tint" :stop-opacity="alpha"/>
            </radialGradient>
          </defs>
          <rect width="360" height="200" fill="url(#highlight)" stroke="none"/>
          <path :transform="'translate(' + x + ' ' + y + ')'" stroke="white" d="M-9 0h6m6 0h6M0-9v6m0 6v6"/>
        </svg>
      </div>
      <div class="controls">
        <label>
          <span>Radius <output>{{ radius }} px</output></span>
          <input type="range" min="16" max="180" v-model.number="radius" />
        </label>
        <div role="group" aria-label="Tint">
          <span>Tint <code class="example-code">{{ tint }}99</code></span>
          <div class="palette">
            <button v-for="(color, name) in colors" :key="name" type="button"
              :aria-label="name" :aria-pressed="tint === color" :style="{ color }" @click="tint = color">
            </button>
          </div>
        </div>
      </div>
    </div>
    <figcaption>
      <code class="example-code">pointer = vec2({{ x }}, {{ y }})</code>
      <button type="button" @click="reset">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>Reset
      </button>
    </figcaption>
  </figure>
</template>

<style scoped>
.light {
  background: var(--panel);
  border: 1px solid var(--rule);
  border-radius: 12px;
  overflow: hidden;
  container-type: inline-size;
  font-size: .9rem;
}
.studio { display: grid; grid-template-columns: 1.55fr 1fr; }
.surface {
  padding: 30px 22px;
  display: grid;
  place-items: center;
  background: radial-gradient(circle, var(--rule) 1px, transparent 1px) center / 16px 16px var(--bg);
}
.sample {
  width: min(100%, 360px);
  height: auto;
  background: #202328;
  border-radius: 6px;
  box-shadow: 0 6px 17px #0002, 0 0 0 1px #ffffff19;
  cursor: none;
  touch-action: none;
}
.controls {
  display: grid;
  align-content: center;
  gap: 27px;
  padding: 22px 4cqw;
  border-left: 1px solid var(--rule);
}
span, figcaption, button, .palette { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
code, output { font: .82rem var(--mono); color: var(--muted); }
input { width: 100%; display: block; margin: 15px 0 0; accent-color: var(--link); cursor: pointer; }
.palette { margin: 9px -4px 0; }
.palette button { width: 32px; height: 36px; justify-content: center; }
.palette button::before {
  content: "";
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: currentColor;
  border: 1px solid #0002;
}
.palette button[aria-pressed="true"]::before { outline: 1px solid var(--fg); outline-offset: 3px; }
figcaption { padding: 9px 19px; border-top: 1px solid var(--rule); }
figcaption button { padding: 4px; }
figcaption svg { width: 15px; }
@container (width < 600px) {
  .studio { grid-template-columns: 1fr; }
  .surface { padding: 16px; }
  .controls { padding: 12px 16px; gap: 12px; border: 0; border-top: 1px solid var(--rule); }
  input, .palette { margin-top: 5px; }
  .palette { justify-content: start; gap: 14px; }
  figcaption { font-size: .81rem; padding: 7px 12px; }
  code, output { font-size: .74rem; }
}
</style>
