import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWorkspaceMenuItems,
  expandWorkspacePath,
  mergeWorkspaceOptions,
  normalizeDir,
  resolveOwnerWorkspace,
} from "./workspace.ts";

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

test("added/saved and recent workspaces never disappear when switching away even with 12+ discovered dirs", () => {
  assert.equal(expandWorkspacePath("~/projects/new-app///", "/home/sho"), "/home/sho/projects/new-app");
  assert.equal(expandWorkspacePath("~", "/home/sho"), "/home/sho");

  const discovered = Array.from({ length: 14 }, (_, i) => ({
    path: `/home/sho/fun/repo-${i}`,
    label: `repo-${i}`,
  }));

  // User added "/home/sho/work/custom-ws" and opened "/home/sho/work/recent-ws", then switched back to repo-0
  const items = buildWorkspaceMenuItems({
    activeWorkspace: "/home/sho/fun/repo-0",
    activeMainRoot: null,
    activeRepoWorktreePaths: new Set(),
    discovered,
    savedWorkspaces: ["~/work/custom-ws"],
    recentWorkspaces: ["/home/sho/work/recent-ws"],
    tabCounts: new Map(),
    homeDir: "/home/sho",
    maxItems: 10,
  });

  const paths = items.map((i) => i.path);
  assert.equal(paths[0], "/home/sho/fun/repo-0");
  assert.equal(paths[1], "/home/sho/work/custom-ws");
  assert.equal(items[1].saved, true);
  assert.ok(paths.includes("/home/sho/work/recent-ws"), "recent workspace must not be evicted by discovered dirs");
  assert.equal(items.length, 10);

  const merged = mergeWorkspaceOptions({
    activeWorkspace: "/home/sho/fun/repo-0",
    savedWorkspaces: ["~/work/custom-ws"],
    recentWorkspaces: ["/home/sho/work/recent-ws"],
    discovered,
    homeDir: "/home/sho",
    limit: 8,
  });
  assert.equal(merged[0].path, "/home/sho/fun/repo-0");
  assert.equal(merged[1].path, "/home/sho/work/custom-ws");
  assert.equal(merged[2].path, "/home/sho/work/recent-ws");
});
