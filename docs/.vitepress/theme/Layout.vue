<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Content, useData, useRoute } from "vitepress";
import { artwork, pages, sections, repo } from "../pages";
import SearchDialog from "./SearchDialog.vue";
import Frames from "./Frames.vue";
import PageLinks from "./PageLinks.vue";

const { page, isDark } = useData();
const route = useRoute();
const home = computed(() => page.value.frontmatter.layout === "home");
const search = ref(false);
const menu = ref<HTMLDialogElement>();
const searchKey = ref("Ctrl K");
const activeHeading = ref("");
const examples = computed(() => activeHeading.value === "example-stages");
const chapter = computed(() => sections.find(group => route.path.startsWith("/" + group.id + "/")));
const current = computed(() => pages.findIndex(item => item.link === route.path));
const previous = computed(() => pages[current.value - 1]);
const next = computed(() => pages[current.value + 1]);

function onNavClick(event: MouseEvent) {
  if ((event.target as Element).closest("a")) menu.value?.close();
}

function onKey(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    menu.value?.close();
    search.value = !search.value;
  }
}

let headings: HTMLElement[] = [];
function updateSection() {
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  let id = "";
  for (const heading of headings) {
    if (!atEnd && heading.getBoundingClientRect().top > 100) break;
    id = heading.id;
  }
  activeHeading.value = id;
}

async function onPage() {
  menu.value?.close();
  if (menu.value) menu.value.scrollTop = 0;
  await nextTick();
  headings = Array.from(document.querySelectorAll<HTMLElement>(".doc-content h2"));
  updateSection();
  const sidebar = document.querySelector<HTMLElement>(".sidebar");
  const active = sidebar?.querySelector<HTMLElement>("a[aria-current]");
  if (sidebar && active) {
    const top = active.offsetTop - sidebar.scrollTop;
    if (current.value === 0) sidebar.scrollTop = 0;
    else if (top < 0 || top + active.offsetHeight > sidebar.clientHeight) {
      sidebar.scrollTop = active.offsetTop - sidebar.clientHeight / 2;
    }
  }
}

watch(() => route.path, onPage);
onMounted(() => {
  if (/Mac|iPhone|iPad/.test(navigator.platform)) searchKey.value = "⌘ K";
  window.addEventListener("keydown", onKey);
  window.addEventListener("scroll", updateSection, { passive: true });
  onPage();
});
onUnmounted(() => {
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("scroll", updateSection);
});
</script>

<template>
  <a href="#main" class="skip">Skip to content</a>
  <div :class="home ? 'landing' : 'guide'">
    <header class="mast">
      <div class="mast-inner">
        <a class="brand" href="/" aria-label="Proscenium home">
          <img src="/mark.svg" width="38" height="36" alt="" />
          <span v-if="!home">Proscenium</span>
        </a>
        <nav class="primary" aria-label="Main">
          <a href="/getting-started/overview" :class="{ current: chapter && chapter.id !== 'sdk' && !examples }">Docs</a>
          <a href="/getting-started/running#example-stages" :class="{ current: examples }">Examples</a>
          <a href="/sdk/components" :class="{ current: chapter?.id === 'sdk' }">SDK</a>
        </nav>
        <div class="actions">
          <button class="search-trigger" type="button" aria-label="Search docs" @click="search = true">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5.5 5.5"/></svg>
            <template v-if="!home"><span>Search</span><kbd>{{ searchKey }}</kbd></template>
          </button>
          <button v-if="!home" type="button" class="appearance" aria-label="Toggle light and dark theme" @click="isDark = !isDark">
            <svg class="sun" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4.5"/>
              <path d="M12 1v2.5m0 17V23M1 12h2.5m17 0H23M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>
            </svg>
            <svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/></svg>
          </button>
          <a class="github" :href="repo">GitHub
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 12.5l9-9m-8 0h8v8"/></svg>
          </a>
          <button type="button" class="menu-trigger" aria-label="Open navigation" @click="menu?.showModal()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8h20M2 16h20"/></svg>
          </button>
        </div>
      </div>
    </header>

    <main v-if="home" id="main" class="cover">
      <Frames />
      <Content class="doc-content" />
    </main>
    <div v-else class="manual" :data-section="chapter?.id">
      <nav class="sidebar" aria-label="Documentation">
        <PageLinks :active-heading="activeHeading" />
      </nav>
      <main id="main" class="reading">
        <article v-if="page.isNotFound" class="doc-content">
          <div class="label">404</div>
          <h1>Page not found</h1>
          <p>Try <a href="/getting-started/overview">the guide</a> or <button class="inline" @click="search = true">search the docs</button>.</p>
        </article>
        <template v-else>
          <div v-if="chapter" class="chapter">
            <img :key="route.path" :src="artwork(route.path)" width="672" height="448" alt="" />
            <div class="label">{{ chapter.text }}</div>
          </div>
          <Content class="doc-content" />
          <nav class="pager" aria-label="Previous and next">
            <a v-if="previous" :href="previous.link" rel="prev">
              <img :src="artwork(previous.link)" alt="" width="84" height="56" loading="lazy" />
              <div><span>← Previous</span>{{ previous.text }}</div>
            </a>
            <a v-if="next" class="next" :href="next.link" rel="next">
              <div><span>Next →</span>{{ next.text }}</div>
              <img :src="artwork(next.link)" alt="" width="84" height="56" loading="lazy" />
            </a>
          </nav>
          <footer class="sources">
            <a :href="repo + '/blob/master/docs/' + page.relativePath">View source ↗</a>
            <a :href="'/' + page.relativePath" target="_self">Markdown</a>
            <a href="/llms.txt" target="_self">llms.txt</a>
          </footer>
        </template>
      </main>
    </div>
  </div>

  <dialog class="drawer" ref="menu" aria-label="Documentation menu" @click.self="menu?.close()">
    <div>
      <div class="drawer-top">
        <a href="/" @click="menu?.close()">Proscenium</a>
        <button type="button" aria-label="Close menu" @click="menu?.close()">×</button>
      </div>
      <nav aria-label="Mobile" @click="onNavClick">
        <PageLinks :active-heading="activeHeading" />
        <a :href="repo">GitHub ↗</a>
      </nav>
    </div>
  </dialog>

  <SearchDialog :open="search" @close="search = false" />
</template>
