import assert from "node:assert/strict";
import test from "node:test";
import {
  formatHeadLabel,
  formatLinkedWorktreeLabel,
  formatSyncBadge,
  inspectRepo,
  parseAheadBehind,
  parseBranchesOutput,
  parseUpstreamTrack,
  parseWorktreePorcelain,
} from "./git.ts";

test("parseWorktreePorcelain parses main, linked sibling, nested agent worktrees, and detached flags", () => {
  const raw = [
    "worktree /home/sho/fun/proscenium",
    "HEAD eb3dbe4aa6b5010faf576e5206979a0306c888b2",
    "branch refs/heads/webremote",
    "",
    "worktree /home/sho/fun/proscenium-ui-refinement",
    "HEAD 0d3d0b1379fdf0bf3539eb89ecb73da63466222b",
    "branch refs/heads/ui-refinement",
    "locked reason here",
    "",
    "worktree /home/sho/fun/proscenium/.claude/worktrees/agent-abc123",
    "HEAD 67aacf2d1db5d793f08f4a8542deb79b779507d9",
    "detached",
    "prunable gitdir file points to non-existent location",
  ].join("\n");

  const list = parseWorktreePorcelain(raw, "/home/sho/fun/proscenium-ui-refinement");
  assert.equal(list.length, 3);

  assert.equal(list[0].isMain, true);
  assert.equal(list[0].isCurrent, false);
  assert.equal(list[0].branch, "webremote");
  assert.equal(list[0].shortHead, "eb3dbe4");

  assert.equal(list[1].isMain, false);
  assert.equal(list[1].isCurrent, true);
  assert.equal(list[1].branch, "ui-refinement");
  assert.equal(list[1].locked, true);

  assert.equal(list[2].isMain, false);
  assert.equal(list[2].branch, null);
  assert.equal(list[2].detached, true);
  assert.equal(list[2].prunable, true);
  assert.equal(list[2].shortHead, "67aacf2");
});

test("parseBranchesOutput sorts current -> worktree-backed -> newest and maps upstream counts", () => {
  const worktrees = parseWorktreePorcelain(
    [
      "worktree /repo/app",
      "HEAD 1111111",
      "branch refs/heads/main",
      "",
      "worktree /repo/app-feat",
      "HEAD 2222222",
      "branch refs/heads/feat/x",
    ].join("\n"),
    "/repo/app",
  );

  const rawBranches = [
    "old-branch\t\t\t1000",
    "feat/x\torigin/feat/x\tahead 2, behind 1\t1500",
    "recent-local\torigin/recent\tbehind 3\t2000",
    "main\torigin/main\tahead 1\t1200",
  ].join("\n");

  const sorted = parseBranchesOutput(rawBranches, worktrees, "main");
  assert.deepEqual(
    sorted.map((b) => b.name),
    ["main", "feat/x", "recent-local", "old-branch"],
  );
  assert.equal(sorted[0].isCurrent, true);
  assert.equal(sorted[0].ahead, 1);
  assert.equal(sorted[1].worktreePath, "/repo/app-feat");
  assert.deepEqual({ a: sorted[1].ahead, b: sorted[1].behind }, { a: 2, b: 1 });
  assert.deepEqual({ a: sorted[2].ahead, b: sorted[2].behind }, { a: 0, b: 3 });

  assert.deepEqual(parseAheadBehind("2\t5\n"), { ahead: 5, behind: 2 });
  assert.deepEqual(parseUpstreamTrack("ahead 4, behind 2"), { ahead: 4, behind: 2 });
});

test("formatting helpers match Zed worktree/branch display conventions", () => {
  assert.equal(
    formatHeadLabel({ branch: "webremote", shortHead: "eb3dbe4", detached: false, operation: null }),
    "webremote",
  );
  assert.equal(
    formatHeadLabel({ branch: null, shortHead: "eb3dbe4", detached: true, operation: "rebasing" }),
    "@eb3dbe4 (rebasing)",
  );
  assert.equal(formatSyncBadge(0, 0), null);
  assert.equal(formatSyncBadge(3, 0), "↑3");
  assert.equal(formatSyncBadge(2, 1), "↑2 ↓1");
  assert.equal(formatLinkedWorktreeLabel("proscenium", "proscenium-ui-refinement"), "ui-refinement");
  assert.equal(formatLinkedWorktreeLabel("proscenium", "agent-a31a"), "agent-a31a");
});

test("inspectRepo reads live proscenium repo and detects non-repo paths cleanly", async () => {
  const snap = await inspectRepo("/home/sho/fun/proscenium/examples/agents");
  assert.equal(snap.isRepo, true);
  assert.equal(snap.root, "/home/sho/fun/proscenium");
  assert.ok(snap.repoName.length > 0);
  assert.ok(snap.worktrees.length >= 1);
  assert.ok(snap.headLabel);
  assert.ok(snap.branches.length >= 1);

  const nonRepo = await inspectRepo("/tmp");
  assert.equal(nonRepo.isRepo, false);
  assert.deepEqual(nonRepo.worktrees, []);
  assert.equal(nonRepo.headLabel, null);
});
