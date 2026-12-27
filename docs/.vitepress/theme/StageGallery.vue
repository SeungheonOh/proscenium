<script setup lang="ts">
import { computed, ref } from "vue";

const { offsets = false } = defineProps<{ offsets?: boolean }>();
const stages = offsets ? [
  { id: "offset-48", name: "offset = 48", image: "offset-48-stage", icon: "M3 4h13v11H3z M8 15v5h13V9h-5", alt: "Two terminals overlap. The second one shows hello." },
  { id: "offset-480", name: "offset = 480", image: "offset-480-stage", icon: "M2 5h8v13H2z M14 6h8v13h-8z", alt: "The second terminal moved to the right. Its output still reads hello." },
] : [
  { id: "hypr", name: "Hypr", image: "hypr-stage", icon: "M2 4h20v16H2z M12 4v16 M12 12h10", alt: "Hypr tiles a landscape, a terminal and a wireframe knot." },
  { id: "niri", name: "Niri", image: "niri-stage", icon: "M1 6h4v12H1 M8 5h8v14H8z M23 6h-4v12h4", alt: "Niri’s overview arranges the three apps in a horizontal strip." },
  { id: "deck", name: "Deck", image: "deck-stage", icon: "M6 7h12v13H6z M6 9l-5 2 4 9 M18 9l5 2-4 9 M9 4h6", alt: "Deck fans the three windows out as cards in its switcher." },
  { id: "canvas", name: "Canvas", image: "canvas-stage", icon: "M3 3h7v7H3z M14 13h7v7h-7z M3 15v5h6 M16 3h5v5", alt: "Canvas shows a landscape and a minimap of the surrounding windows." },
  { id: "omarchy", name: "Omarchy", image: "omarchy-desktop", icon: "M2 6h20v14H2z M2 3h20 M10 6v14", alt: "Omarchy places a terminal and a code editor side by side below the bar." },
];
const index = ref(offsets ? 1 : 0);
const selected = computed(() => stages[index.value]);
const src = computed(() => "/images/" + selected.value.image + ".png");
const viewer = ref<HTMLDialogElement>();

function step(delta: number) {
  index.value = (index.value + stages.length + delta) % stages.length;
}
</script>

<template>
  <figure class="gallery" :class="{ offsets }">
    <div class="choices" role="group" aria-label="Show example" data-demo>
      <button type="button" v-for="(item, i) in stages" :key="item.id"
        @click="index = i" :aria-pressed="i === index">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="item.icon"/></svg>
        {{ item.name }}
      </button>
    </div>
    <button type="button" class="shot" :aria-label="'Enlarge ' + selected.name + ' screenshot'"
      @click="viewer?.showModal()" data-demo>
      <img :key="src" :src="src" :alt="selected.alt" :width="offsets ? 1004 : 1440" :height="offsets ? 432 : 810" />
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10V3h7m4 0h7v7m0 4v7h-7m-4 0H3v-7"/></svg>
    </button>
    <figcaption v-if="!offsets" aria-live="polite">
      <slot :stage="selected.id" />
    </figcaption>
    <dialog ref="viewer" class="viewer" aria-label="Example screenshots" data-demo
      @click.self="viewer?.close()" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
      <img :src="src" :alt="selected.alt" @click="viewer?.close()" />
      <div class="viewer-actions">
        <button type="button" aria-label="Previous example" @click="step(-1)">←</button>
        <span aria-live="polite">{{ selected.name }}</span>
        <button type="button" aria-label="Next example" @click="step(1)">→</button>
        <button type="button" aria-label="Close viewer" @click="viewer?.close()">×</button>
      </div>
    </dialog>
  </figure>
</template>

<style scoped>
.gallery {
  margin: 24px 0 22px;
  border: 1px solid var(--rule);
  border-radius: 13px;
  background: var(--panel);
  overflow: hidden;
}
.choices {
  display: flex;
  gap: 6px;
  padding: 7px;
  font-size: .89rem;
}
.choices button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  flex: 1;
  padding: 9px 0;
  border-radius: 7px;
  font-weight: 550;
  color: var(--muted);
}
.choices button:hover { color: var(--fg); }
.choices button[aria-pressed="true"] { color: var(--fg); background: var(--hover); box-shadow: inset 0 0 0 1px var(--rule); }
.choices button[aria-pressed="true"] svg { color: var(--link); }
.offsets .choices { font: .83rem var(--mono); }
.shot { display: block; width: 100%; cursor: zoom-in; position: relative; padding: 0 7px; }
.shot:focus-visible { outline-offset: -5px; }
.shot svg {
  position: absolute;
  right: 20px;
  bottom: 13px;
  width: 34px;
  height: 34px;
  padding: 8px;
  background: #111a;
  border-radius: 7px;
  color: #fff;
  opacity: 0;
  transition: opacity .2s;
}
.shot:is(:hover,:focus-visible) svg { opacity: 1; }
.gallery .shot img, .gallery .viewer img { height: auto; margin: 0; }
.offsets .shot { padding-bottom: 7px; }
figcaption { font-size: .93rem; }
.gallery figcaption :deep(p) { margin: 0; padding: 16px 18px; }
.gallery figcaption :deep(a) { float: right; margin-left: 1em; font: .8rem/2 var(--mono); }
.viewer {
  margin: auto;
  background: transparent;
  border: 0;
  max-height: 100dvh;
  max-width: 100vw;
  width: 100vw;
  padding: 3dvh 2vw;
}
.viewer::backdrop { background: #060609ee; backdrop-filter: blur(14px); }
.gallery .viewer img {
  margin-inline: auto;
  width: auto;
  max-width: 100%;
  max-height: calc(94dvh - 64px);
  cursor: zoom-out;
}
.viewer-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 16px;
  margin-top: 12px;
  color: white;
}
.viewer-actions button { font: 400 22px var(--mono); width: 42px; height: 42px; border-radius: 8px; }
.viewer-actions button:hover { background: #ffffff17; color: white; }
.viewer-actions button:last-child { position: absolute; right: 3vw; }
@media (max-width: 660px) {
  .choices { gap: 1px; font-size: .76rem; padding: 4px; }
  .choices button { flex-direction: column; gap: 3px; padding: 6px 0; }
  .shot { padding-inline: 4px; }
  .gallery figcaption :deep(p) { padding: 12px 14px; }
  .gallery figcaption :deep(a) { display: block; float: none; margin: 0 0 5px; }
}
</style>
