import { useEffect, useMemo, useRef } from "react";
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Marked, type TokenizerAndRendererExtension } from "marked";
import { send } from "proscenium/page";
import type { VoiceUiCard } from "../system/voiceTools.js";

export interface RichCardTheme {
  mode: "dark" | "light";
  text: string;
  bright: string;
  dim: string;
  faint: string;
  accent: string;
  border: string;
  surface: string;
  codeBg: string;
  font: string;
}

export interface RichCardPageProps {
  cards?: readonly VoiceUiCard[];
  theme?: RichCardTheme;
}

const defaultTheme: RichCardTheme = {
  mode: "dark",
  text: "#c0caf5",
  bright: "#e4e9ff",
  dim: "#9aa5ce",
  faint: "#565f89",
  accent: "#7aa2f7",
  border: "rgba(192, 202, 245, 0.16)",
  surface: "rgba(255, 255, 255, 0.04)",
  codeBg: "rgba(0, 0, 0, 0.28)",
  font: "Noto Sans",
};

const sanitizeConfig = {
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  ADD_ATTR: ["target", "style", "aria-hidden", "focusable", "viewBox", "xmlns", "data-kind"],
};

const mermaidSanitizeConfig = {
  ...sanitizeConfig,
  ADD_TAGS: ["foreignobject", "style"],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
};

function sanitize(html: string): string {
  return String(DOMPurify.sanitize(html, sanitizeConfig));
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function stripOuterMath(raw: string): string {
  const s = raw.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length >= 4) {
    const inner = s.slice(2, -2);
    if (!inner.includes("$$")) return inner.trim();
  } else if (s.startsWith("\\[") && s.endsWith("\\]") && s.length >= 4) {
    const inner = s.slice(2, -2);
    if (!inner.includes("\\[") && !inner.includes("\\]")) return inner.trim();
  }
  return s;
}

const LATEX_N_COMMANDS = new Set([
  "nLeftarrow",
  "nLeftrightarrow",
  "nRightarrow",
  "nVDash",
  "nVdash",
  "nabla",
  "natnums",
  "natural",
  "ncong",
  "ne",
  "nearrow",
  "neg",
  "negmedspace",
  "negthickspace",
  "negthinspace",
  "neq",
  "newcommand",
  "newenvironment",
  "newline",
  "newpage",
  "nexists",
  "ngeq",
  "ngeqq",
  "ngeqslant",
  "ngtr",
  "ni",
  "nleftarrow",
  "nleftrightarrow",
  "nleq",
  "nleqq",
  "nleqslant",
  "nless",
  "nmid",
  "nobreak",
  "nobreakspace",
  "noexpand",
  "noindent",
  "nolimits",
  "nonumber",
  "normalsize",
  "not",
  "notag",
  "notin",
  "notni",
  "nparallel",
  "nprec",
  "npreceq",
  "nrightarrow",
  "nshortmid",
  "nshortparallel",
  "nsim",
  "nsubseteq",
  "nsubseteqq",
  "nsucc",
  "nsucceq",
  "nsupseteq",
  "nsupseteqq",
  "ntriangleleft",
  "ntrianglelefteq",
  "ntriangleright",
  "ntrianglerighteq",
  "nu",
  "null",
  "nulldelimiterspace",
  "number",
  "nvDash",
  "nvdash",
  "nwarrow",
]);

export function fixOverEscapedLatex(source: string): string {
  let s = source.replace(/\\\\r\\\\n/g, "\n").replace(/(?<!\\)\\r\\n/g, "\n");
  const isOverEscaped = /\\\\[A-Za-z]{2,}/.test(s) && !/(?<!\\)\\[A-Za-z]{2,}/.test(s);
  if (isOverEscaped) {
    s = s.replace(/\\\\(?=[A-Za-z]{2,}|[\[\](){},;:! ])/g, "\\");
    s = s.replace(/\\\\n(?![A-Za-z])/g, "\n");
  }
  s = s.replace(/(?:\\\\n){2,}/g, "\n\n");
  s = s.replace(/(?<!\\)(?:\\n){2,}/g, "\n\n");
  s = s.replace(/(?<!\\)\\n([A-Za-z]*)/g, (match, letters: string) => {
    if (!letters) return "\n";
    if (LATEX_N_COMMANDS.has("n" + letters)) return match;
    return "\n" + letters;
  });
  return s.replace(/\r\n?/g, "\n");
}

export function normalizeMarkdownLatex(source: string): string {
  if (!source.includes("\n") && !source.includes("\r")) {
    return fixOverEscapedLatex(source);
  }
  const codePattern = /(```[\s\S]*?```|`[^`\n]+`)/g;
  let out = "";
  let lastIdx = 0;
  for (const match of source.matchAll(codePattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIdx) {
      out += fixOverEscapedLatex(source.slice(lastIdx, idx));
    }
    out += match[0];
    lastIdx = idx + match[0].length;
  }
  if (lastIdx < source.length) {
    out += fixOverEscapedLatex(source.slice(lastIdx));
  }
  return out;
}

export function splitTopLevelMathParagraphs(tex: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  let braceDepth = 0;
  let envDepth = 0;
  let i = 0;

  while (i < tex.length) {
    const ch = tex[i];
    if (ch === "\\") {
      const next = tex[i + 1];
      if (next === "\\" || next === "{" || next === "}") {
        i += 2;
        continue;
      }
      if (tex.startsWith("\\begin{", i)) {
        envDepth++;
        const close = tex.indexOf("}", i + 7);
        i = close !== -1 ? close + 1 : i + 7;
        continue;
      }
      if (tex.startsWith("\\end{", i)) {
        if (envDepth > 0) envDepth--;
        const close = tex.indexOf("}", i + 5);
        i = close !== -1 ? close + 1 : i + 5;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      if (braceDepth > 0) braceDepth--;
      i++;
      continue;
    }
    if (ch === "\n" && braceDepth === 0 && envDepth === 0) {
      const blank = /^\n(?:[ \t]*\n)+/.exec(tex.slice(i));
      if (blank) {
        const chunk = tex.slice(start, i).trim();
        if (chunk) chunks.push(chunk);
        i += blank[0].length;
        start = i;
        continue;
      }
    }
    i++;
  }

  const tail = tex.slice(start).trim();
  if (tail) chunks.push(tail);
  return chunks.length > 0 ? chunks : [tex.trim()];
}

export function looksLikeMixedProseAndMath(raw: string): boolean {
  if (/\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$(?!\s)[^$\n]+(?<!\s)\$/.test(raw)) {
    return true;
  }
  const withoutMacros = raw
    .replace(/\\(?:text|textrm|textbf|mathit|mathrm|operatorname|begin|end)\{[^}]*\}/g, " ")
    .replace(/\\[A-Za-z]+/g, " ");
  return /\b[A-Za-z]{2,}(?:\s+[A-Za-z]{2,}){3,}\b/.test(withoutMacros);
}

function renderTex(source: string, displayMode: boolean): string {
  const fixed = fixOverEscapedLatex(source);
  const clean = displayMode ? stripOuterMath(fixed) : fixed.trim();
  try {
    return katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
      output: "htmlAndMathml",
      strict: "ignore",
    });
  } catch (error) {
    return `<code class="vc-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</code>`;
  }
}

function renderDisplayMath(source: string): string {
  const clean = stripOuterMath(fixOverEscapedLatex(source));
  const chunks = splitTopLevelMathParagraphs(clean).filter(Boolean);
  if (chunks.length === 0) return "";
  return chunks.map((chunk) => `<div class="vc-math-block">${renderTex(chunk, true)}</div>`).join("");
}

const blockMathExt: TokenizerAndRendererExtension = {
  name: "vcBlockMath",
  level: "block",
  start: (src) => {
    const a = src.indexOf("$$");
    const b = src.indexOf("\\[");
    if (a === -1) return b;
    if (b === -1) return a;
    return Math.min(a, b);
  },
  tokenizer(src) {
    const dollar = /^\$\$[ \t]*\r?\n?([\s\S]+?)\r?\n?[ \t]*\$\$[ \t]*(?:\r?\n|$)/.exec(src);
    if (dollar) return { type: "vcBlockMath", raw: dollar[0], text: dollar[1] };
    const bracket = /^\\\[[ \t]*\r?\n?([\s\S]+?)\r?\n?[ \t]*\\\][ \t]*(?:\r?\n|$)/.exec(src);
    if (bracket) return { type: "vcBlockMath", raw: bracket[0], text: bracket[1] };
    return undefined;
  },
  renderer: (token) => renderDisplayMath(String(token.text ?? "")),
};

const inlineMathExt: TokenizerAndRendererExtension = {
  name: "vcInlineMath",
  level: "inline",
  start: (src) => {
    const indices = [src.indexOf("$"), src.indexOf("\\("), src.indexOf("\\[")].filter((idx) => idx !== -1);
    return indices.length > 0 ? Math.min(...indices) : -1;
  },
  tokenizer(src) {
    const midDollar = /^\$\$([\s\S]+?)\$\$/.exec(src);
    if (midDollar) return { type: "vcInlineMath", raw: midDollar[0], text: midDollar[1], display: true };
    const midBracket = /^\\\[([\s\S]+?)\\\]/.exec(src);
    if (midBracket) return { type: "vcInlineMath", raw: midBracket[0], text: midBracket[1], display: true };
    const dollar = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    if (dollar) return { type: "vcInlineMath", raw: dollar[0], text: dollar[1], display: false };
    const paren = /^\\\(((?:\\[^)]|[^\\\n])+?)\\\)/.exec(src);
    if (paren) return { type: "vcInlineMath", raw: paren[0], text: paren[1], display: false };
    return undefined;
  },
  renderer: (token) => renderTex(String(token.text ?? ""), Boolean(token.display)),
};

const marked = new Marked({ gfm: true, breaks: false });
marked.use({ extensions: [blockMathExt, inlineMathExt] });
marked.use({
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? "").trim().split(/\s+/)[0].toLowerCase();
      if (language === "math" || language === "latex") {
        return renderDisplayMath(text);
      }
      if (language === "mermaid") {
        return `<div class="vc-mermaid" data-kind="mermaid">${escapeHtml(text)}</div>`;
      }
      return `<pre class="vc-code"><code data-lang="${escapeHtml(language)}">${escapeHtml(text)}</code></pre>`;
    },
  },
});

let mermaidModulePromise: Promise<typeof import("mermaid").default> | null = null;
let mermaidInitializedMode: "dark" | "light" | null = null;
async function loadMermaid(mode: "dark" | "light") {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import("mermaid").then(
      ({ default: mermaid }) => mermaid,
      (err) => {
        mermaidModulePromise = null;
        throw err;
      },
    );
  }
  const mermaid = await mermaidModulePromise;
  if (mermaidInitializedMode !== mode) {
    mermaid.initialize({
      startOnLoad: false,
      theme: mode === "dark" ? "dark" : "neutral",
      securityLevel: "strict",
      fontFamily: "Noto Sans, system-ui, sans-serif",
    });
    mermaidInitializedMode = mode;
  }
  return mermaid;
}

let diagramSeq = 0;

export function renderCardHtml(card: VoiceUiCard): string {
  if (card.kind === "math") {
    const normalized = fixOverEscapedLatex(card.content);
    if (looksLikeMixedProseAndMath(normalized)) {
      return sanitize(marked.parse(normalizeMarkdownLatex(card.content), { async: false }));
    }
    return sanitize(renderDisplayMath(normalized));
  }
  if (card.kind === "code") {
    const lang = escapeHtml(card.language ?? "");
    return sanitize(`<pre class="vc-code"><code data-lang="${lang}">${escapeHtml(card.content)}</code></pre>`);
  }
  if (card.kind === "html") {
    return sanitize(card.content);
  }
  return sanitize(marked.parse(normalizeMarkdownLatex(card.content), { async: false }));
}

const pageStyles = `
* { box-sizing: border-box; }
html, body, #root {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--vc-text);
  font-family: var(--vc-font), system-ui, -apple-system, sans-serif;
  font-size: 13px;
  line-height: 1.48;
  -webkit-font-smoothing: antialiased;
}
#root {
  overflow-y: auto;
  overflow-x: hidden;
}
#root::-webkit-scrollbar { width: 4px; height: 4px; }
#root::-webkit-scrollbar-thumb { background: var(--vc-border); border-radius: 4px; }
.vc-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 6px 6px;
  color: var(--vc-text);
  font-family: var(--vc-font), "Noto Sans", system-ui, -apple-system, sans-serif;
}
@keyframes vc-fade-in {
  from { opacity: 0; transform: translateY(3px); }
  to { opacity: 1; transform: translateY(0); }
}
.vc-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  animation: vc-fade-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.vc-card + .vc-card {
  padding-top: 8px;
  border-top: 1px solid var(--vc-border);
}
.vc-title {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--vc-accent);
}
.vc-caption {
  font-size: 11.5px;
  color: var(--vc-dim);
}
.vc-math-block {
  display: block;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 6px 4px;
  text-align: center;
}
.vc-math-block::-webkit-scrollbar { height: 4px; }
.vc-math-block::-webkit-scrollbar-thumb { background: var(--vc-border); border-radius: 4px; }
.katex {
  font-size: 1.12em;
  color: var(--vc-bright);
}
.katex-display {
  margin: 0.25em 0 !important;
}
.vc-body {
  color: var(--vc-text);
  font-family: var(--vc-font), "Noto Sans", system-ui, -apple-system, sans-serif;
}
.vc-body > :first-child { margin-top: 0; }
.vc-body > :last-child { margin-bottom: 0; }
.vc-body p { margin: 0 0 6px; color: var(--vc-text); }
.vc-body strong, .vc-body b { color: var(--vc-bright); font-weight: 600; }
.vc-body a { color: var(--vc-accent); }
.vc-body h1, .vc-body h2, .vc-body h3 {
  margin: 6px 0 4px;
  color: var(--vc-bright);
  font-weight: 600;
  line-height: 1.3;
}
.vc-body h1 { font-size: 14.5px; }
.vc-body h2 { font-size: 13.5px; }
.vc-body h3 { font-size: 12.5px; }
.vc-body ul, .vc-body ol {
  margin: 4px 0 6px;
  padding-left: 18px;
}
.vc-body li + li { margin-top: 2px; }
.vc-body blockquote {
  margin: 6px 0;
  padding: 2px 0 2px 10px;
  border-left: 2px solid var(--vc-accent);
  color: var(--vc-dim);
}
.vc-body code {
  font-family: "JetBrains Mono", "Noto Sans Mono", monospace;
  font-size: 11.5px;
  background: var(--vc-code-bg);
  padding: 1px 4px;
  border-radius: 4px;
  color: var(--vc-bright);
}
.vc-code {
  margin: 4px 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--vc-code-bg);
  border: 1px solid var(--vc-border);
  overflow-x: auto;
  font-family: "JetBrains Mono", "Noto Sans Mono", monospace;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--vc-bright);
}
.vc-code code {
  background: transparent;
  padding: 0;
  border-radius: 0;
}
.vc-body table {
  width: 100%;
  border-collapse: collapse;
  margin: 4px 0;
  font-size: 12px;
}
.vc-body th, .vc-body td {
  text-align: left;
  padding: 5px 8px;
  border-bottom: 1px solid var(--vc-border);
}
.vc-body th {
  color: var(--vc-dim);
  font-weight: 600;
}
.vc-body td {
  color: var(--vc-bright);
}
.vc-mermaid {
  display: flex;
  justify-content: center;
  padding: 4px 0;
  overflow-x: auto;
}
.vc-mermaid svg {
  max-width: 100%;
  height: auto;
}
.vc-error {
  color: #f7768e;
  font-family: monospace;
  font-size: 11.5px;
  white-space: pre-wrap;
}
`;

export default function RichCardPage({ cards = [], theme }: RichCardPageProps) {
  const palette = theme ?? defaultTheme;
  const stackRef = useRef<HTMLDivElement>(null);

  const rendered = useMemo(
    () =>
      cards.map((card) => ({
        card,
        html: renderCardHtml(card),
      })),
    [cards],
  );

  const rootCss = useMemo(
    () => `:root {
  color-scheme: ${palette.mode};
  --vc-text: ${palette.text};
  --vc-bright: ${palette.bright};
  --vc-dim: ${palette.dim};
  --vc-faint: ${palette.faint};
  --vc-accent: ${palette.accent};
  --vc-border: ${palette.border};
  --vc-surface: ${palette.surface};
  --vc-code-bg: ${palette.codeBg};
  --vc-font: ${JSON.stringify(palette.font)};
}`,
    [palette],
  );

  useEffect(() => {
    const root = stackRef.current;
    if (!root) return;

    const reportHeight = () => {
      const h = Math.ceil(root.scrollHeight);
      if (h > 0) send("resize", h);
    };

    reportHeight();
    const ro = new ResizeObserver(reportHeight);
    ro.observe(root);
    let cancelled = false;
    let readySent = false;
    let rafId = 0;

    const announceReady = () => {
      if (cancelled || readySent) return;
      readySent = true;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (cancelled) return;
        const h = Math.ceil(root.scrollHeight);
        if (h > 0) send("ready", h);
      });
    };
    const fontsTimeout = setTimeout(announceReady, 180);
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        clearTimeout(fontsTimeout);
        reportHeight();
        announceReady();
      });
    } else {
      clearTimeout(fontsTimeout);
      announceReady();
    }

    const diagrams = root.querySelectorAll<HTMLElement>(".vc-mermaid");
    if (diagrams.length > 0) {
      void (async () => {
        try {
          const mermaid = await loadMermaid(palette.mode);
          for (const el of diagrams) {
            if (cancelled || el.dataset.drawnMode === palette.mode) continue;
            const source = el.dataset.source ?? (el.textContent ?? "");
            el.dataset.source = source;
            try {
              const { svg } = await mermaid.render(`vc-mermaid-${++diagramSeq}`, source);
              if (!cancelled) {
                el.innerHTML = String(DOMPurify.sanitize(svg, mermaidSanitizeConfig));
                el.dataset.drawnMode = palette.mode;
              }
            } catch (err) {
              if (!cancelled) {
                el.innerHTML = `<pre class="vc-error">${escapeHtml(err instanceof Error ? err.message : String(err))}</pre>`;
              }
            }
          }
          if (!cancelled) reportHeight();
        } catch {
          // keep source fallback
        }
      })();
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(fontsTimeout);
      ro.disconnect();
    };
  }, [rendered, palette.mode]);

  return (
    <div ref={stackRef} className="vc-stack">
      <style>{rootCss + "\n" + pageStyles}</style>
      {rendered.map(({ card, html }) => (
        <div key={card.id} className="vc-card">
          {card.title && cards.length > 1 && <div className="vc-title">{card.title}</div>}
          <div className="vc-body" dangerouslySetInnerHTML={{ __html: html }} />
          {card.caption && <div className="vc-caption">{card.caption}</div>}
        </div>
      ))}
    </div>
  );
}
