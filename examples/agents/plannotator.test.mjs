import assert from "node:assert/strict";
import test from "node:test";
import {
  formatPlannotatorLabel,
  isLocalPlannotatorUrl,
  isPlannotatorTabId,
  mergePlannotatorSessions,
  parsePlannotatorDecisionJson,
  parsePlannotatorInboxStatusJson,
  parsePlannotatorSessionsJson,
  parsePlannotatorTabId,
  plannotatorTabId,
} from "./plannotator.ts";

test("parsePlannotatorSessionsJson parses active local sessions and rejects non-local URLs", () => {
  const raw = JSON.stringify([
    {
      index: 1,
      mode: "review",
      target: "/home/sho/fun/proscenium",
      url: "http://localhost:43891",
      port: 43891,
      pid: 283371,
      project: "proscenium",
      label: "review-proscenium",
      startedAt: "2026-12-02T20:33:44.403Z",
    },
    {
      index: 2,
      mode: "plan",
      target: "/home/sho/fun/proscenium",
      url: "http://127.0.0.1:43892",
      port: 43892,
      pid: 283399,
      project: "proscenium",
    },
    {
      index: 3,
      mode: "annotate",
      target: "/home/sho/fun/proscenium/README.md",
      url: "https://evil.example.com:9999",
      port: 9999,
      pid: 123,
    },
  ]);

  const sessions = parsePlannotatorSessionsJson(raw);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].id, "port-43891");
  assert.equal(sessions[0].label, "Diff · proscenium");
  assert.equal(sessions[0].ephemeral, true);
  assert.equal(sessions[1].id, "port-43892");
  assert.equal(sessions[1].label, "Plan · proscenium");

  assert.equal(isLocalPlannotatorUrl("http://localhost:43891"), true);
  assert.equal(isLocalPlannotatorUrl("http://127.0.0.1:19432/thread/1"), true);
  assert.equal(isLocalPlannotatorUrl("https://evil.example.com"), false);
  assert.equal(isLocalPlannotatorUrl("javascript:alert(1)"), false);
});

test("parsePlannotatorDecisionJson extracts structured review feedback even with trailing logs", () => {
  const withLogs = [
    "Plannotator listening at http://localhost:43891",
    '{"decision":"annotated","message":"Please keep the PBO fallback intact."}',
  ].join("\n");
  const parsed = parsePlannotatorDecisionJson(withLogs);
  assert.deepEqual(parsed, {
    decision: "annotated",
    message: "Please keep the PBO fallback intact.",
  });

  const approved = parsePlannotatorDecisionJson('{"decision":"approved","message":""}');
  assert.deepEqual(approved, { decision: "approved", message: "" });
  assert.equal(parsePlannotatorDecisionJson("not json"), null);
});

test("mergePlannotatorSessions reconciles instant opener URLs, polled sessions, and persistent inbox", () => {
  const now = 10_000;
  const polled = parsePlannotatorSessionsJson(
    JSON.stringify([
      {
        mode: "annotate",
        target: "/home/sho/fun/proscenium/examples/agents.tsx",
        url: "http://localhost:41001",
        port: 41001,
        pid: 9001,
        project: "proscenium",
      },
    ]),
  );
  const inbox = {
    id: "inbox",
    mode: "inbox",
    label: "Review Inbox",
    url: "http://127.0.0.1:19432",
    port: 19432,
    pid: 9002,
    project: "",
    target: "",
    startedAt: "",
    ephemeral: false,
  };
  const merged = mergePlannotatorSessions({
    polled,
    pendingOpens: [
      // Already present in polled -> deduplicated
      { url: "http://localhost:41001", cwd: "/home/sho/fun/proscenium", ts: now - 500 },
      // Brand new opener URL not yet polled -> included immediately
      { url: "http://localhost:41002", cwd: "/home/sho/fun/proscenium", ts: now - 300 },
      // Stale expired opener URL -> dropped
      { url: "http://localhost:41003", cwd: "/home/sho/fun/proscenium", ts: now - 9000 },
    ],
    inboxSession: inbox,
    now,
  });

  assert.deepEqual(
    merged.map((s) => s.id),
    ["port-41001", "port-41002", "inbox"],
  );
  assert.equal(merged[0].label, "Annotate · agents.tsx");
  assert.equal(merged[1].label, "Plan · proscenium");
  assert.equal(merged[2].label, "Review Inbox");

  assert.equal(plannotatorTabId("port-41001"), "plan:port-41001");
  assert.equal(isPlannotatorTabId("plan:port-41001"), true);
  assert.equal(parsePlannotatorTabId("plan:port-41001"), "port-41001");
  assert.equal(parsePlannotatorTabId("code"), null);
  assert.equal(formatPlannotatorLabel("inbox", "", ""), "Review Inbox");

  const status = parsePlannotatorInboxStatusJson(
    JSON.stringify({ running: true, url: "http://127.0.0.1:19432", port: 19432, pid: 555 }),
  );
  assert.deepEqual(status, { running: true, url: "http://127.0.0.1:19432", port: 19432, pid: 555 });
});
