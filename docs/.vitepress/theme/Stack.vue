<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";

const canvas = ref<HTMLCanvasElement>();
let frame = 0;
let angle = 0;
let spread = 0;
let x = 0;
let y = 0;

function turn(event?: PointerEvent) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = canvas.value!.getBoundingClientRect();
  x = event ? (event.clientX - box.left) / box.width - 0.5 : 0;
  y = event ? (event.clientY - box.top) / box.height - 0.5 : 0;
  if (!frame) frame = requestAnimationFrame(draw);
}

// Paint the grain once. A pointer move only needs to project seven images.
const panes: HTMLCanvasElement[] = [];
function paintPanes() {
  let seed = 11;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  for (let layer = 0; layer < 7; layer++) {
    const t = layer / 6;
    const surface = document.createElement("canvas");
    surface.width = 456;
    surface.height = 324;
    const ctx = surface.getContext("2d")!;
    ctx.scale(2, 2);
    ctx.translate(114, 81);
    const pane = new Path2D();
    pane.roundRect(-112, -79, 224, 158, 8);
    const glass = ctx.createLinearGradient(-85, 90, 80, -75);
    glass.addColorStop(0, "#76fdff80");
    glass.addColorStop(.2, "#0069aa99");
    glass.addColorStop(.45, "#0720549c");
    glass.addColorStop(.81, "#149ab679");
    glass.addColorStop(1, "#eaffc293");
    ctx.fillStyle = glass;
    ctx.fill(pane);

    const edge = ctx.createLinearGradient(-99, -37, 104, 34);
    for (const [i, tone] of ["#a6faff", "#347df9", "#75e2ff", "#50f6d0", "#fffac2", "#78ddfd"].entries()) {
      edge.addColorStop(i / 5, tone);
    }
    ctx.save();
    ctx.clip(pane);
    ctx.fillStyle = "#5bd6ec4a";
    ctx.fillRect(-112, -79, 224, 17);
    for (let i = 0; i < 2450; i++) {
      const u = random() * 224 - 112;
      const v = random() * 158 - 79;
      const shine = Math.cos(.047 * u + .018 * v + t * 2);
      ctx.globalAlpha = random() * (.11 + .19 * shine ** 6);
      ctx.fillStyle = i % 3 ? edge : "#051321";
      ctx.fillRect(u, v, 1 + random() * 2, 2 + random() * 3);
    }
    ctx.restore();
    ctx.lineWidth = layer === 6 ? 2 : 1.55;
    ctx.strokeStyle = edge;
    ctx.stroke(pane);
    ctx.fillStyle = "#d3fffe";
    ctx.fillRect(-112, -62, 224, 1);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(-101 + i * 9, -70, 2.35, 0, 2 * Math.PI);
      ctx.fill();
    }
    panes.push(surface);
  }
}

// Each pane is projected at a slightly different angle. Keep the backing
// resolution fixed so the grain stays visible even on high-density screens.
function draw() {
  const ctx = canvas.value!.getContext("2d")!;
  angle += (x - angle) * 0.1;
  spread += (y - spread) * 0.1;
  ctx.clearRect(0, 0, 360, 288);
  panes.forEach((pane, layer) => {
    const t = layer / 6;
    const rotation = -.95 + .53 * t + angle * .68;
    const pitch = .55 + .22 * spread;
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    ctx.save();
    ctx.translate(180 + 18 * (t - .5), 144 + (.5 - t) * (110 - spread * 55));
    ctx.transform(c, pitch * s, -s, pitch * c, 0, 0);

    ctx.drawImage(pane, -114, -81, 228, 162);
    ctx.restore();
  });
  frame = Math.abs(x - angle) + Math.abs(y - spread) > .002 ? requestAnimationFrame(draw) : 0;
}

onMounted(() => {
  paintPanes();
  draw();
});
onUnmounted(() => cancelAnimationFrame(frame));
</script>

<template>
  <canvas ref="canvas" class="stack" width="360" height="288" aria-hidden="true"
    @pointermove="turn" @pointerleave="turn()" />
</template>
