<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Content, useData, useRoute, withBase } from "vitepress";
import SearchDialog from "./SearchDialog.vue";

interface SidebarItem {
  text: string;
  link: string;
}

interface SidebarGroup {
  text: string;
  items: SidebarItem[];
}

const { page, site, theme } = useData();
const route = useRoute();

const searchOpen = ref(false);
const mobileMenuOpen = ref(false);
const isDark = ref(false);

const groups = computed<SidebarGroup[]>(() => (theme.value.sidebar ?? []) as SidebarGroup[]);
const flatItems = computed<SidebarItem[]>(() => groups.value.flatMap((g) => g.items));

function normalize(p: string): string {
  const clean = p.replace(/\.html$/, "").replace(/\/index$/, "/");
  return clean === "" ? "/" : clean;
}

const currentPath = computed(() => normalize(route.path.replace(site.value.base.replace(/\/$/, ""), "") || "/"));

function isActive(link: string): boolean {
  return normalize(link) === currentPath.value;
}

const pager = computed(() => {
  const list = flatItems.value;
  const idx = list.findIndex((item) => isActive(item.link));
  return {
    prev: idx > 0 ? list[idx - 1] : null,
    next: idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null,
  };
});

const mdHref = computed(() => withBase(`/${page.value.relativePath}`));
const llmsHref = withBase("/llms.txt");

function applyTheme(dark: boolean) {
  isDark.value = dark;
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem("proscenium-theme", dark ? "dark" : "light");
  } catch {
    // ignore storage failures
  }
}

function toggleTheme() {
  applyTheme(!isDark.value);
}

function onGlobalKey(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchOpen.value = !searchOpen.value;
  }
}

watch(
  () => route.path,
  () => {
    mobileMenuOpen.value = false;
  },
);

onMounted(() => {
  let dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  try {
    const saved = localStorage.getItem("proscenium-theme");
    if (saved === "dark" || saved === "light") dark = saved === "dark";
  } catch {
    // ignore
  }
  isDark.value = dark;
  document.documentElement.classList.toggle("dark", dark);
  window.addEventListener("keydown", onGlobalKey);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKey);
});
</script>

<template>
  <div class="shell">
    <header class="mobile-bar">
      <button type="button" class="mobile-btn" aria-label="Menu" @click="mobileMenuOpen = !mobileMenuOpen">
        Menu
      </button>
      <a :href="withBase('/')" class="wordmark">Proscenium</a>
      <button type="button" class="mobile-btn" aria-label="Search" @click="searchOpen = true">
        Search
      </button>
    </header>

    <div v-if="mobileMenuOpen" class="mobile-backdrop" @click="mobileMenuOpen = false" />

    <aside class="sidebar" :class="{ open: mobileMenuOpen }">
      <div class="sidebar-top">
        <a :href="withBase('/')" class="wordmark">Proscenium</a>
        <button type="button" class="search-trigger" @click="searchOpen = true">
          <svg viewBox="0 0 16 16" aria-hidden="true" class="nav-search-icon">
            <circle cx="7" cy="7" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
            <path d="m10.5 10.5 3.25 3.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          </svg>
          <span>Search</span>
          <kbd>⌘K</kbd>
        </button>
      </div>

      <nav class="sidebar-nav" aria-label="Documentation">
        <div v-for="(group, i) in groups" :key="group.text" class="nav-group">
          <div v-if="i > 0" class="nav-group-label">{{ group.text }}</div>
          <ul>
            <li v-for="item in group.items" :key="item.link">
              <a :href="withBase(item.link)" :class="{ active: isActive(item.link) }">{{ item.text }}</a>
            </li>
          </ul>
        </div>
      </nav>

      <div class="sidebar-meta">
        <a :href="mdHref" target="_self">Markdown</a>
        <span aria-hidden="true">·</span>
        <a :href="llmsHref" target="_self">llms.txt</a>
        <span aria-hidden="true">·</span>
        <a href="https://github.com/SeungheonOh/proscenium" target="_blank" rel="noreferrer">GitHub</a>
        <span aria-hidden="true">·</span>
        <button type="button" class="theme-toggle" @click="toggleTheme">
          {{ isDark ? "Light" : "Dark" }}
        </button>
      </div>
    </aside>

    <main class="main">
      <article v-if="page.isNotFound" class="doc-content">
        <h1>Page not found</h1>
        <p><a :href="withBase('/')">Return to Proscenium docs</a>.</p>
      </article>
      <article v-else class="doc-content">
        <Content />
      </article>

      <footer v-if="!page.isNotFound" class="doc-footer">
        <div class="pager">
          <a v-if="pager.prev" :href="withBase(pager.prev.link)" class="pager-prev">
            ← {{ pager.prev.text }}
          </a>
          <span v-else />
          <a v-if="pager.next" :href="withBase(pager.next.link)" class="pager-next">
            {{ pager.next.text }} →
          </a>
        </div>
        <div class="colophon">BSD 3-Clause License · Copyright © 2026 Seungheon Oh</div>
      </footer>
    </main>

    <SearchDialog :open="searchOpen" @close="searchOpen = false" />
  </div>
</template>
