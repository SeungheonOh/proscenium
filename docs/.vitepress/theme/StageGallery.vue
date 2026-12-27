<script setup lang="ts">
import { ref } from "vue";
import { repo } from "../pages";

const stages = [
  { id: "hypr", name: "Hypr", alt: "Hypr tiles a landscape, a terminal and a wireframe knot." },
  { id: "niri", name: "Niri", alt: "Niri’s overview arranges the three apps in a horizontal strip." },
  { id: "deck", name: "Deck", alt: "Deck fans the three windows out as cards in its switcher." },
];
const selected = ref(stages[0]);
</script>

<template>
  <figure data-demo>
    <figcaption>
      <div class="choices" role="group" aria-label="Show example">
        <button type="button" v-for="item in stages" :key="item.id"
          @click="selected = item" :aria-pressed="item.id === selected.id">
          {{ item.name }}
        </button>
      </div>
      <a :href="repo + '/blob/master/examples/' + selected.id + '.tsx'">{{ selected.id }}.tsx ↗</a>
    </figcaption>
    <a :href="'/images/' + selected.id + '-stage.png'" target="_blank" rel="noreferrer" aria-live="polite">
      <img :src="'/images/' + selected.id + '-stage.png'" :alt="selected.alt" width="1440" height="810" />
    </a>
  </figure>
</template>

<style scoped>
figcaption { display: flex; align-items: center; justify-content: space-between; font-size: .9rem; }
figcaption a { font: .8rem var(--mono); }
.choices { display: flex; gap: 20px; }
button { color: var(--muted); border-bottom: 1px solid transparent; padding: 4px 0; }
button[aria-pressed="true"] { color: var(--fg); border-color: var(--link); }
figure img { height: auto; margin-top: 14px; cursor: zoom-in; }
</style>
