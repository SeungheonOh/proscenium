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

function sanitize(html: string): string {
  return String(DOMPurify.sanitize(html, sanitizeConfig));
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function stripOuterMath(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length >= 4) s = s.slice(2, -2).trim();
  else if (s.startsWith("\\[") && s.endsWith("\\]") && s.length >= 4) s = s.slice(2, -2).trim();
  return s;
}

export function fixOverEscapedLatex(source: string): string {
  if (/\\\\[A-Za-z]{2,}/.test(source) && !/(?<!\\)\\[A-Za-z]{2,}/.test(source)) {
    return source.replace(/\\\\(?=[A-Za-z]{2,})/g, "\\");
  }
  return source;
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
    const dollar = /^\$\$\n?([\s\S]+?)\n?\$\$(?:\n|$)/.exec(src);
    if (dollar) return { type: "vcBlockMath", raw: dollar[0], text: dollar[1] };
    const bracket = /^\\\[\n?([\s\S]+?)\n?\\\](?:\n|$)/.exec(src);
    if (bracket) return { type: "vcBlockMath", raw: bracket[0], text: bracket[1] };
    return undefined;
  },
  renderer: (token) => `<div class="vc-math-block">${renderTex(String(token.text ?? ""), true)}</div>`,
};

const inlineMathExt: TokenizerAndRendererExtension = {
  name: "vcInlineMath",
  level: "inline",
  start: (src) => {
    const a = src.indexOf("$");
    const b = src.indexOf("\\(");
    if (a === -1) return b;
    if (b === -1) return a;
    return Math.min(a, b);
  },
  tokenizer(src) {
    const dollar = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    if (dollar) return { type: "vcInlineMath", raw: dollar[0], text: dollar[1] };
    const paren = /^\\\(((?:\\.|[^\n])+?)\\\)/.exec(src);
    if (paren) return { type: "vcInlineMath", raw: paren[0], text: paren[1] };
    return undefined;
  },
  renderer: (token) => renderTex(String(token.text ?? ""), false),
};

const marked = new Marked({ gfm: true, breaks: false });
marked.use({ extensions: [blockMathExt, inlineMathExt] });
marked.use({
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? "").trim().split(/\s+/)[0].toLowerCase();
      if (language === "math" || language === "latex") {
        return `<div class="vc-math-block">${renderTex(text, true)}</div>`;
      }
      if (language === "mermaid") {
        return `<div class="vc-mermaid" data-kind="mermaid">${escapeHtml(text)}</div>`;
      }
      return `<pre class="vc-code"><code data-lang="${escapeHtml(language)}">${escapeHtml(text)}</code></pre>`;
    },
  },
});

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid(mode: "dark" | "light") {
  mermaidReady ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      theme: mode === "dark" ? "dark" : "neutral",
      securityLevel: "strict",
      fontFamily: "Noto Sans, system-ui, sans-serif",
    });
    return mermaid;
  });
  return mermaidReady;
}

let diagramSeq = 0;

export function renderCardHtml(card: VoiceUiCard): string {
  if (card.kind === "math") {
    const normalized = fixOverEscapedLatex(card.content);
    if (looksLikeMixedProseAndMath(normalized)) {
      return sanitize(marked.parse(normalized, { async: false }));
    }
    return sanitize(`<div class="vc-math-block">${renderTex(normalized, true)}</div>`);
  }
  if (card.kind === "code") {
    const lang = escapeHtml(card.language ?? "");
    return sanitize(`<pre class="vc-code"><code data-lang="${lang}">${escapeHtml(card.content)}</code></pre>`);
  }
  if (card.kind === "html") {
    return sanitize(card.content);
  }
  return sanitize(marked.parse(fixOverEscapedLatex(card.content), { async: false }));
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
.vc-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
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

    void document.fonts?.ready.then(() => {
      if (!cancelled) reportHeight();
    });

    const diagrams = root.querySelectorAll<HTMLElement>(".vc-mermaid");
    if (diagrams.length > 0) {
      void (async () => {
        try {
          const mermaid = await loadMermaid(palette.mode);
          for (const el of diagrams) {
            if (cancelled || el.dataset.drawn === "1") continue;
            const source = el.textContent ?? "";
            try {
              const { svg } = await mermaid.render(`vc-mermaid-${++diagramSeq}`, source);
              if (!cancelled) {
                el.innerHTML = sanitize(svg);
                el.dataset.drawn = "1";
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
