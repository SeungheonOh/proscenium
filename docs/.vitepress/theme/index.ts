import type { Theme } from "vitepress";
import AskExample from "./AskExample.vue";
import Layout from "./Layout.vue";
import LayoutExample from "./LayoutExample.vue";
import ShaderExample from "./ShaderExample.vue";
import SpringExample from "./SpringExample.vue";
import StageGallery from "./StageGallery.vue";
import WindowExample from "./WindowExample.vue";
import "./custom.css";
import "./cover.css";
import "./code.css";

export default {
  Layout,
  enhanceApp({ app }) {
    app.component("AskExample", AskExample);
    app.component("LayoutExample", LayoutExample);
    app.component("ShaderExample", ShaderExample);
    app.component("SpringExample", SpringExample);
    app.component("StageGallery", StageGallery);
    app.component("WindowExample", WindowExample);
  },
} satisfies Theme;
