import assert from "node:assert/strict";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  encodeClaudeProjectDir,
  extractLiveCliPeek,
  extractToolDiff,
  humanizeToolName,
  parseAntigravityJsonl,
  parseClaudeJsonl,
  parseCodexJsonl,
  parseTmuxCapture,
  watchTranscriptSession,
} from "./transcript.ts";
import { detectProcessAgentAndSession, isTerminalAppId, parseAgentAppId } from "./personas.ts";

test("encodeClaudeProjectDir matches Claude project directory naming", () => {
  assert.equal(encodeClaudeProjectDir("/home/sho/fun/proscenium"), "-home-sho-fun-proscenium");
  assert.equal(
    encodeClaudeProjectDir("/home/sho/fun/Lean-blaster/.claude/worktrees/foo/"),
    "-home-sho-fun-Lean-blaster--claude-worktrees-foo",
  );
});

test("parseClaudeJsonl pairs tool_use calls with tool_result outputs and preserves thinking", () => {
  const sample = [
    JSON.stringify({
      type: "user",
      uuid: "u1",
      cwd: "/home/sho/fun/proscenium",
      timestamp: "2026-12-02T17:00:00Z",
      message: { role: "user", content: "Fix the scroll bug in src/input.c" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "a1",
      timestamp: "2026-12-02T17:00:02Z",
      message: {
        role: "assistant",
        model: "claude-opus-5-5",
        usage: { input_tokens: 1200, output_tokens: 340 },
        content: [
          { type: "thinking", thinking: "Let me inspect src/input.c first." },
          { type: "tool_use", id: "call_1", name: "Read", input: { file_path: "/home/sho/fun/proscenium/src/input.c" } },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      uuid: "u2",
      timestamp: "2026-12-02T17:00:03Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "call_1", content: "int main() { return 0; }" }],
      },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "a2",
      timestamp: "2026-12-02T17:00:05Z",
      message: {
        role: "assistant",
        model: "claude-opus-5-5",
        content: [{ type: "text", text: "Found it — fixed the scroll delta calculation." }],
      },
    }),
  ].join("\n");

  const session = parseClaudeJsonl(sample, { sessionId: "s1" });
  assert.equal(session.source, "claude");
  assert.equal(session.model, "claude-opus-5-5");
  assert.equal(session.title, "Fix the scroll bug in src/input.c");
  assert.equal(session.turns.length, 2);
  assert.equal(session.turns[0].role, "user");
  assert.equal(session.turns[1].role, "assistant");
  assert.equal(session.turns[1].blocks.length, 3);
  assert.equal(session.turns[1].blocks[0].kind, "thinking");
  assert.equal(session.turns[1].blocks[1].kind, "tool");
  assert.equal(session.turns[1].blocks[1].name, "Read");
  assert.equal(session.turns[1].blocks[1].filePath, "/home/sho/fun/proscenium/src/input.c");
  assert.equal(session.turns[1].blocks[1].status, "done");
  assert.equal(session.turns[1].blocks[1].output, "int main() { return 0; }");
  assert.equal(session.turns[1].blocks[2].kind, "text");
});

test("parseCodexJsonl extracts reasoning, tool calls/outputs, and assistant replies", () => {
  const sample = [
    JSON.stringify({ type: "session_meta", payload: { cwd: "/home/sho/fun/proscenium", model: "gpt-5.4" } }),
    JSON.stringify({
      type: "response_item",
      timestamp: "2026-12-02T17:01:00Z",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Run the unit tests" }],
      },
    }),
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "reasoning",
        summary: [{ type: "summary_text", text: "Running npm test in sdk/" }],
      },
    }),
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "fc_1",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "cd sdk && npm test" }),
      },
    }),
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "fc_1",
        output: "pass 67\nfail 0",
      },
    }),
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "All 67 tests pass." }],
      },
    }),
  ].join("\n");

  const session = parseCodexJsonl(sample);
  assert.equal(session.source, "codex");
  assert.equal(session.model, "gpt-5.4");
  assert.equal(session.turns.length, 2);
  assert.equal(session.turns[1].blocks.length, 3);
  assert.equal(session.turns[1].blocks[1].kind, "tool");
  assert.equal(session.turns[1].blocks[1].summary, "cd sdk && npm test");
  assert.equal(session.turns[1].blocks[1].status, "done");
  assert.equal(session.turns[1].blocks[1].output, "pass 67\nfail 0");
});

test("parseTmuxCapture strips ANSI escapes cleanly", () => {
  const session = parseTmuxCapture("\x1b[32msho@host\x1b[0m:~$ echo hi\nhi\n", {
    sessionId: "ag_shell_1",
    cwd: "/home/sho",
    label: "Shell",
  });
  assert.equal(session.source, "tmux");
  assert.equal(session.turns.length, 1);
  assert.equal(session.turns[0].blocks[0].text, "sho@host:~$ echo hi\nhi");
});

test("parseAntigravityJsonl extracts user prompts, thinking, tool calls/outputs, and responses", () => {
  const sample = [
    JSON.stringify({
      type: "USER_INPUT",
      created_at: "2026-12-02T23:21:17Z",
      content: "<USER_REQUEST>\nBuild native chat view\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>",
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-02T23:21:20Z",
      model: "gemini-4-neon-high",
      input_tokens: 1000,
      output_tokens: 200,
      thinking: "Inspecting local transcripts first.",
      tool_calls: [{ name: "read_file", arguments: { Path: "/home/sho/fun/proscenium/src/render.c" } }],
    }),
    JSON.stringify({
      type: "GENERIC",
      created_at: "2026-12-02T23:21:21Z",
      content: "Showing lines 1-50 of 2093",
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-02T23:21:25Z",
      model: "gemini-4-neon-high",
      content: "Native chat view is live!",
    }),
  ].join("\n");

  const session = parseAntigravityJsonl(sample, { sessionId: "conv-1" });
  assert.equal(session.source, "antigravity");
  assert.equal(session.model, "gemini-4-neon-high");
  assert.equal(session.title, "Build native chat view");
  assert.equal(session.turns.length, 2);
  assert.equal(session.turns[1].blocks.length, 3);
  assert.equal(session.turns[1].blocks[1].kind, "tool");
  assert.equal(session.turns[1].blocks[1].filePath, "/home/sho/fun/proscenium/src/render.c");
  assert.equal(session.turns[1].blocks[1].status, "done");
  assert.equal(session.turns[1].blocks[2].text, "Native chat view is live!");
});

test("watchTranscriptSession streams appended JSONL lines via inotify and handles split chunks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proscenium-transcript-"));
  const filePath = join(dir, "live.jsonl");
  const line1 = JSON.stringify({
    type: "user",
    uuid: "u1",
    cwd: "/home/sho/fun/proscenium",
    timestamp: "2026-12-02T18:00:00Z",
    message: { role: "user", content: "Hello streaming" },
  });
  await writeFile(filePath, `${line1}\n`, "utf8");

  const updates = [];
  let waitResolve = null;
  const waitForTurns = (count) =>
    new Promise((resolve, reject) => {
      if (updates.at(-1)?.session.turns.length >= count) {
        resolve(updates.at(-1));
        return;
      }
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${count} turns`)), 2000);
      waitResolve = (u) => {
        if (u.session.turns.length >= count) {
          clearTimeout(timer);
          waitResolve = null;
          resolve(u);
        }
      };
    });

  const stop = watchTranscriptSession(
    {
      summary: {
        source: "claude",
        sessionId: "live",
        title: "live",
        cwd: "/home/sho/fun/proscenium",
        updatedAt: Date.now(),
        sourcePath: filePath,
      },
      cwd: "/home/sho/fun/proscenium",
      label: "Claude",
    },
    (u) => {
      updates.push(u);
      waitResolve?.(u);
    },
  );

  try {
    const first = await waitForTurns(1);
    assert.equal(first.transport, "stream");
    assert.equal(first.session.turns.length, 1);
    assert.equal(first.session.turns[0].blocks[0].text, "Hello streaming");

    // Append a line split across two writes to verify partial-line buffering
    const line2 = JSON.stringify({
      type: "assistant",
      uuid: "a1",
      timestamp: "2026-12-02T18:00:01Z",
      message: {
        role: "assistant",
        model: "claude-opus-5-5",
        content: [{ type: "text", text: "Streamed via inotify!" }],
      },
    });
    const mid = Math.floor(line2.length / 2);
    await appendFile(filePath, line2.slice(0, mid), "utf8");
    await new Promise((r) => setTimeout(r, 60));
    await appendFile(filePath, `${line2.slice(mid)}\n`, "utf8");

    const second = await waitForTurns(2);
    assert.equal(second.transport, "stream");
    assert.equal(second.session.turns.length, 2);
    assert.equal(second.session.turns[1].blocks[0].text, "Streamed via inotify!");
  } finally {
    stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractLiveCliPeek filters TUI chrome and returns the latest meaningful status line", () => {
  const pane = [
    "\x1b[32m✔ 68 tests pass\x1b[0m",
    "✳ Running npm test in sdk/ (12s)",
    "────────────────────────────────────",
    "❯ ",
    "  ? for shortcuts · shift+tab to cycle · esc to interrupt",
  ].join("\n");
  assert.equal(extractLiveCliPeek(pane), "✳ Running npm test in sdk/ (12s)");
});

test("isTerminalAppId and parseAgentAppId exclude non-terminal GUI apps from Chat mode", () => {
  assert.equal(isTerminalAppId("proscenium.agent/claude/ag_claude_1"), true);
  assert.equal(isTerminalAppId("foot"), true);
  assert.equal(isTerminalAppId("com.mitchellh.ghostty"), true);
  assert.equal(isTerminalAppId("chromium"), false);
  assert.equal(isTerminalAppId("firefox"), false);
  assert.equal(isTerminalAppId("dev.zed.Zed"), false);
  // A browser window titled "Claude - Anthropic" must NOT be classified as a terminal agent!
  assert.deepEqual(parseAgentAppId("chromium", "Claude - Anthropic"), { kind: "app", sessionId: null });
  assert.deepEqual(parseAgentAppId("foot", "Claude Code"), { kind: "claude", sessionId: null });
});

test("detectProcessAgentAndSession identifies running harness and exact pinned transcript UUID per pane", () => {
  assert.deepEqual(
    detectProcessAgentAndSession(
      ["sh -lc exec /bin/bash -l", "agy --dangerously-skip-permissions"],
      ["/home/sho/.gemini/antigravity-cli/conversations/aba4a5ec-c99f-40dd-9f47-54c7b087a8ca.db"],
    ),
    { detectedAgentKind: "antigravity", pinnedTranscriptId: "aba4a5ec-c99f-40dd-9f47-54c7b087a8ca" },
  );
  assert.deepEqual(
    detectProcessAgentAndSession(
      ["/bin/bash -l", "claude --resume 42543cea-e487-47a8-987c-ebba0c378349"],
      [],
    ),
    { detectedAgentKind: "claude", pinnedTranscriptId: "42543cea-e487-47a8-987c-ebba0c378349" },
  );
  assert.deepEqual(
    detectProcessAgentAndSession(["/bin/bash -l", "nvim src/render.c"], []),
    { detectedAgentKind: null, pinnedTranscriptId: null },
  );
});

test("humanizeToolName maps raw harness tool identifiers to crisp display names", () => {
  assert.equal(humanizeToolName("read_file"), "Read");
  assert.equal(humanizeToolName("edit_file"), "Edit");
  assert.equal(humanizeToolName("write_file"), "Write");
  assert.equal(humanizeToolName("run_command"), "Run");
  assert.equal(humanizeToolName("exec_command"), "Run");
  assert.equal(humanizeToolName("Bash"), "Run");
  assert.equal(humanizeToolName("grep_search"), "Search");
  assert.equal(humanizeToolName("update_steps"), "Steps");
});

test("extractToolDiff extracts line-by-line diffs from Edit, Target/Replacement, Edits[], and write_file", () => {
  const claudeEdit = extractToolDiff("Edit", {
    old_string: "const a = 1;\nconst b = 2;",
    new_string: "const a = 1;\nconst b = 3;\nconst c = 4;",
  });
  assert.ok(claudeEdit);
  assert.equal(claudeEdit.removed, 1);
  assert.equal(claudeEdit.added, 2);
  assert.ok(claudeEdit.lines.some((l) => l.kind === "del" && l.text === "const b = 2;"));
  assert.ok(claudeEdit.lines.some((l) => l.kind === "add" && l.text === "const c = 4;"));

  const multiEdit = extractToolDiff("edit_file", {
    Edits: [
      { Target: "foo()", Replacement: "bar()\nbaz()" },
      { Target: "oldVal", Replacement: "newVal" },
    ],
  });
  assert.ok(multiEdit);
  assert.equal(multiEdit.removed, 2);
  assert.equal(multiEdit.added, 3);

  const writeDiff = extractToolDiff("write_file", {
    Path: "/tmp/a.ts",
    Content: "export const x = 1;\nexport const y = 2;",
  });
  assert.ok(writeDiff);
  assert.equal(writeDiff.added, 2);
  assert.equal(writeDiff.removed, 0);
});
