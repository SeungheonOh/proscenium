import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { createMarkdownRenderer, type SiteConfig } from "vitepress";
import type { Plugin } from "vite";
import { artwork, moved, origin, sections, type SearchEntry } from "./pages";

function collectDocs(srcDir: string, render: (name: string, source: string) => string) {
  const files = new Map<string, string>();
  const anchors = new Set<string>();
  const links = new Map<string, string>();
  const index = ["# Proscenium", "", "> A Wayland compositor you program in React.", "",
    `[Full documentation](${origin}/llms-full.txt) · [Section index](${origin}/search.json)`, ""];
  const full: string[] = [];
  const search: SearchEntry[] = [];

  function emitPage(path: string, chapter: string) {
    const name = path === "/" ? "index" : path.slice(1);
    const file = name + ".md";
    const source = readFileSync(join(srcDir, file), "utf8");
    const url = origin + path;
    if (!existsSync(join(srcDir, "public", artwork(path)))) {
      throw new Error(`Missing page illustration: ${artwork(path)}`);
    }
    const body = source.replace(/^---\n[\s\S]*?\n---\n/, "")
      .replace(/^<\/?(?:WindowExample|AskExample)>\n\n|^<(?:StageGallery offsets|LayoutExample|ShaderExample|SpringExample) \/>\n\n/gm, "")
      .replace(/<StageGallery v-slot=.*?>[\s\S]*?<\/StageGallery>/g, gallery =>
        gallery.replace(/^(?:<\/?StageGallery.*>|<div v-show=.*>|<\/div>)\n?/gm, "").replace(/\n{3,}/g, "\n\n").trim())
      .replace(/^<details>\n<summary>(.+)<\/summary>$/gm, "**$1**")
      .replace(/^\n<\/details>\n/gm, "")
      .replace(/\]\(((?:\.\.?\/|\/|#)[^)]+)\)/g, (_, href: string) => {
        const link = new URL(href, url);
        link.pathname = link.pathname.replace(/^\/public\//, "/").replace(/\.md$/, "");
        return `](${link})`;
      }).trim();
    const md = origin + "/" + file;
    const { document } = parseHTML(render(name, source));
    for (const el of document.querySelectorAll("[id]")) anchors.add(url + "#" + el.id);
    for (const el of document.querySelectorAll("a[href*='#']")) {
      const link = new URL(el.getAttribute("href")!, url);
      if (link.origin === origin && link.hash) links.set(link.href, file);
    }

    const article = document.querySelector(".doc-content")!;
    article.querySelectorAll(".header-anchor, .copy, .lang, [data-demo]").forEach((el) => el.remove());
    article.querySelectorAll("td, th, li, summary, p, pre").forEach((el) => el.append(" "));
    const headings = article.querySelectorAll("h1,h2,h3");
    const page = headings[0].textContent!.trim();
    const summary = article.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim();
    index.push(`- [${page}](${md})${summary && summary.length <= 220 ? ": " + summary : ""}`);
    full.push(`<!-- source: ${md} -->\n\n${body}`);
    files.set(file, `---\ntitle: ${JSON.stringify(page)}\ncanonical_url: ${url}\n---\n\n${body}\n`);

    // Use the rendered heading IDs, including punctuation and duplicate suffixes.
    const blocks = body.split(/\n(?=###? )/);
    if (blocks.length !== headings.length) throw new Error(`Cannot index headings in ${file}`);
    headings.forEach((el, i) => {
      const heading = el.textContent!.trim();
      const parts: string[] = [];
      let lead: string | undefined;
      for (let node = el.nextElementSibling; node && !/^H[123]$/.test(node.tagName); node = node.nextElementSibling) {
        if (!lead && node.tagName === "P") lead = node.textContent?.replace(/\s+/g, " ").trim();
        parts.push(node.textContent ?? "");
      }
      const text = parts.join(" ").replace(/\s+/g, " ").trim();
      search.push({
        chapter, page, heading, summary: i ? lead : summary,
        url: i ? url + "#" + el.id : url,
        markdown: blocks[i].trim(), text,
      });
    });
  }

  emitPage("/", "Proscenium");
  for (const section of sections) {
    index.push("", "## " + section.text, "");
    for (const item of section.items) emitPage(item.link, section.text);
  }
  for (const [href, file] of links) {
    if (!anchors.has(decodeURI(href))) throw new Error(`Broken section link in ${file}: ${href}`);
  }
  files.set("llms.txt", index.join("\n") + "\n");
  files.set("llms-full.txt", full.join("\n\n---\n\n") + "\n");
  files.set("search.json", JSON.stringify(search) + "\n");
  return files;
}

export function emitPlainTextDocs({ srcDir, outDir, pages }: SiteConfig) {
  const files = collectDocs(srcDir, name => readFileSync(join(outDir, name + ".html"), "utf8"));
  const unlisted = pages.filter(page => !files.has(page));
  if (unlisted.length) throw new Error(`Pages missing from navigation: ${unlisted.join(", ")}`);
  for (const [file, content] of files) writeFileSync(join(outDir, file), content);
  copyFileSync(join(srcDir, "../install.sh"), join(outDir, "install.sh"));

  const redirects = ["/proscenium/* /:splat 301"];
  for (const [oldName, target] of Object.entries(moved)) {
    redirects.push(`/${oldName} /${target} 301`, `/${oldName}.html /${target} 301`, `/${oldName}.md /${target}.md 301`);
  }
  writeFileSync(join(outDir, "_redirects"), redirects.join("\n") + "\n");
}

// VitePress renders pages on demand during development, so there is no buildEnd.
export const devDocs: Plugin = {
  name: "proscenium-docs",
  apply: "serve",
  configureServer({ config, middlewares, watcher }) {
    let cache: Map<string, string> | undefined;
    watcher.on("change", path => { if (path.endsWith(".md")) cache = undefined; });
    middlewares.use(async (req, res, next) => {
      const file = req.url?.slice(1) ?? "";
      const raw = file.endsWith(".md") && req.headers["sec-fetch-dest"] === "document";
      if (!raw && !["search.json", "llms.txt", "llms-full.txt"].includes(file)) return next();
      try {
        if (!cache) {
          const md = await createMarkdownRenderer(config.root);
          cache = collectDocs(config.root, (name, source) =>
            `<div class="doc-content">${md.render(source, { relativePath: name + ".md", cleanUrls: true })}</div>`);
        }
        if (!cache.has(file)) return next();
        const type = raw ? "text/markdown" : file.endsWith(".json") ? "application/json" : "text/plain";
        res.setHeader("Content-Type", type + "; charset=utf-8");
        res.end(cache.get(file));
      } catch (error) {
        next(error);
      }
    });
  },
};
