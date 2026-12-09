import { defineConfig } from "vitepress";
import { emitPlainTextDocs } from "./plainText";

export default defineConfig({
  title: "Proscenium",
  description: "A Wayland compositor whose scene graph is a React program.",
  base: "/proscenium/",
  cleanUrls: true,
  ignoreDeadLinks: true,

  markdown: {
    config(md) {
      const defaultCodeInline = md.renderer.rules.code_inline!;
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        tokens[idx].attrSet("v-pre", "");
        return defaultCodeInline(tokens, idx, options, env, self);
      };
    },
  },

  buildEnd: emitPlainTextDocs,

  themeConfig: {
    outline: [2, 3],

    search: {
      provider: "local",
    },

    editLink: {
      pattern: "https://github.com/SeungheonOh/proscenium/edit/master/docs/:path",
      text: "Edit this page on GitHub",
    },

    socialLinks: [
      { icon: "github", link: "https://github.com/SeungheonOh/proscenium" },
    ],

    nav: [
      { text: "Docs", link: "/" },
      { text: "Getting Started", link: "/getting-started/installation" },
      { text: "Writing Stages", link: "/GUIDE" },
      {
        text: "Reference",
        items: [
          { text: "Director Protocol", link: "/PROTOCOL" },
          { text: "Generated UI", link: "/GENUI" },
          { text: "Generated UI Design", link: "/GENUI-DESIGN" },
          { text: "Compositor Design", link: "/DESIGN" },
          { text: "Shader Decorations", link: "/SHADERS" },
          { text: "Motion System", link: "/MOTION" },
        ],
      },
      { text: "llms.txt", link: "/llms.txt", target: "_self" },
    ],

    sidebar: [
      {
        text: "Introduction",
        items: [{ text: "What is Proscenium", link: "/" }],
      },
      {
        text: "Getting Started",
        items: [
          { text: "Installation", link: "/getting-started/installation" },
          { text: "Running Proscenium", link: "/getting-started/running" },
          { text: "Quickstart & First Stage", link: "/getting-started/quickstart" },
          { text: "Troubleshooting & Hardware", link: "/getting-started/troubleshooting" },
        ],
      },
      {
        text: "Omarchy Stage",
        items: [
          { text: "Overview & Keybindings", link: "/omarchy/overview" },
          { text: "Displays & Remote Access", link: "/omarchy/displays-and-remote" },
          { text: "Voice Assistant", link: "/omarchy/voice" },
          { text: "Configuration", link: "/omarchy/configuration" },
        ],
      },
      {
        text: "Guides",
        items: [
          { text: "Writing Stages (SDK Guide)", link: "/GUIDE" },
          { text: "Generated UI & Assistant", link: "/GENUI" },
          { text: "Generated UI Design", link: "/GENUI-DESIGN" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Director Protocol", link: "/PROTOCOL" },
          { text: "Compositor Design", link: "/DESIGN" },
          { text: "Shader Decorations", link: "/SHADERS" },
          { text: "Motion System", link: "/MOTION" },
        ],
      },
    ],

    footer: {
      message: "Released under the BSD 3-Clause License.",
      copyright: "Copyright © 2026 Seungheon Oh",
    },
  },
});
