<script setup lang="ts">
import { useData, useRoute } from "vitepress";
import { sections } from "../pages";

defineProps<{ activeHeading: string }>();
const route = useRoute();
const { page } = useData();
</script>

<template>
  <details v-for="(section, i) in sections" :key="section.text"
    class="nav-group" :open="section.items.some(item => item.link === route.path) || (i === 0 && route.path === '/')">
    <summary>
      <svg aria-hidden="true" viewBox="0 0 24 24"><path :d="section.icon"/></svg>
      {{ section.text }}
      <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m6 4 4 4-4 4"/></svg>
    </summary>
    <template v-for="item in section.items" :key="item.link">
      <a :href="item.link" :aria-current="item.link === route.path ? 'page' : undefined">
        {{ item.text }}
      </a>
      <div v-if="item.link === route.path && page.headers?.length" class="outline" role="group" aria-label="On this page">
        <a v-for="header in page.headers" :key="header.slug" :href="header.link"
          :aria-current="header.slug === activeHeading ? 'location' : undefined">
          {{ header.title }}
        </a>
      </div>
    </template>
  </details>
</template>
