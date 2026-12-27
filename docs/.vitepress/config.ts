import { defineConfig } from "vitepress";
import { devDocs, emitPlainTextDocs } from "./plainText";
import { moved, origin } from "./pages";

export default defineConfig({
  title: "Proscenium",
  description: "A Wayland compositor for Linux. Write your desktop in React and reload it while your apps keep running.",
  appearance: "dark",
  cleanUrls: true,
  scrollOffset: { selector: ".menu-trigger", padding: 30 },
  srcExclude: Object.keys(moved).map((name) => name + ".md"),
  sitemap: { hostname: origin },
  head: [
    ["link", { rel: "icon", href: "/mark.svg" }],
    ["meta", { property: "og:image", content: origin + "/images/hypr-stage.png" }],
  ],

  transformPageData(pageData) {
    if (pageData.isNotFound) return;
    const file = pageData.relativePath;
    const url = origin + "/" + (file === "index.md" ? "" : file.replace(/\.md$/, ""));
    pageData.frontmatter.head = [
      ...(pageData.frontmatter.head || []),
      ["link", { rel: "canonical", href: url }],
      ["link", { rel: "alternate", type: "text/markdown", href: "/" + file }],
    ];
  },

  markdown: {
    theme: { light: "github-light", dark: "github-dark" },
    headers: { level: [2] },
    config(md) {
      // Relative paths let the same diagrams render on GitHub.
      const normalizeLink = md.normalizeLink;
      md.normalizeLink = (href) => normalizeLink(href.replace(/^\.\.\/public\//, "/"));

      // JSX braces in inline examples belong to the example, not the Vue template.
      const renderCode = md.renderer.rules.code_inline!;
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        tokens[idx].attrSet("v-pre", "");
        return renderCode(tokens, idx, options, env, self);
      };
    },
  },

  vite: { plugins: [devDocs] },
  buildEnd: emitPlainTextDocs,
});
