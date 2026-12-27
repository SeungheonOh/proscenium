<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Content, useData, useRoute } from "vitepress";
import { sections, repo } from "../pages";
import SearchDialog from "./SearchDialog.vue";
import Home from "./Home.vue";
import PageLinks from "./PageLinks.vue";

const { page, frontmatter, isDark } = useData();
const route = useRoute();
const home = computed(() => frontmatter.value.layout === "home");
const search = ref(false);
const menu = ref<HTMLDialogElement>();
const searchKey = ref("Ctrl K");
const activeHeading = ref("");
const pages = sections.flatMap(group => group.items);
const current = computed(() => pages.findIndex(item => item.link === route.path));
const group = computed(() => sections.find(section => section.items.includes(pages[current.value])));
const nav = [
  { text: "Docs", link: "/getting-started/installation" },
  { text: "SDK", link: "/sdk/components" },
  { text: "Omarchy", link: "/omarchy/overview" },
];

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
    if (!atEnd && heading.getBoundingClientRect().top > 134) break;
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
    if (top < 0 || top + active.offsetHeight > sidebar.clientHeight) {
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
  <header class="masthead">
    <a class="brand" href="/" aria-label="Proscenium home">
      <img src="/mark.svg" width="31" height="31" alt="" />
      Proscenium
    </a>
    <nav class="primary" aria-label="Main">
      <a v-for="item in nav" :key="item.link" :href="item.link">{{ item.text }}</a>
      <a :href="repo">GitHub <span aria-hidden="true">↗</span></a>
    </nav>
    <div class="tools">
      <button class="search-trigger" type="button" aria-label="Search docs" @click="search = true">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <span>Search</span><kbd>{{ searchKey }}</kbd>
      </button>
      <button type="button" class="appearance" aria-label="Toggle light and dark theme" @click="isDark = !isDark">
        <svg class="sun" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4.5"/>
          <path d="M12 1v2.5m0 17V23M1 12h2.5m17 0H23M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>
        </svg>
        <svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/></svg>
      </button>
      <button type="button" class="menu-trigger" aria-label="Open navigation" @click="menu?.showModal()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h20M2 12h20M2 18h20"/></svg>
      </button>
    </div>
  </header>

  <dialog class="drawer" ref="menu" aria-label="Documentation menu" @click.self="menu?.close()">
    <div>
      <div class="drawer-top">
        <a href="/" @click="menu?.close()">Proscenium</a>
        <button type="button" aria-label="Close menu" @click="menu?.close()">×</button>
      </div>
      <nav aria-label="Mobile" @click="menu?.close()">
        <div v-if="page.headers?.length" class="nav-group">
          <div class="label">On this page</div>
          <a v-for="header in page.headers" :key="header.slug" :href="header.link"
            :aria-current="header.slug === activeHeading ? 'location' : undefined">
            {{ header.title }}
          </a>
        </div>
        <PageLinks />
        <a :href="repo">GitHub ↗</a>
      </nav>
    </div>
  </dialog>

  <main v-if="home" id="main" class="landing"><Home /></main>
  <main v-else id="main" class="manual">
    <nav class="sidebar" aria-label="Documentation">
      <PageLinks />
    </nav>

    <article v-if="page.isNotFound" class="doc-content">
      <div class="label">404</div>
      <h1>Page not found</h1>
      <p>Try <a href="/getting-started/installation">the guide</a> or <button class="inline" @click="search = true">search the docs</button>.</p>
    </article>
    <div v-else class="reading">
      <div class="eyebrow label">{{ group?.text }}</div>
      <Content class="doc-content" />
      <nav class="pager" aria-label="Previous and next">
        <a v-if="pages[current - 1]" :href="pages[current - 1].link">
          <span>← Previous</span>{{ pages[current - 1].text }}
        </a>
        <a v-if="pages[current + 1]" class="next" :href="pages[current + 1].link">
          <span>Next →</span>{{ pages[current + 1].text }}
        </a>
      </nav>
      <div class="sources">
        <a :href="'/' + page.relativePath" target="_self">Markdown</a>
        <a :href="repo + '/blob/master/docs/' + page.relativePath">Source ↗</a>
        <a href="/llms.txt" target="_self">llms.txt</a>
      </div>
    </div>

    <nav v-if="page.headers?.length" class="outline" aria-label="On this page">
      <div class="label">On this page</div>
      <a v-for="header in page.headers" :key="header.slug" :href="header.link"
        :aria-current="header.slug === activeHeading ? 'location' : undefined">
        {{ header.title }}
      </a>
    </nav>
  </main>
  <SearchDialog :open="search" @close="search = false" />
</template>
