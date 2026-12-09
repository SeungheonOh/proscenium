import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { SiteConfig } from "vitepress";

export const SITE_ORIGIN = "https://seungheonoh.github.io/proscenium";
const REPO_BLOB = "https://github.com/SeungheonOh/proscenium/blob/master";
const REPO_REL = /\.\.\/((?:src|sdk|examples|scripts|tests|data)(?:\/[^)#?\s]*)?|README\.md)([^)\s]*)/g;

interface DocSection {
  title: string;
  pages: string[];
}

export const DOC_SECTIONS: readonly DocSection[] = [
  {
    title: "Getting Started",
    pages: [
      "index.md",
      "getting-started/installation.md",
      "getting-started/running.md",
      "getting-started/quickstart.md",
      "getting-started/troubleshooting.md",
    ],
  },
  {
    title: "Guides",
    pages: [
      "guide/scene.md",
      "guide/layout.md",
      "guide/animation.md",
      "guide/shaders.md",
      "guide/input.md",
      "guide/web-and-remote.md",
      "guide/architecture.md",
    ],
  },
  {
    title: "SDK Reference",
    pages: [
      "sdk/components.md",
      "sdk/hooks-and-actions.md",
      "sdk/motion-shaders-layouts.md",
      "sdk/packages.md",
    ],
  },
  {
    title: "Protocol v3",
    pages: [
      "protocol/overview.md",
      "protocol/messages.md",
      "protocol/scene-ops.md",
    ],
  },
  {
    title: "Omarchy Stage",
    pages: [
      "omarchy/overview.md",
      "omarchy/displays-and-remote.md",
      "omarchy/voice.md",
      "omarchy/configuration.md",
    ],
  },
  {
    title: "Design Notes",
    pages: [
      "GENUI.md",
      "GENUI-DESIGN.md",
      "DESIGN.md",
      "SHADERS.md",
      "MOTION.md",
    ],
  },
];

interface ParsedDoc {
  relPath: string;
  title: string;
  summary: string;
  canonicalUrl: string;
  mdUrl: string;
  body: string;
}

interface SearchEntry {
  page: string;
  heading: string;
  url: string;
  markdown: string;
  text: string;
}

function stripFrontmatter(raw: string): { title?: string; body: string } {
  if (!raw.startsWith("---\n")) return { body: raw };
  const end = raw.indexOf("\n---\n", 4);
  if (end < 0) return { body: raw };
  const fm = raw.slice(4, end);
  const titleMatch = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
  return {
    title: titleMatch?.[1],
    body: raw.slice(end + 5).replace(/^\n+/, ""),
  };
}

function normalizeLinks(md: string): string {
  return md.replace(REPO_REL, (_match, pathPart: string, rest: string) => `${REPO_BLOB}/${pathPart}${rest}`);
}

function slugifyHeading(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function toPlainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSummary(body: string): string {
  const lines = body.split(/\r?\n/);
  const para: string[] = [];
  let inFence = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!line) {
      if (para.length > 0) break;
      continue;
    }
    if (
      line.startsWith("#") ||
      line.startsWith("![") ||
      line.startsWith("|") ||
      line.startsWith(">") ||
      line.startsWith("---")
    ) {
      if (para.length > 0) break;
      continue;
    }
    para.push(line);
  }
  const plain = toPlainText(para.join(" "));
  if (plain.length <= 200) return plain;
  return plain.slice(0, 197).replace(/\s+\S*$/, "") + "...";
}

function parseDoc(srcDir: string, relPath: string): ParsedDoc {
  const raw = readFileSync(join(srcDir, relPath), "utf8");
  const { title: fmTitle, body: rawBody } = stripFrontmatter(raw);
  const body = normalizeLinks(rawBody);
  const h1 = body.match(/^#\s+(.+)$/m)?.[1];
  const title = (fmTitle ?? h1 ?? relPath.replace(/\.md$/, "")).replace(/`([^`]+)`/g, "$1").trim();
  const routePath = relPath === "index.md" ? "" : relPath.replace(/\.md$/, "");
  const canonicalUrl = routePath ? `${SITE_ORIGIN}/${routePath}` : `${SITE_ORIGIN}/`;
  const mdUrl = `${SITE_ORIGIN}/${relPath}`;
  return {
    relPath,
    title,
    summary: extractSummary(body),
    canonicalUrl,
    mdUrl,
    body,
  };
}

function buildSearchEntries(doc: ParsedDoc): SearchEntry[] {
  const lines = doc.body.split(/\r?\n/);
  const entries: SearchEntry[] = [];
  let heading = doc.title;
  let buf: string[] = [];
  let inFence = false;

  const flush = () => {
    const markdown = buf.join("\n").trim();
    if (!markdown) return;
    const text = toPlainText(markdown);
    if (!text) return;
    const url = heading === doc.title ? doc.canonicalUrl : `${doc.canonicalUrl}#${slugifyHeading(heading)}`;
    entries.push({ page: doc.title, heading, url, markdown, text });
  };

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence) {
      const m = line.match(/^#{2,3}\s+(.+)$/);
      if (m) {
        flush();
        heading = m[1].replace(/`([^`]+)`/g, "$1").trim();
        buf = [];
        continue;
      }
    }
    buf.push(line);
  }
  flush();
  return entries;
}

export function emitPlainTextDocs(siteConfig: SiteConfig): void {
  const { srcDir, outDir } = siteConfig;
  const parsedByPath = new Map<string, ParsedDoc>();

  for (const section of DOC_SECTIONS) {
    for (const relPath of section.pages) {
      const doc = parseDoc(srcDir, relPath);
      parsedByPath.set(relPath, doc);

      const dest = join(outDir, relPath);
      mkdirSync(dirname(dest), { recursive: true });
      const frontmatter = `---\ntitle: "${doc.title.replace(/"/g, '\\"')}"\ncanonical_url: ${doc.canonicalUrl}\n---\n\n`;
      writeFileSync(dest, frontmatter + doc.body.trimEnd() + "\n", "utf8");
    }
  }

  const llmsLines: string[] = [
    "# Proscenium Docs",
    "",
    "> Documentation for Proscenium, a Wayland compositor whose scene graph is a React program.",
    "> Every page is also available as plain Markdown by adding `.md` to its URL.",
    "",
    `All pages in one file: ${SITE_ORIGIN}/llms-full.txt`,
    `Section search index (JSON): ${SITE_ORIGIN}/search.json`,
    "",
  ];

  for (const section of DOC_SECTIONS) {
    llmsLines.push(`## ${section.title}`, "");
    for (const relPath of section.pages) {
      const doc = parsedByPath.get(relPath)!;
      const suffix = doc.summary ? `: ${doc.summary}` : "";
      llmsLines.push(`- [${doc.title}](${doc.mdUrl})${suffix}`);
    }
    llmsLines.push("");
  }

  writeFileSync(join(outDir, "llms.txt"), llmsLines.join("\n"), "utf8");

  const fullParts: string[] = [];
  const searchEntries: SearchEntry[] = [];
  for (const section of DOC_SECTIONS) {
    for (const relPath of section.pages) {
      const doc = parsedByPath.get(relPath)!;
      fullParts.push(`<!-- source: ${doc.mdUrl} -->\n\n${doc.body.trimEnd()}`);
      searchEntries.push(...buildSearchEntries(doc));
    }
  }

  writeFileSync(join(outDir, "llms-full.txt"), fullParts.join("\n\n---\n\n") + "\n", "utf8");
  writeFileSync(join(outDir, "search.json"), JSON.stringify(searchEntries, null, 2) + "\n", "utf8");

  const installer = resolve(srcDir, "..", "install.sh");
  if (existsSync(installer)) {
    copyFileSync(installer, join(outDir, "install.sh"));
  }
}
