<script setup lang="ts">
import { nextTick, ref } from "vue";

// Mirror the two outcomes of the ask example without running a shell.
const answer = ref<string | null>(null);
const first = ref<HTMLButtonElement>();
const again = ref<HTMLButtonElement>();

async function respond(value: string | null) {
  answer.value = value;
  await nextTick();
  (value === null ? first : again).value?.focus({ preventScroll: true });
}
</script>

<template>
  <figure class="ask" aria-label="Interactive preview of the ask command">
    <div data-demo class="desktop">
      <svg class="wallpaper" viewBox="0 0 800 240" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="ribbons">
            <stop stop-color="#ff8643"/><stop offset=".25" stop-color="#fd3863"/>
            <stop offset=".65" stop-color="#ec4faf"/><stop offset="1" stop-color="#9066fa"/>
          </linearGradient>
        </defs>
        <g stroke="url(#ribbons)">
          <path v-for="i in 48" :key="i"
            :d="`M-5 ${10 + i * 4} C150 ${460 - 8 * i} 230 ${-150 + 7 * i} 425 140 S690 ${i * 9 - 250} 805 ${190 - 3 * i}`"
            :opacity=".16 + .5 * Math.sin(i / 48 * Math.PI)" />
        </g>
      </svg>
      <div v-if="answer === null" class="prompt" role="group" aria-labelledby="ask-title"
        @keydown.esc.prevent="respond('')">
        <div class="chrome">
          Question
          <button type="button" aria-label="Dismiss question" @click="respond('')">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>
          </button>
        </div>
        <div id="ask-title">Which tests?</div>
        <div class="options">
          <button type="button" ref="first" @click="respond('Unit')">Unit</button>
          <button type="button" @click="respond('All')">All</button>
        </div>
      </div>
      <button v-else type="button" ref="again" class="again" @click="respond(null)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>
        Ask again
      </button>
    </div>
    <slot />
    <output data-demo aria-live="polite">
      <span v-if="answer === null" class="waiting">Waiting for a choice…</span>
      <template v-else>
        <span>{{ answer || "Dismissed" }}</span>
        <span>exit {{ answer ? 0 : 1 }}</span>
      </template>
    </output>
  </figure>
</template>

<style scoped>
.ask {
  margin-block: 26px;
  background: var(--panel);
  border: 1px solid var(--rule);
  border-radius: 12px;
  overflow: hidden;
}
.desktop {
  display: grid;
  place-items: center;
  position: relative;
  isolation: isolate;
  height: 248px;
  background: radial-gradient(ellipse at 15% 60%, #421827, transparent 60%),
              radial-gradient(ellipse at 95% 26%, #2d1340, transparent 60%), #100e16;
  color: #f4f1f6;
  font-size: .92rem;
}
.wallpaper { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; stroke-width: 1; }
.prompt, .again {
  border-radius: 12px;
  border: 1px solid #ffffff26;
  background: #19181e;
  box-shadow: 0 12px 48px #0b061599;
}
.prompt { width: min(340px, 86%); }
.chrome, .options, .again { display: flex; align-items: center; }
.chrome {
  font-size: .8rem;
  padding: 4px 8px 4px 17px;
  justify-content: space-between;
  border-bottom: 1px solid #ffffff14;
  color: #cfccd7;
}
.chrome svg { width: 16px; height: 16px; }
#ask-title { padding: 14px 18px; font-size: 1.15rem; font-weight: 550; letter-spacing: -.03em; }
.options { gap: 10px; justify-content: flex-end; padding: 0 15px 15px; }
.options button, .chrome button { border-radius: 6px; padding: 7px; }
.options button { padding: 5px 18px; min-width: 66px; font-weight: 550; }
.desktop button:hover { background-color: #343039; color: white; }
.options button:last-child { background: var(--tone); color: #260f18; }
.options button:last-child:hover { background: #ffacc8; }
.again { gap: 9px; padding: 8px 17px; }
.again svg { height: 16px; }
.manual .ask :deep(div[class*="language-"]) { margin: 0; border: 0; border-radius: 0; }
.manual .ask :deep(pre) { padding-bottom: 8px; }
.ask output {
  display: flex;
  justify-content: space-between;
  font: 400 .83rem/1.5 var(--mono);
  color: var(--muted);
  padding: 0 20px 16px;
}
.ask output span:first-child:not(.waiting) { color: var(--fg); }
@media (max-width: 660px) {
  .desktop { height: 205px; }
  .ask output { padding: 0 14px 14px; font-size: .76rem; }
}
</style>
