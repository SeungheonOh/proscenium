<script setup lang="ts">
import { useRoute } from "vitepress";
import { sections } from "../pages";

const route = useRoute();
</script>

<template>
  <div v-for="section in sections" :key="section.text" class="nav-group">
    <div class="label">{{ section.text }}</div>
    <a v-for="item in section.items" :key="item.link" :href="item.link"
      :aria-current="item.link === route.path ? 'page' : undefined">
      {{ item.text }}
    </a>
  </div>
</template>
