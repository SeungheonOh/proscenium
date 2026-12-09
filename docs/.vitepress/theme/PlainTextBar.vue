<script setup lang="ts">
import { computed } from "vue";
import { useData, withBase } from "vitepress";

const { page } = useData();
const mdHref = computed(() => withBase(`/${page.value.relativePath}`));
const llmsHref = withBase("/llms.txt");
const llmsFullHref = withBase("/llms-full.txt");
</script>

<template>
  <div class="plain-text-bar" aria-label="Plain text versions">
    <a :href="mdHref" target="_self">View as Markdown</a>
    <span aria-hidden="true">·</span>
    <a :href="llmsHref" target="_self">llms.txt</a>
    <span aria-hidden="true">·</span>
    <a :href="llmsFullHref" target="_self">llms-full.txt</a>
  </div>
</template>
