import assert from "node:assert/strict";
import test from "node:test";
import {
  computeTableColumnWeights,
  getMarkdownPalette,
  highlightCodeToPango,
  parseMarkdownBlocks,
  renderInlineMarkdown,
} from "./markdown.ts";

const pal = getMarkdownPalette(true);

test("renderInlineMarkdown protects code spans and extracts file:// links cleanly", () => {
  const links = [];
  const markup = renderInlineMarkdown(
    "Check `a * b_c` in [AgentChatView.tsx](file:///home/sho/fun/proscenium/examples/agents/AgentChatView.tsx#L10-L20) with **bold**, *italic*, and ~~old~~.",
    pal,
    links,
  );
  assert.ok(markup.includes(`font="monospace"`), "renders inline code in monospace");
  assert.ok(markup.includes("a * b_c"), "preserves asterisks/underscores inside code spans");
  assert.ok(!markup.includes("<i>b"), "does not italicize inside code spans");
  assert.ok(markup.includes("<b>bold</b>"));
  assert.ok(markup.includes("<i>italic</i>"));
  assert.ok(markup.includes("<s>old</s>"));
  assert.ok(markup.includes(`weight="600" underline="single">AgentChatView.tsx</span>`));
  assert.ok(markup.includes(`background="${pal.codeBg}"`), "renders inline code background pill");
  assert.deepEqual(links, [
    { label: "AgentChatView.tsx", path: "/home/sho/fun/proscenium/examples/agents/AgentChatView.tsx" },
  ]);
});

test("parseMarkdownBlocks parses headings, GFM tables, alerts, nested task lists, rules, and streaming fences", () => {
  const md = [
    "## Benchmark Results",
    "",
    "| Metric | Before | After |",
    "|---|---:|:---:|",
    "| **Leaf** | 2.43 ms | `0.19 ms` |",
    "| Scroll | 0.56 ms | 0.25 ms |",
    "",
    "> [!TIP]",
    "> Fast GPU **glyph** batching works automatically.",
    "",
    "- [x] Build parser",
    "  - Nested detail line",
    "- [ ] Verify screenshot",
    "",
    "---",
    "",
    "```ts",
    'const speed = 12.9; // speedup',
  ].join("\n");

  const blocks = parseMarkdownBlocks(md, pal);
  assert.equal(blocks.length, 6);

  assert.equal(blocks[0].kind, "heading");
  assert.equal(blocks[0].level, 2);

  assert.equal(blocks[1].kind, "table");
  assert.deepEqual(blocks[1].aligns, ["start", "end", "center"]);
  assert.equal(blocks[1].headers.length, 3);
  assert.equal(blocks[1].rows.length, 2);
  assert.ok(blocks[1].rows[0][0].includes("<b>Leaf</b>"));
  assert.ok(blocks[1].rows[0][2].includes(`font="monospace"`));

  assert.equal(blocks[2].kind, "quote");
  assert.equal(blocks[2].alert, "tip");
  assert.ok(blocks[2].markup.includes("<b>glyph</b>"));

  assert.equal(blocks[3].kind, "list");
  assert.equal(blocks[3].items.length, 3);
  assert.equal(blocks[3].items[0].checked, true);
  assert.equal(blocks[3].items[0].marker, "☑");
  assert.equal(blocks[3].items[1].depth, 1);
  assert.equal(blocks[3].items[2].checked, false);

  assert.equal(blocks[4].kind, "rule");

  // Unclosed fence (mid-stream) still parses cleanly as a code block
  assert.equal(blocks[5].kind, "code");
  assert.equal(blocks[5].lang, "ts");
  assert.ok(blocks[5].code.includes("const speed = 12.9"));
});

test("highlightCodeToPango highlights TS keywords/strings/comments and unified diffs", () => {
  const ts = highlightCodeToPango('const x = "hi"; // note\nreturn Box(42);', "ts", pal);
  assert.ok(ts.includes(`foreground="${pal.synKeyword}">const</span>`));
  assert.ok(ts.includes(`foreground="${pal.synString}">"hi"</span>`));
  assert.ok(ts.includes(`foreground="${pal.synComment}">// note</span>`));
  assert.ok(ts.includes(`foreground="${pal.synType}">Box</span>`));
  assert.ok(ts.includes(`foreground="${pal.synNumber}">42</span>`));

  const diff = highlightCodeToPango("@@ -1,2 +1,2 @@\n-old\n+new", "diff", pal);
  assert.ok(diff.includes(`foreground="${pal.synDiffHunk}">@@ -1,2 +1,2 @@</span>`));
  assert.ok(diff.includes(`foreground="${pal.synDiffDel}">-old</span>`));
  assert.ok(diff.includes(`foreground="${pal.synDiffAdd}">+new</span>`));
});

test("computeTableColumnWeights allocates proportional weights stripping Pango tags", () => {
  const weights = computeTableColumnWeights(
    ["Benchmark", "Before p50", "After p50"],
    [
      ["<b>Leaf text update (804 nodes)</b>", "2.434 ms", "<b>0.189 ms</b>"],
      ["ScrollView continuous scroll", "0.562 ms", "0.252 ms"],
    ],
  );
  assert.equal(weights.length, 3);
  assert.ok(weights[0] > weights[1] * 2, `first column (${weights[0]}) should get wider share than numeric col (${weights[1]})`);
  assert.equal(weights[1], weights[2] + 1);
});
