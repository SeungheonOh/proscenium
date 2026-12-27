<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";

const wide = {
  width: 800, height: 380,
  windows: [
    { id: 1, title: "ridge.png", x: 65, y: 38, width: 404, height: 248 },
    { id: 2, title: "frames", x: 450, y: 77, width: 280, height: 237 },
    { id: 3, title: "foot", x: 224, y: 204, width: 290, height: 134 },
  ],
};
const narrow = {
  width: 480, height: 364,
  windows: [
    { id: 1, title: "ridge.png", x: 24, y: 24, width: 310, height: 187 },
    { id: 2, title: "frames", x: 236, y: 136, width: 220, height: 188 },
    { id: 3, title: "foot", x: 46, y: 208, width: 208, height: 122 },
  ],
};
type Client = typeof wide.windows[number];
const desktop = ref(wide);
const clients = ref<Client[]>([]);
const order = ref<number[]>([]);
const selected = computed(() => clients.value.find(item => item.id === order.value.at(-1))!);
const area = ref<HTMLDivElement>();
let drag: { pointer: number; dx: number; dy: number } | undefined;

function focus(id: number) {
  if (selected.value.id !== id) order.value = [...order.value.filter(n => n !== id), id];
}

function place(x: number, y: number) {
  const item = selected.value;
  item.x = Math.max(0, Math.min(Math.round(x), desktop.value.width - item.width));
  item.y = Math.max(0, Math.min(Math.round(y), desktop.value.height - item.height));
}

// Map pointer positions back to the logical pixels used in the JSX.
function point(event: PointerEvent) {
  const rect = area.value!.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * desktop.value.width / rect.width,
    y: (event.clientY - rect.top) * desktop.value.height / rect.height,
  };
}

function start(event: PointerEvent, item: Client) {
  if (event.button !== 0 || !event.isPrimary) return;
  const { x, y } = point(event);
  focus(item.id);
  drag = { pointer: event.pointerId, dx: x - item.x, dy: y - item.y };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function move(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId) return;
  const { x, y } = point(event);
  place(x - drag.dx, y - drag.dy);
}

function onKey(event: KeyboardEvent, item: Client) {
  const step = event.shiftKey ? 16 : 1;
  const keys: Record<string, number[]> = {
    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
  };
  const delta = keys[event.key];
  if (!delta) return;
  event.preventDefault();
  focus(item.id);
  place(item.x + delta[0], item.y + delta[1]);
}

function reset() {
  drag = undefined;
  clients.value = desktop.value.windows.map(item => ({ ...item }));
  order.value = desktop.value.windows.map(item => item.id);
}
reset();

let observer: ResizeObserver;
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const next = entry.contentRect.width < 540 ? narrow : wide;
    if (next.width !== desktop.value.width) {
      desktop.value = next;
      reset();
    }
  });
  observer.observe(area.value!);
});
onUnmounted(() => observer.disconnect());
</script>

<template>
  <figure class="example" data-demo aria-label="Interactive example of window positions">
    <div class="stage" ref="area">
      <button v-for="item in clients" :key="item.id" type="button"
        class="client" :aria-pressed="selected.id === item.id"
        :aria-label="item.title + ' window. Drag or use arrow keys to move.'"
        :style="{
          left: item.x / desktop.width * 100 + '%',
          top: item.y / desktop.height * 100 + '%',
          width: item.width / desktop.width * 100 + '%',
          height: item.height / desktop.height * 100 + '%',
          zIndex: order.indexOf(item.id),
        }"
        @pointerdown="start($event, item)" @pointermove="move" @lostpointercapture="drag = undefined"
        @keydown="onKey($event, item)" @focus="focus(item.id)" @click="focus(item.id)">
        <span class="titlebar">
          <svg v-if="item.id === 1" viewBox="0 0 16 16"><path d="M1 13 6 5l3 5 2-3 4 6z"/><circle cx="11" cy="3" r="1"/></svg>
          <svg v-else-if="item.id === 2" viewBox="0 0 16 16"><path d="m8 1 6 3.5v7L8 15l-6-3.5v-7zM2 4.5 8 8l6-3.5M8 8v7"/></svg>
          <svg v-else viewBox="0 0 16 16"><path d="m2 4 4 4-4 4m6 0h6"/></svg>
          {{ item.title }}
        </span>
        <img v-if="item.id !== 3" :src="item.id === 1 ? '/images/ridge.png' : '/images/frames.webp'"
          alt="" draggable="false" />
        <span v-else class="terminal">
          <span>~ $</span> <template v-if="desktop.width === wide.width">echo $XDG_SESSION_TYPE<br>wayland</template>
          <template v-else>uname -s<br>Linux</template>
          <br><span>~ $</span> ▍
        </span>
      </button>
    </div>
    <figcaption>
      <code class="example-code" aria-live="polite" aria-atomic="true">
        &lt;<b>Window</b> <span>window={<em>{{ selected.id }}</em>}</span> <span>x={<em>{{ selected.x }}</em>}</span> <span>y={<em>{{ selected.y }}</em>}</span> <span>width={<em>{{ selected.width }}</em>}</span> <span>height={<em>{{ selected.height }}</em>} /&gt;</span>
      </code>
      <button type="button" class="reset" aria-label="Reset window positions" title="Reset window positions" @click="reset">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>
      </button>
    </figcaption>
  </figure>
  <div data-demo class="hint">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M9 5l3-3 3 3m-6 14 3 3 3-3M2 12h20M5 9l-3 3 3 3m14-6 3 3-3 3"/></svg>
    Drag a window or use the arrow keys to move it.
  </div>
</template>

<style scoped>
.example {
  container-type: inline-size;
  margin: 26px 0 10px;
  overflow: hidden;
  border: 1px solid var(--rule);
  border-radius: 13px;
  background: var(--panel);
}
.hint { display: flex; gap: 9px; align-items: center; margin-bottom: 22px; font-size: .85rem; color: var(--muted); }
.stage {
  aspect-ratio: 800 / 380;
  isolation: isolate;
  position: relative;
  background-color: color-mix(in srgb, var(--bg) 91%, black);
  background-image: radial-gradient(var(--rule) .85px, transparent 1.15px),
    radial-gradient(ellipse at center, color-mix(in srgb, var(--link) 10%, transparent), transparent 80%);
  background-size: 2.5cqw 2.5cqw, 100% 100%;
  background-position: center;
}
.client {
  position: absolute;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: grab;
  background: #0d0c10;
  outline: 1px solid #626972;
  outline-offset: 0;
  border-radius: .72cqw;
  box-shadow: 0 1.3cqw 3.5cqw #0005;
  text-align: left;
  font: 400 1.72cqw/1.5 var(--mono);
  color: #e4e8eb;
}
.client[aria-pressed="true"] { outline: 1.5px solid var(--tone); }
.client:focus-visible { outline: 3px solid var(--tone); outline-offset: 3px; }
.client:active { cursor: grabbing; }
.titlebar {
  width: 100%;
  display: flex;
  align-items: center;
  gap: .9cqw;
  padding: 0 1.2cqw;
  height: 3.35cqw;
  flex: none;
  font-size: 1.42cqw;
  color: #c8cdd3;
  background: #232327;
}
.titlebar svg { height: 1.6cqw; width: 1.6cqw; }
.titlebar::after {
  margin-left: auto;
  content: "";
  height: 1cqw;
  width: 1cqw;
  border-radius: 50%;
  border: 1px solid currentColor;
  opacity: .6;
}
.client .terminal { padding: 1.6cqw 1.9cqw; }
.terminal span { color: var(--tone); }
.manual .doc-content .client img {
  display: block;
  width: 100%;
  min-height: 0;
  height: 100%;
  object-fit: cover;
  margin: 0;
  border-radius: 0;
  pointer-events: none;
}
.client:nth-child(2) img { object-fit: contain; padding: 1.5cqw; }
figcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  border-top: 1px solid var(--rule);
  padding: 10px 12px 10px 18px;
}
.example-code { font-size: .84rem; line-height: 1.7; color: var(--text); }
.example-code span { white-space: nowrap; }
.example-code b { color: var(--link); font-weight: 500; }
.example-code em { font-style: normal; color: #90511a; }
.dark .example-code em { color: #f3c17e; }
.reset { color: var(--muted); padding: 7px; border-radius: 4px; }
.reset:hover { background: var(--hover); }
.reset svg { width: 16px; height: 16px; }
@container (max-width: 610px) {
  .example-code { font-size: clamp(.66rem, 3.42cqw, .78rem); overflow-wrap: normal; }
  figcaption { padding: 9px 6px 9px 12px; }
  .reset { padding: 8px; }
}
@container (width < 540px) {
  .stage { aspect-ratio: 480 / 364; background-size: 4cqw 4cqw, 100% 100%; }
  .client { font-size: 3cqw; border-radius: 1.2cqw; }
  .titlebar { gap: 1.3cqw; height: 5.4cqw; padding-inline: 2cqw; font-size: 2.6cqw; }
  .titlebar svg { width: 2.7cqw; height: 2.7cqw; }
  .titlebar::after { width: 1.4cqw; height: 1.4cqw; }
  .client .terminal { padding: 2.3cqw 3cqw; }
  .example-code { text-wrap: balance; }
}
</style>
