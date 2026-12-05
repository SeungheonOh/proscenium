/**
 * Full-featured, zero-dependency GitHub Flavored Markdown (GFM) parser and Pango rich-text
 * syntax highlighter for Proscenium's native GPU glyph renderer.
 *
 * Supports:
 * - Headings (H1-H6) with inline formatting
 * - Paragraphs with inline code protection, bold, italic, bold-italic, strikethrough, and links
 * - GFM Tables with header rows and left/center/right column alignment
 * - Fenced code blocks (``` / ~~~, including unclosed streaming fences) with syntax highlighting
 * - Blockquotes and GitHub-style alerts ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION])
 * - Nested bullet, ordered, and GitHub task lists (- [ ] / - [x]) with hanging indents
 * - Horizontal rules (---, ***, ___)
 * - Extraction of clickable `file://` links for one-tap opening in Proscenium's Code pane
 */

export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";

export interface FileLinkRef {
  label: string;
  path: string;
}

export type TableAlign = "start" | "center" | "end";

export interface ListItemNode {
  marker: string;
  checked?: boolean;
  depth: number;
  markup: string;
  fileLinks: FileLinkRef[];
}

export type ChatMarkdownBlock =
  | { kind: "heading"; level: number; markup: string; fileLinks: FileLinkRef[] }
  | { kind: "paragraph"; markup: string; fileLinks: FileLinkRef[] }
  | { kind: "list"; ordered: boolean; items: ListItemNode[] }
  | { kind: "quote"; alert?: AlertKind; markup: string; fileLinks: FileLinkRef[] }
  | { kind: "table"; headers: string[]; aligns: TableAlign[]; rows: string[][]; fileLinks: FileLinkRef[] }
  | { kind: "code"; lang: string; code: string }
  | { kind: "rule" };

export interface MarkdownPalette {
  heading: string;
  code: string;
  codeBg: string;
  link: string;
  muted: string;
  // Syntax highlighting tokens
  synKeyword: string;
  synString: string;
  synComment: string;
  synNumber: string;
  synType: string;
  synFunc: string;
  synDiffAdd: string;
  synDiffDel: string;
  synDiffHunk: string;
}

export function getMarkdownPalette(isDark: boolean): MarkdownPalette {
  if (isDark) {
    return {
      heading: "#f8fafc",
      code: "#7dd3fc",
      codeBg: "#1b2436",
      link: "#60a5fa",
      muted: "#94a3b8",
      synKeyword: "#c084fc",
      synString: "#86efac",
      synComment: "#64748b",
      synNumber: "#fbbf24",
      synType: "#67e8f9",
      synFunc: "#93c5fd",
      synDiffAdd: "#4ade80",
      synDiffDel: "#f87171",
      synDiffHunk: "#38bdf8",
    };
  }
  return {
    heading: "#0f172a",
    code: "#0369a1",
    codeBg: "#edf2f7",
    link: "#2563eb",
    muted: "#64748b",
    synKeyword: "#7c3aed",
    synString: "#15803d",
    synComment: "#64748b",
    synNumber: "#b45309",
    synType: "#0e7490",
    synFunc: "#1d4ed8",
    synDiffAdd: "#15803d",
    synDiffDel: "#dc2626",
    synDiffHunk: "#0284c7",
  };
}

export function escapePango(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function extractFilePathFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("file://")) return null;
  let path = trimmed.slice("file://".length);
  const hashIdx = path.indexOf("#");
  if (hashIdx >= 0) path = path.slice(0, hashIdx);
  try {
    path = decodeURIComponent(path);
  } catch {}
  return path.startsWith("/") ? path : null;
}

/**
 * Converts inline Markdown to Pango markup, protecting code spans first so symbols like
 * `*`, `_`, and `~` inside backticks are never misinterpreted as emphasis.
 */
export function renderInlineMarkdown(
  text: string,
  pal: MarkdownPalette,
  fileLinksOut?: FileLinkRef[],
): string {
  const tokens: string[] = [];
  const stash = (markup: string): string => {
    const idx = tokens.length;
    tokens.push(markup);
    return `\u0000${idx}\u0000`;
  };

  // 1. Protect inline code spans first (supports double or single backticks)
  let out = text.replace(/``([^`\n]+?)``|`([^`\n]+)`/g, (_, dbl?: string, sgl?: string) => {
    const code = (dbl ?? sgl ?? "").trim();
    return stash(
      `<span font="monospace" background="${pal.codeBg}" foreground="${pal.code}">\u2009${escapePango(code)}\u2009</span>`,
    );
  });

  // 2. Protect markdown links `[label](url)` before emphasis so underscores in URLs/filenames aren't italicized
  out = out.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_, rawLabel: string, rawUrl: string) => {
    const label = rawLabel.trim();
    const filePath = extractFilePathFromUrl(rawUrl);
    if (filePath && fileLinksOut) {
      if (!fileLinksOut.some((f) => f.path === filePath)) {
        fileLinksOut.push({ label, path: filePath });
      }
    }
    return stash(`<span foreground="${pal.link}" weight="600" underline="single">${escapePango(label)}</span>`);
  });

  // 3. Escape remaining text for Pango XML safety
  out = escapePango(out);

  // 4. Bold+italic, bold, italic, strikethrough
  out = out.replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<b><i>$1</i></b>");
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>");
  out = out.replace(/(^|[^\w])__([^_\n]+?)__(?!\w)/g, "$1<b>$2</b>");
  out = out.replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, "$1<i>$2</i>");
  out = out.replace(/(^|[^_\w])_([^_\s][^_\n]*?)_(?!\w)/g, "$1<i>$2</i>");
  out = out.replace(/~~([^~\n]+?)~~/g, "<s>$1</s>");

  // 5. Restore stashed inline code & link spans
  return out.replace(/\u0000(\d+)\u0000/g, (_, idxStr: string) => tokens[Number(idxStr)] ?? "");
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  // Split on unescaped pipes
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.startsWith("-")) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "end" : "start");
  }
  return aligns;
}

function stripPangoTags(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Computes consistent proportional flex weights per column across header + all body rows
 * so every row aligns vertically to the exact pixel with `flexBasis: 0`.
 */
export function computeTableColumnWeights(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): number[] {
  const colCount = headers.length;
  if (colCount === 0) return [];
  const weights = new Array<number>(colCount).fill(6);
  for (let c = 0; c < colCount; c++) {
    let maxLen = stripPangoTags(headers[c] ?? "").length;
    for (const row of rows) {
      const len = stripPangoTags(row[c] ?? "").length;
      if (len > maxLen) maxLen = len;
    }
    // Clamp so short numeric columns remain readable and one huge prose column doesn't starve others.
    weights[c] = Math.max(7, Math.min(34, maxLen + 2));
  }
  return weights;
}

/**
 * Parses a full Markdown string into structured native Proscenium blocks.
 */
export function parseMarkdownBlocks(raw: string, pal: MarkdownPalette): ChatMarkdownBlock[] {
  const blocks: ChatMarkdownBlock[] = [];
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const links: FileLinkRef[] = [];
    const markup = paragraphLines
      .map((l) => renderInlineMarkdown(l, pal, links))
      .join("\n");
    blocks.push({ kind: "paragraph", markup, fileLinks: links });
    paragraphLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // 1. Fenced code block (``` or ~~~) — streaming-safe if unclosed
    const fenceMatch = /^\s*(```+|~~~+)\s*([a-zA-Z0-9_+#.-]*)\s*$/.exec(line);
    if (fenceMatch) {
      flushParagraph();
      const fenceChar = fenceMatch[1]![0]!;
      const fenceLen = fenceMatch[1]!.length;
      const lang = (fenceMatch[2] ?? "").trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closing = lines[i]!.trim();
        if (
          closing.length >= fenceLen &&
          closing.startsWith(fenceChar.repeat(fenceLen)) &&
          closing.replace(new RegExp(`\\${fenceChar}`, "g"), "").trim() === ""
        ) {
          break;
        }
        codeLines.push(lines[i]!);
        i++;
      }
      blocks.push({ kind: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // 2. Blank line
    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    // 3. ATX Heading (# .. ######)
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (headingMatch) {
      flushParagraph();
      const links: FileLinkRef[] = [];
      const titleText = headingMatch[2]!.replace(/\s+#+\s*$/, "");
      blocks.push({
        kind: "heading",
        level: headingMatch[1]!.length,
        markup: renderInlineMarkdown(titleText, pal, links),
        fileLinks: links,
      });
      continue;
    }

    // 4. Horizontal rule (---, ***, ___)
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushParagraph();
      blocks.push({ kind: "rule" });
      continue;
    }

    // 5. GFM Table (header row + separator row)
    if (line.includes("|") && i + 1 < lines.length) {
      const aligns = parseTableSeparator(lines[i + 1]!);
      if (aligns && aligns.length >= 1) {
        flushParagraph();
        const links: FileLinkRef[] = [];
        const rawHeaders = splitTableRow(line);
        const colCount = Math.max(rawHeaders.length, aligns.length);
        const normAligns: TableAlign[] = Array.from({ length: colCount }, (_, c) => aligns[c] ?? "start");
        const headers = Array.from({ length: colCount }, (_, c) =>
          renderInlineMarkdown(rawHeaders[c] ?? "", pal, links),
        );
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i]!;
          if (!rowLine.trim() || !rowLine.includes("|")) {
            i--;
            break;
          }
          const rawCells = splitTableRow(rowLine);
          rows.push(
            Array.from({ length: colCount }, (_, c) =>
              renderInlineMarkdown(rawCells[c] ?? "", pal, links),
            ),
          );
          i++;
        }
        blocks.push({ kind: "table", headers, aligns: normAligns, rows, fileLinks: links });
        continue;
      }
    }

    // 6. Blockquote / GitHub Alert (`> ...`)
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ""));
        i++;
      }
      i--;
      let alert: AlertKind | undefined;
      if (quoteLines.length > 0) {
        const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(
          quoteLines[0]!.trim(),
        );
        if (alertMatch) {
          alert = alertMatch[1]!.toLowerCase() as AlertKind;
          if (alertMatch[2]!.trim()) quoteLines[0] = alertMatch[2]!.trim();
          else quoteLines.shift();
        }
      }
      const links: FileLinkRef[] = [];
      const markup = quoteLines
        .map((l) => renderInlineMarkdown(l, pal, links))
        .join("\n")
        .trim();
      blocks.push({ kind: "quote", alert, markup, fileLinks: links });
      continue;
    }

    // 7. Bullet, ordered, or task list
    const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (listMatch) {
      flushParagraph();
      const ordered = /^\d/.test(listMatch[2]!);
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const cur = lines[i]!;
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(cur);
        if (m) {
          const indentSpaces = m[1]!.replace(/\t/g, "  ").length;
          const depth = Math.min(3, Math.floor(indentSpaces / 2));
          const isOrd = /^\d/.test(m[2]!);
          const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]!);
          const links: FileLinkRef[] = [];
          const body = task ? task[2]! : m[3]!;
          items.push({
            marker: task ? (task[1] === " " ? "☐" : "☑") : isOrd ? m[2]!.replace(")", ".") : "•",
            checked: task ? task[1] !== " " : undefined,
            depth,
            markup: renderInlineMarkdown(body, pal, links),
            fileLinks: links,
          });
          i++;
          continue;
        }
        // Continuation line indented under previous list item
        if (items.length > 0 && /^\s{2,}\S/.test(cur) && !/^\s*(```|~~~|>)/.test(cur)) {
          const last = items[items.length - 1]!;
          last.markup += `\n${renderInlineMarkdown(cur.trim(), pal, last.fileLinks)}`;
          i++;
          continue;
        }
        i--;
        break;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }

    // 8. Normal paragraph line
    paragraphLines.push(line);
  }

  flushParagraph();
  return blocks;
}

// ---------------------------------------------------------------------------
// Lightweight GPU Pango Syntax Highlighter for Fenced Code Blocks
// ---------------------------------------------------------------------------

const KEYWORDS_COMMON = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
  "switch", "case", "break", "continue", "default", "try", "catch", "finally", "throw",
  "new", "class", "extends", "implements", "interface", "type", "enum", "import", "export",
  "from", "as", "async", "await", "yield", "typeof", "instanceof", "in", "of", "void",
  "null", "undefined", "true", "false", "this", "super", "readonly", "public", "private",
  "static", "struct", "typedef", "sizeof", "extern", "inline", "volatile", "unsigned",
  "signed", "int", "long", "short", "char", "float", "double", "bool", "auto", "fn",
  "pub", "mod", "use", "impl", "trait", "match", "mut", "ref", "where", "crate", "self",
  "def", "lambda", "with", "pass", "elif", "None", "True", "False", "and", "or", "not",
  "go", "defer", "chan", "select", "package", "func", "map", "range", "then", "fi", "done",
  "esac", "local", "echo", "exit", "set",
]);

function highlightCodeLine(line: string, lang: string, pal: MarkdownPalette): string {
  // Unified diff highlighting
  if (lang === "diff" || lang === "patch") {
    if (line.startsWith("+++") || line.startsWith("---")) {
      return `<b><span foreground="${pal.muted}">${escapePango(line)}</span></b>`;
    }
    if (line.startsWith("@@")) {
      return `<span foreground="${pal.synDiffHunk}">${escapePango(line)}</span>`;
    }
    if (line.startsWith("+")) {
      return `<span foreground="${pal.synDiffAdd}">${escapePango(line)}</span>`;
    }
    if (line.startsWith("-")) {
      return `<span foreground="${pal.synDiffDel}">${escapePango(line)}</span>`;
    }
    return escapePango(line);
  }

  const isHashComment = lang === "py" || lang === "python" || lang === "sh" || lang === "bash" || lang === "zsh" || lang === "yaml" || lang === "yml" || lang === "toml";
  const isJson = lang === "json" || lang === "jsonc";
  let out = "";
  let i = 0;
  const n = line.length;

  while (i < n) {
    const ch = line[i]!;

    // Single-line comments (`//` or `#`)
    if (!isJson && ch === "/" && line[i + 1] === "/") {
      out += `<span foreground="${pal.synComment}">${escapePango(line.slice(i))}</span>`;
      break;
    }
    if (isHashComment && ch === "#") {
      out += `<span foreground="${pal.synComment}">${escapePango(line.slice(i))}</span>`;
      break;
    }
    // Block comment on same line (`/* ... */`)
    if (!isJson && ch === "/" && line[i + 1] === "*") {
      const end = line.indexOf("*/", i + 2);
      const slice = end >= 0 ? line.slice(i, end + 2) : line.slice(i);
      out += `<span foreground="${pal.synComment}">${escapePango(slice)}</span>`;
      i += slice.length;
      continue;
    }

    // Strings ("...", '...', `...`)
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < n) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      const str = line.slice(i, j);
      // JSON object key vs string value
      const isJsonKey = isJson && ch === '"' && /^\s*:/.test(line.slice(j));
      const col = isJsonKey ? pal.synFunc : pal.synString;
      out += `<span foreground="${col}">${escapePango(str)}</span>`;
      i = j;
      continue;
    }

    // Numbers (hex or decimal)
    if (/\d/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxX._]/.test(line[j]!)) j++;
      out += `<span foreground="${pal.synNumber}">${escapePango(line.slice(i, j))}</span>`;
      i = j;
      continue;
    }

    // Identifiers / keywords / types / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j]!)) j++;
      const word = line.slice(i, j);
      if (KEYWORDS_COMMON.has(word)) {
        out += `<span foreground="${pal.synKeyword}">${escapePango(word)}</span>`;
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        out += `<span foreground="${pal.synType}">${escapePango(word)}</span>`;
      } else if (line[j] === "(") {
        out += `<span foreground="${pal.synFunc}">${escapePango(word)}</span>`;
      } else {
        out += escapePango(word);
      }
      i = j;
      continue;
    }

    out += escapePango(ch);
    i++;
  }

  return out;
}

/**
 * Produces Pango markup for a fenced code block with GPU-batched per-token syntax coloring.
 */
export function highlightCodeToPango(code: string, lang: string, pal: MarkdownPalette): string {
  const norm = lang.trim().toLowerCase();
  if (!norm || norm === "text" || norm === "txt" || norm === "plain") {
    return escapePango(code);
  }
  return code
    .split("\n")
    .map((line) => highlightCodeLine(line, norm, pal))
    .join("\n");
}
