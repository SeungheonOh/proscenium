<script setup lang="ts">
import { computed, ref } from "vue";
import { dwindle, grid, masterStack } from "../../../sdk/src/layouts";

const layouts = { dwindle, masterStack, grid };
const active = ref<keyof typeof layouts>("dwindle");
const count = ref(4);
const area = { x: 0, y: 0, width: 800, height: 420 };
const tiles = computed(() => {
  const ids = Array.from({ length: count.value }, (_, i) => i);
  return layouts[active.value](ids, area, { gap: 8, outer: 8 });
});
</script>

<template>
  <figure data-demo class="layout-demo" aria-label="Compare window layouts">
    <div class="controls">
      <div class="layouts" role="group" aria-label="Layout">
        <button v-for="(_, name) in layouts" :key="name" type="button" :aria-pressed="name === active"
          @click="active = name">{{ name }}</button>
      </div>
      <div class="count">
        <button type="button" aria-label="Remove a window" @click="count--" :disabled="count === 1">−</button>
        <output aria-label="Windows">{{ count }}</output>
        <button type="button" aria-label="Add a window" @click="count++" :disabled="count === 6">+</button>
      </div>
    </div>
    <div class="tiles">
      <div v-for="tile in tiles" :key="tile.key" class="tile" :style="{
        left: tile.x / area.width * 100 + '%', top: tile.y / area.height * 100 + '%',
        width: tile.width / area.width * 100 + '%', height: tile.height / area.height * 100 + '%',
      }">
        <span>{{ Math.round(tile.width) }} × {{ Math.round(tile.height) }}</span>
      </div>
    </div>
    <figcaption><code class="example-code">{{ active }}(ids, area, { gap: 8, outer: 8 })</code></figcaption>
  </figure>
</template>

<style scoped>
.layout-demo {
  background: var(--panel);
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--rule);
  margin-bottom: 30px;
  container-type: inline-size;
}
.controls, .layouts, .count {
  display: flex;
  align-items: center;
  gap: 4px;
}
.controls {
  padding: 9px;
  justify-content: space-between;
  font: 450 .83rem var(--mono);
}
.controls button { padding: 9px 14px; border-radius: 7px; color: var(--muted); }
.controls button:is(:hover, [aria-pressed="true"]):enabled { background: var(--hover); color: var(--fg); }
.controls button[aria-pressed="true"]:enabled { color: var(--link); }
.count { margin-right: 6px; font-size: .9rem; }
.count button { font: 400 1.15rem/1 var(--mono); padding-inline: 10px; }
.count output { min-width: 2ch; text-align: center; }
.count button:disabled { opacity: .38; cursor: default; }
.tiles {
  aspect-ratio: 800 / 420;
  background: #0c0c0f;
  position: relative;
}
.tile {
  position: absolute;
  display: grid;
  place-items: center;
  transition: left .4s, top .4s, width .4s, height .4s;
  transition-timing-function: cubic-bezier(.23,.84,.21,1);
  color: white;
  border-radius: .9cqw;
  overflow: hidden;
}
.tile::before {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(140deg, #ffe2bc18, #0004);
  border-radius: inherit;
  border: 1px solid #fff2;
}
.tile:nth-child(1) { background: #623252 url("/images/ridge.png") center / cover; }
.tile:nth-child(2) { background: #0b0a10 url("/images/frames.webp") center / auto 95% no-repeat; }
.tile:nth-child(3) { background: #14131a url("/images/knot.png") center / cover; }
.tile:nth-child(4) { background: #a13a59; }
.tile:nth-child(5) { background: #733a7e; }
.tile:nth-child(6) { background: #284582; }
.tile span {
  position: relative;
  background: #12111ad9;
  padding: .28em .6em;
  border-radius: .45em;
  font: 450 clamp(8px, 1.7cqw, 14px)/1.4 var(--mono);
  text-align: center;
}
figcaption { padding: 12px 19px; overflow-wrap: anywhere; font-size: .86rem; }
@container (width < 530px) {
  .controls { flex-wrap: wrap; font-size: clamp(10px, 3.25cqw, 13px); padding: 5px; }
  .controls button { padding: 10px 1.4cqw; }
  .count { font-size: .8rem; margin: 0; }
  .count button { font-size: .95rem; }
  .count output { min-width: 1ch; }
  .tile span { font-size: clamp(7px, 2cqw, 10px); padding-inline: 2px; }
  figcaption { font-size: .76rem; padding: 10px; }
}
</style>
