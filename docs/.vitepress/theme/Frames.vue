<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { createFrames } from "./frames";

const canvas = ref<HTMLCanvasElement>();
const ready = ref(false);
const paused = ref(false);
let cleanup: () => void;
let schedule: () => void;

onMounted(() => {
  const element = canvas.value!;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const renderer = createFrames(element);
  if (!renderer) return;

  let visible = false;
  let request = 0;
  let last = 0;
  let angle = 0;
  let x = 0, y = 0, aimX = 0, aimY = 0;
  // Lower the pixel count if the device is missing frames consistently.
  let budget = 1920;
  let slowFrames = 0;
  const draw = (now: number) => {
    request = requestAnimationFrame(draw);
    if (now - last < 15) return;
    const dt = Math.min((now - last) / 1000, .06);
    last = now;
    slowFrames = dt > .04 ? slowFrames + 1 : 0;
    if (slowFrames === 6 && element.width > 1050) {
      budget = 1050;
      element.width = budget;
      element.height = 700;
    }
    angle += dt * .13;
    const blend = 1 - Math.exp(-dt * 5);
    x += (aimX - x) * blend;
    y += (aimY - y) * blend;
    renderer.draw(angle, x, y);
  };

  schedule = () => {
    cancelAnimationFrame(request);
    if (visible && !document.hidden && !paused.value && ready.value) {
      last = performance.now();
      request = requestAnimationFrame(draw);
    }
  };
  const preference = () => {
    paused.value = motion.matches;
    schedule();
  };
  preference();
  const resize = new ResizeObserver(([entry]) => {
    const width = Math.min(budget, Math.round(entry.contentRect.width * Math.max(1.5, devicePixelRatio)));
    if (width === 0) return;
    element.width = width;
    element.height = Math.round(width * 2 / 3);
    renderer.draw(angle, x, y);
    ready.value = true;
    schedule();
  });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  });
  const point = (event: PointerEvent) => {
    aimX = (event.clientX / innerWidth - .5) * .5;
    aimY = (event.clientY / innerHeight - .5) * .32;
  };
  const lost = () => {
    ready.value = false;
    schedule();
    resize.disconnect();
  };
  resize.observe(element);
  observer.observe(element);
  window.addEventListener("pointermove", point);
  document.addEventListener("visibilitychange", schedule);
  element.addEventListener("webglcontextlost", lost);
  motion.addEventListener("change", preference);
  cleanup = () => {
    cancelAnimationFrame(request);
    resize.disconnect();
    observer.disconnect();
    window.removeEventListener("pointermove", point);
    document.removeEventListener("visibilitychange", schedule);
    element.removeEventListener("webglcontextlost", lost);
    motion.removeEventListener("change", preference);
    renderer.dispose();
  };
});
onUnmounted(() => cleanup?.());

function toggle() {
  paused.value = !paused.value;
  schedule();
}
</script>

<template>
  <div class="frames" aria-hidden="true">
    <img v-show="!ready" alt="" width="1890" height="1260" src="/images/frames.webp" fetchpriority="high" />
    <canvas ref="canvas" :style="{ opacity: ready ? 1 : 0 }"></canvas>
  </div>
  <button v-if="ready" type="button" class="motion" :aria-label="paused ? 'Play animation' : 'Pause animation'" @click="toggle">
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path v-if="paused" d="M4 2v12l9-6z" />
      <path v-else d="M4 2h2v12H4zM10 2h2v12h-2z" />
    </svg>
  </button>
</template>
