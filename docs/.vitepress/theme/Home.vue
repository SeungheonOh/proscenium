<script setup lang="ts">
import { ref } from "vue";
import { Content } from "vitepress";
import { repo } from "../pages";
import Stack from "./Stack.vue";

const stages = [
  { id: "hypr", name: "Hypr", text: "Split the screen as windows open.",
    alt: "Hypr tiles a sunset landscape beside a terminal and a wireframe knot." },
  { id: "niri", name: "Niri", text: "Scroll through columns of windows.",
    alt: "Niri’s overview shows the same three apps in a horizontal strip." },
  { id: "deck", name: "Deck", text: "Pick a window from a hand of cards.",
    alt: "Deck fans the three windows out as cards in its switcher." },
];
const selected = ref(stages[0]);
</script>

<template>
  <section class="intro">
    <div>
      <div class="label eyebrow">Wayland compositor</div>
      <Content class="doc-content" />
    </div>
    <Stack />
  </section>

  <section class="examples" aria-labelledby="stages">
    <div>
      <h2 id="stages" class="label eyebrow">Example stages</h2>
      <div class="choices" role="group" aria-label="Preview a stage">
        <button type="button" v-for="stage in stages" :key="stage.id"
          @click="selected = stage" :aria-pressed="stage.id === selected.id">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path v-if="stage.id === 'hypr'" d="M2 4h9v16H2zM14 4h8v6h-8zM14 13h8v7h-8z"/>
            <path v-if="stage.id === 'niri'" d="M1 4h4v16H1M8 4h8v16H8zM23 4h-4v16h4"/>
            <path v-if="stage.id === 'deck'" d="M7 5h10v14H7zM4 8 1 9l2 11 3-.5M20 8l3 1-2 11-3-.5"/>
          </svg>
          <span>{{ stage.name }}<small>{{ stage.text }}</small></span>
          <span class="choice-arrow" aria-hidden="true">→</span>
        </button>
      </div>
      <a class="more" href="/getting-started/running#example-stages">Run an example <span aria-hidden="true">→</span></a>
    </div>
    <figure aria-live="polite">
      <a :href="'/images/' + selected.id + '-stage.png'" target="_blank" rel="noreferrer" class="capture">
        <img :src="'/images/' + selected.id + '-stage.png'" :alt="selected.alt" width="1440" height="810" />
      </a>
      <figcaption>
        <a :href="repo + '/blob/master/examples/' + selected.id + '.tsx'">examples/{{ selected.id }}.tsx ↗</a>
        <span>{{ stages.findIndex(s => s.id === selected.id) + 1 }} / {{ stages.length }}</span>
      </figcaption>
    </figure>
  </section>

  <footer class="home-footer">
    <a href="https://isotopy.xyz/">Isotopy ↗</a>
    <a href="/guide/architecture">Architecture</a>
    <a href="/protocol/overview">Protocol v3</a>
    <a href="/llms.txt" target="_self">llms.txt</a>
  </footer>
</template>
