import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkspaceMenuItems, normalizeDir, resolveOwnerWorkspace } from "./workspace.ts";

test("normalizeDir and resolveOwnerWorkspace isolate worktrees and match deepest owning workspace", () => {
  assert.equal(normalizeDir("/home/sho/fun/proscenium///"), "/home/sho/fun/proscenium");
  assert.equal(normalizeDir("/"), "/");

  const known = [
    "/home/sho",
    "/home/sho/fun/proscenium",
    "/home/sho/fun/proscenium/.claude/worktrees/agent-abdddfe9030cb9d3e",
    "/home/sho/fun/proscenium-ui-refinement",
    "/home/sho/fun/damp",
  ];

  // Exact match wins over parent prefix
  assert.equal(
    resolveOwnerWorkspace(
      "/home/sho/fun/proscenium/.claude/worktrees/agent-abdddfe9030cb9d3e",
      known,
      "/home/sho/fun/proscenium",
    ),
    "/home/sho/fun/proscenium/.claude/worktrees/agent-abdddfe9030cb9d3e",
  );

  // Unknown nested worktree does NOT get claimed by parent main repo
  assert.equal(
    resolveOwnerWorkspace(
      "/home/sho/fun/proscenium/.claude/worktrees/unlisted-agent",
      ["/home/sho/fun/proscenium"],
      "/home/sho/fun/proscenium-ui-refinement",
    ),
    "/home/sho/fun/proscenium-ui-refinement",
  );

  // Deepest subdirectory match resolves cleanly
  assert.equal(
    resolveOwnerWorkspace(
      "/home/sho/fun/proscenium/sdk/src",
      known,
      "/home/sho/fun/damp",
    ),
    "/home/sho/fun/proscenium",
  );
  assert.equal(
    resolveOwnerWorkspace("/home/sho/fun/damp/src", known, "/home/sho/fun/proscenium"),
    "/home/sho/fun/damp",
  );
});

test("buildWorkspaceMenuItems puts distinct projects first and omits linked git worktrees", () => {
  const items = buildWorkspaceMenuItems({
    activeWorkspace: "/home/sho/fun/proscenium-ui-refinement",
    activeMainRoot: "/home/sho/fun/proscenium",
    activeRepoWorktreePaths: new Set([
      "/home/sho/fun/proscenium",
      "/home/sho/fun/proscenium-ui-refinement",
      "/home/sho/fun/proscenium/.claude/worktrees/agent-a31a6129dbd8c9e29",
    ]),
    discovered: [
      { path: "/home/sho/fun/proscenium", label: "proscenium" },
      { path: "/home/sho/fun/damp", label: "damp" },
      { path: "/home/sho", label: "~ Home" },
    ],
    recentWorkspaces: [
      "/home/sho/fun/proscenium-ui-refinement",
      "/home/sho/fun/other-proj",
    ],
    tabCounts: new Map([
      ["/home/sho/fun/proscenium", 2],
      ["/home/sho/fun/damp", 1],
    ]),
    homeDir: "/home/sho",
  });

  assert.deepEqual(
    items.map((i) => ({ path: i.path, label: i.label, checked: i.checked, detail: i.detail })),
    [
      { path: "/home/sho/fun/proscenium", label: "proscenium", checked: true, detail: "2 tabs" },
      { path: "/home/sho/fun/damp", label: "damp", checked: false, detail: "1 tab" },
      { path: "/home/sho", label: "~ Home", checked: false, detail: undefined },
      { path: "/home/sho/fun/other-proj", label: "other-proj", checked: false, detail: undefined },
    ],
  );
});
