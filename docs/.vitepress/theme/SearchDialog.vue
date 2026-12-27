<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { useRouter, withBase } from "vitepress";
import type { SearchEntry } from "../pages";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const router = useRouter();
const dialogRef = ref<HTMLDialogElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const query = ref("");
const entries = ref<SearchEntry[] | null>(null);
const loading = ref(false);
const failed = ref(false);
const results = ref<{ item: SearchEntry; snippet: string }[]>([]);
const selectedIndex = ref(0);

async function ensureIndex() {
  if (entries.value || loading.value) return;
  loading.value = true;
  failed.value = false;
  try {
    const res = await fetch(withBase("/search.json"));
    if (!res.ok) throw new Error("Index unavailable");
    entries.value = await res.json();
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

function makeSnippet(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (at === -1 || idx < at)) at = idx;
  }
  const start = Math.max(0, (at < 0 ? 0 : at) - 48);
  const end = Math.min(text.length, start + 140);
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

function runSearch() {
  const q = query.value.trim().toLowerCase();
  if (!q || !entries.value) {
    results.value = [];
    selectedIndex.value = 0;
    return;
  }
  const terms = q.split(/\s+/).filter(Boolean);
  const scored: { item: SearchEntry; score: number; snippet: string }[] = [];
  for (const item of entries.value) {
    const h = item.heading.toLowerCase();
    const p = item.page.toLowerCase();
    const t = item.text.toLowerCase();
    let score = 0;
    let matched = true;
    for (const term of terms) {
      let s = 0;
      if (h.includes(term)) s += h === term ? 12 : 6;
      if (p.includes(term)) s += 4;
      if (t.includes(term)) s += 1;
      if (s === 0) {
        matched = false;
        break;
      }
      score += s;
    }
    if (matched) scored.push({ item, score, snippet: makeSnippet(item.text, terms) });
  }
  scored.sort((a, b) => b.score - a.score);
  results.value = scored.slice(0, 10).map(({ item, snippet }) => ({ item, snippet }));
  selectedIndex.value = 0;
}

watch(query, runSearch);
watch(entries, runSearch);

watch(
  () => props.open,
  async (isOpen) => {
    const el = dialogRef.value;
    if (!el) return;
    if (isOpen) {
      if (!el.open) el.showModal();
      void ensureIndex();
      await nextTick();
      inputRef.value?.focus();
    } else {
      if (el.open) el.close();
      query.value = "";
    }
  },
);

function go(item: SearchEntry) {
  const { pathname, hash } = new URL(item.url);
  emit("close");
  void router.go(pathname + hash);
}

watch(selectedIndex, async () => {
  await nextTick();
  dialogRef.value?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
});

function onKeyDown(e: KeyboardEvent) {
  if (e.target !== inputRef.value || e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  } else if (e.key === "ArrowDown" && results.value.length > 0) {
    e.preventDefault();
    selectedIndex.value = (selectedIndex.value + 1) % results.value.length;
  } else if (e.key === "ArrowUp" && results.value.length > 0) {
    e.preventDefault();
    selectedIndex.value = (selectedIndex.value - 1 + results.value.length) % results.value.length;
  } else if (e.key === "Enter" && results.value[selectedIndex.value]) {
    e.preventDefault();
    go(results.value[selectedIndex.value].item);
  }
}

function onDialogClick(e: MouseEvent) {
  if (e.target === dialogRef.value) emit("close");
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="search-dialog"
    aria-label="Search documentation"
    @close="emit('close')"
    @click="onDialogClick"
    @keydown="onKeyDown"
  >
    <div class="search-head">
      <svg viewBox="0 0 16 16" aria-hidden="true" class="search-icon">
        <circle cx="7" cy="7" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path d="m10.5 10.5 3.25 3.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
      <input
        ref="inputRef"
        v-model="query"
        type="search"
        placeholder="Search docs" aria-label="Search terms"
        autocomplete="off"
        spellcheck="false"
        class="search-input"
      />
      <button type="button" class="search-esc" aria-label="Close search" @click="emit('close')">esc</button>
    </div>

    <div v-if="query.trim()" class="search-body">
      <p v-if="loading && !entries" class="search-empty">Loading index…</p>
      <p v-else-if="failed" class="search-empty">Couldn’t load search. Close and reopen to retry.</p>
      <p v-else-if="results.length === 0" class="search-empty">No matching sections.</p>
      <ul v-else class="search-list">
        <li v-for="({ item, snippet }, idx) in results" :key="item.url">
          <button
            type="button"
            class="search-hit"
            :class="{ active: idx === selectedIndex }"
            @mouseenter="selectedIndex = idx"
            @click="go(item)"
          >
            <div class="search-hit-title">
              <span class="search-hit-page">{{ item.page }}</span>
              <span v-if="item.heading !== item.page" class="search-hit-sep"> / </span>
              <span v-if="item.heading !== item.page" class="search-hit-heading">{{ item.heading }}</span>
            </div>
            <div v-if="snippet" class="search-hit-snippet">{{ snippet }}</div>
          </button>
        </li>
      </ul>
    </div>
  </dialog>
</template>
