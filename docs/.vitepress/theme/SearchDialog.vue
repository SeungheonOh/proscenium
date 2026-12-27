<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRouter, withBase } from "vitepress";
import { artwork, pages, type SearchEntry } from "../pages";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const labels = new Map(pages.map(item => [item.link, item.text]));
const router = useRouter();
const dialogRef = ref<HTMLDialogElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const query = ref("");
const entries = ref<SearchEntry[] | null>(null);
const loading = ref(false);
const failed = ref(false);
const results = ref<{ item: SearchEntry; snippet: string }[]>([]);
const selectedIndex = ref(0);
const active = computed(() => results.value[selectedIndex.value]);
const preview = computed(() => active.value && artwork(new URL(active.value.item.url).pathname));

function label(item: SearchEntry) {
  return labels.get(new URL(item.url).pathname) ?? item.heading;
}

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
  let start = Math.max(0, at - 48);
  const space = text.indexOf(" ", start);
  if (start && space >= 0 && space < at) start = space + 1;
  let end = Math.min(text.length, start + 140);
  const lastSpace = text.lastIndexOf(" ", end);
  if (end < text.length && lastSpace > start + 90) end = lastSpace;
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

function runSearch() {
  const q = query.value.trim().toLowerCase();
  selectedIndex.value = 0;
  const list = dialogRef.value?.querySelector(".search-list");
  if (list) list.scrollTop = 0;
  if (!q || !entries.value) {
    results.value = (entries.value ?? [])
      .filter(item => !item.url.includes("#") && new URL(item.url).pathname !== "/")
      .map(item => ({ item, snippet: item.summary ?? "" }));
    return;
  }
  const terms = q.split(/\s+/).filter(Boolean);
  const scored: { item: SearchEntry; score: number; snippet: string }[] = [];
  for (const item of entries.value) {
    const h = item.heading.toLowerCase();
    const p = item.page.toLowerCase();
    const t = item.text.toLowerCase();
    const nav = item.url.includes("#") ? "" : label(item).toLowerCase();
    const slug = new URL(item.url).pathname.split("/").pop();
    let score = 0;
    let matched = true;
    for (const term of terms) {
      let s = 0;
      if (h.includes(term)) s += h === term ? 12 : 6;
      if (p.includes(term)) s += 4;
      if (nav.includes(term) || (nav && slug === term)) s += 8;
      if (t.includes(term)) s += 1;
      if (s === 0) {
        matched = false;
        break;
      }
      score += s;
    }
    if (matched) {
      const titleMatch = terms.every(term => h.includes(term) || nav.includes(term) || slug === term);
      const snippet = titleMatch && item.summary ? item.summary : makeSnippet(item.text, terms);
      scored.push({ item, score, snippet });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  results.value = scored.slice(0, 10).map(({ item, snippet }) => ({ item, snippet }));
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
      runSearch();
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

function selectResult(index: number) {
  selectedIndex.value = index;
  nextTick(() => dialogRef.value?.querySelector(".active")?.scrollIntoView({ block: "nearest" }));
}

function onKeyDown(e: KeyboardEvent) {
  if (e.target !== inputRef.value || e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  } else if (e.key === "ArrowDown" && results.value.length > 0) {
    e.preventDefault();
    selectResult((selectedIndex.value + 1) % results.value.length);
  } else if (e.key === "ArrowUp" && results.value.length > 0) {
    e.preventDefault();
    selectResult((selectedIndex.value - 1 + results.value.length) % results.value.length);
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
        type="search" role="combobox" aria-autocomplete="list"
        :aria-expanded="!!active" :aria-controls="active ? 'matches' : undefined"
        :aria-activedescendant="active ? 'match-' + selectedIndex : undefined"
        placeholder="Search docs" aria-label="Search terms"
        autocomplete="off"
        spellcheck="false"
        class="search-input"
      />
      <button type="button" class="search-esc" aria-label="Close search" @click="emit('close')">esc</button>
    </div>

    <div class="search-body">
      <p v-if="loading && !entries" class="search-empty">Loading index…</p>
      <p v-else-if="failed" class="search-empty">Couldn’t load search. Close and reopen to retry.</p>
      <p v-else-if="!active" class="search-empty">No matching sections.</p>
      <template v-else>
        <ul id="matches" role="listbox" aria-label="Documentation" class="search-list">
          <li v-for="({ item, snippet }, idx) in results" :key="item.url" role="presentation">
            <div v-if="!query.trim() && item.chapter !== results[idx - 1]?.item.chapter" class="label">
              {{ item.chapter }}
            </div>
            <button type="button" role="option" tabindex="-1" class="search-hit"
              :id="'match-' + idx" :aria-selected="idx === selectedIndex"
              :class="{ active: idx === selectedIndex }"
              @pointermove="selectedIndex = idx" @click="go(item)">
              <span class="search-hit-title">
                <span v-if="item.heading !== item.page" class="search-hit-page">{{ item.page }}</span>
                {{ query.trim() ? item.heading : label(item) }}
              </span>
              <span v-if="snippet && query.trim()" class="search-hit-snippet">{{ snippet }}</span>
            </button>
          </li>
        </ul>
        <button class="search-preview" type="button" :aria-label="'Open ' + active.item.heading" @click="go(active.item)">
          <img :src="preview" alt="" width="180" height="120" />
          <span class="label">{{ active.item.chapter }}</span>
          <span class="preview-title">{{ active.item.heading }}</span>
          <span v-if="active.snippet" class="preview-copy">{{ active.snippet }}</span>
        </button>
      </template>
    </div>
    <div v-if="active" class="search-controls" aria-hidden="true">
      <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
      <span><kbd>↵</kbd> Open</span>
    </div>
  </dialog>
</template>

<style scoped>
.search-dialog {
  width: min(755px, 94vw);
  border-radius: 15px;
  margin: min(13vh, 120px) auto auto;
  overflow: hidden;
  box-shadow: 0 28px 110px #0005;
  background: var(--bg);
}
.search-head, .search-controls { display: flex; align-items: center; gap: 14px; padding: 0 21px; }
.search-icon, .search-esc { color: var(--muted); }
.search-input { min-width: 0; flex: 1; height: 62px; outline: none; }
.search-esc { font: .77rem var(--mono); padding: 4px 7px; }
.search-esc, kbd { border: 1px solid var(--rule); border-radius: 5px; color: var(--muted); }
.search-body { border-top: 1px solid var(--rule); display: grid; grid-template-columns: 55% 45%; }
.search-empty { grid-column: 1 / -1; padding: 18px; color: var(--muted); }
.search-list {
  height: min(56dvh, 432px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--rule) transparent;
  list-style: none;
  padding: 9px;
  margin: 0;
}
.search-list .label { margin: 18px 12px 6px; font-size: .65rem; }
.search-list li:first-child .label { margin-top: 6px; }
.search-hit {
  display: block;
  border-radius: 7px;
  width: 100%;
  padding: 10px 12px;
  line-height: 1.38;
  text-align: left;
  color: var(--text);
  overflow-wrap: anywhere;
  font-size: .92rem;
  font-weight: 500;
}
.search-hit.active { background: var(--hover); color: var(--fg); }
.search-hit-page { display: block; margin-bottom: 4px; font-size: .78rem; color: var(--muted); }
.search-hit-snippet { display: none; }
.search-preview {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: min(6dvh, 52px) 30px 12px;
  border-left: 1px solid var(--rule);
  background: var(--panel);
  text-align: left;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.search-preview:focus-visible { outline-offset: -4px; }
.search-preview img {
  height: min(16dvh, 120px);
  flex: none;
  width: 100%;
  object-fit: contain;
  margin-bottom: 28px;
}
.preview-title { font-size: 1.37rem; font-weight: 590; letter-spacing: -.04em; line-height: 1.2; margin-top: 8px; }
.preview-copy {
  font-size: .875rem;
  line-height: 1.58;
  margin-top: 11px;
  color: var(--text);
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.search-controls {
  justify-content: flex-end;
  border-top: 1px solid var(--rule);
  height: 44px;
  font-size: .75rem;
  color: var(--muted);
}
kbd { padding: 1px 5px; margin-right: 3px; }
@media (max-height: 720px) {
  .search-preview { padding-top: 24px; }
  .search-preview img { height: 13dvh; margin-bottom: 14px; }
}
@media (max-width: 660px), (max-height: 590px) {
  .search-dialog { margin-top: 5dvh; }
  .search-head { padding-inline: 16px; }
  .search-input { height: 54px; }
  .search-body { display: block; }
  .search-list { height: auto; max-height: 65dvh; }
  .search-preview, .search-controls { display: none; }
  .search-hit-snippet {
    margin-top: 5px;
    color: var(--muted);
    font-size: .8rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}
</style>
