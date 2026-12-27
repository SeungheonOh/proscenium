import type { Theme } from "vitepress";
import Layout from "./Layout.vue";
import StageGallery from "./StageGallery.vue";
import WindowExample from "./WindowExample.vue";
import "./custom.css";

export default {
  Layout,
  enhanceApp({ app }) {
    app.component("StageGallery", StageGallery);
    app.component("WindowExample", WindowExample);
  },
} satisfies Theme;
