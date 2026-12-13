import { defineConfig } from "vitepress";
import { emitPlainTextDocs } from "./plainText";

const REPO_BLOB = "https://github.com/SeungheonOh/proscenium/blob/master";
const REPO_REL = /^\.\.\/((?:src|sdk|examples|scripts|tests|data)(?:\/[^#?]*)?|README\.md)(.*)$/;

export default defineConfig({
  title: "Proscenium",
  description: "A Wayland compositor whose scene graph is a React program.",
  base: "/proscenium/",
  cleanUrls: true,
  ignoreDeadLinks: true,
  srcExclude: ["GUIDE.md", "PROTOCOL.md"],

  transformHead({ pageData }) {
    const rel = pageData.relativePath;
    if (!rel) return;
    return [
      ["link", { rel: "alternate", type: "text/markdown", href: `/proscenium/${rel}` }],
    ];
  },

  markdown: {
    theme: {
      light: "github-light",
      dark: "github-dark-dimmed",
    },
    config(md) {
      const defaultCodeInline = md.renderer.rules.code_inline!;
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        tokens[idx].attrSet("v-pre", "");
        return defaultCodeInline(tokens, idx, options, env, self);
      };

      const defaultLinkOpen =
        md.renderer.rules.link_open ??
        ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

      md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const href = tokens[idx].attrGet("href");
        if (href) {
          const m = href.match(REPO_REL);
          if (m) {
            tokens[idx].attrSet("href", `${REPO_BLOB}/${m[1]}${m[2]}`);
            tokens[idx].attrSet("target", "_blank");
            tokens[idx].attrSet("rel", "noreferrer");
          }
        }
        return defaultLinkOpen(tokens, idx, options, env, self);
      };
    },
  },

  buildEnd: emitPlainTextDocs,

  themeConfig: {
    sidebar: [
      {
        text: "Getting Started",
        items: [
          { text: "What is Proscenium", link: "/" },
          { text: "Installation", link: "/getting-started/installation" },
          { text: "Running Proscenium", link: "/getting-started/running" },
          { text: "Quickstart", link: "/getting-started/quickstart" },
          { text: "Troubleshooting", link: "/getting-started/troubleshooting" },
        ],
      },
      {
        text: "Guides",
        items: [
          { text: "Scene & Components", link: "/guide/scene" },
          { text: "Layout & HTML", link: "/guide/layout" },
          { text: "Animation & Motion", link: "/guide/animation" },
          { text: "Shaders", link: "/guide/shaders" },
          { text: "Input & Locking", link: "/guide/input" },
          { text: "Web, Sharing & Remote", link: "/guide/web-and-remote" },
          { text: "Architecture & Testing", link: "/guide/architecture" },
        ],
      },
      {
        text: "SDK Reference",
        items: [
          { text: "Components & Props", link: "/sdk/components" },
          { text: "Hooks, Actions & Events", link: "/sdk/hooks-and-actions" },
          { text: "Motion, Shaders & Layouts", link: "/sdk/motion-shaders-layouts" },
          { text: "GPU Viewports & Surfaces", link: "/GPU" },
          { text: "Three.js & Fiber", link: "/THREE" },
          { text: "Subpath Packages", link: "/sdk/packages" },
        ],
      },
      {
        text: "Protocol v3",
        items: [
          { text: "Transport & Features", link: "/protocol/overview" },
          { text: "Client & Server Messages", link: "/protocol/messages" },
          { text: "Scene Ops, Props & Events", link: "/protocol/scene-ops" },
          { text: "GPU Packets", link: "/GPU-PACKET" },
        ],
      },
      {
        text: "Omarchy Stage",
        items: [
          { text: "Overview & Keys", link: "/omarchy/overview" },
          { text: "Displays & Remote", link: "/omarchy/displays-and-remote" },
          { text: "Voice Assistant", link: "/omarchy/voice" },
          { text: "Configuration", link: "/omarchy/configuration" },
        ],
      },
      {
        text: "Design Notes",
        items: [
          { text: "Generated UI", link: "/GENUI" },
          { text: "Generated UI Design", link: "/GENUI-DESIGN" },
          { text: "Compositor Design", link: "/DESIGN" },
          { text: "Shader Spec", link: "/SHADERS" },
          { text: "Motion Spec", link: "/MOTION" },
        ],
      },
    ],
  },
});
