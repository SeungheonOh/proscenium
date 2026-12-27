import { defineConfig } from "vitepress";
import { devDocs, emitPlainTextDocs } from "./plainText";
import { moved, origin } from "./pages";

export default defineConfig({
  title: "Proscenium",
  description: "A Wayland compositor for Linux. Write your desktop in React and reload it while your apps keep running.",
  appearance: "dark",
  cleanUrls: true,
  scrollOffset: { selector: ".mast", padding: 24 },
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
    theme: { light: "github-light", dark: "vesper" },
    headers: { level: [2] },
    config(md) {
      // Relative paths let the same diagrams render on GitHub.
      const normalizeLink = md.normalizeLink;
      md.normalizeLink = (href) => normalizeLink(href.replace(/^\.\.\/public\//, "/"));

      // Narrow screens stack wide rows. Keep the column name with each value.
      md.core.ruler.after("inline", "column-names", ({ tokens }) => {
        let column = 0;
        let labels: string[] = [];
        tokens.forEach((token, i) => {
          if (token.type === "thead_open") labels = [];
          if (token.type === "th_open") labels.push(tokens[i + 1].content);
          if (token.type === "tr_open") column = 0;
          if (token.type === "td_open" && labels.length > 2) token.attrSet("data-column", labels[column++]);
        });
      });

      // JSX braces in inline examples belong to the example, not the Vue template.
      const renderCode = md.renderer.rules.code_inline!;
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        const value = tokens[idx].content;
        if (/^(?:(?:Super|Ctrl|Alt|Shift)(?:\+.+)?|F\d+|Tab|Return|Escape|Delete|Print)$/.test(value)) {
          return "<kbd>" + md.utils.escapeHtml(value) + "</kbd>";
        }
        tokens[idx].attrSet("v-pre", "");
        return renderCode(tokens, idx, options, env, self);
      };
    },
  },

  vite: { plugins: [devDocs] },
  buildEnd: emitPlainTextDocs,
});
