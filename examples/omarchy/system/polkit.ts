/**
 * Graphical Polkit / PAM authentication agent controller: supervises
 * `polkitd.py` over line-delimited JSON so PolicyKit prompts appear as native
 * themed overlays in Proscenium without needing external polkit-gnome/kde agents.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { useEffect } from "react";
import helperPath from "./polkitd.py?url";
import { createProcessStore } from "./store.js";

export interface PolkitPrompt {
  cookie: string;
  actionId: string;
  message: string;
  user: string;
  agent: string;
  prompt: string;
  echo: boolean;
  responseRequired: boolean;
  submitted: boolean;
  failedCount: number;
  info: string;
  error: string;
}

const initialPrompt: PolkitPrompt | null = null;
const polkitStore = createProcessStore<PolkitPrompt | null>("omarchyPolkitPrompt", initialPrompt);

interface Runtime {
  proc: ChildProcess | null;
  users: number;
  stopped: boolean;
  preview: boolean;
}

const runtime: Runtime = ((globalThis as { __omarchyPolkit?: Runtime }).__omarchyPolkit ??= {
  proc: null,
  users: 0,
  stopped: false,
  preview: false,
});

const pkexecRe = /^Authentication is (?:needed|required) to run [`']([\s\S]+)[`'] as (?:the super user|user )/i;

export function parsePolkitMessage(message: string, agent: string): { title: string; program: string } {
  const clean = message.replace(/\s+/g, " ").trim();
  const match = pkexecRe.exec(message);
  if (match) {
    const program = match[1]!.replace(/\s+/g, " ").trim();
    const cleanAgent = agent.replace(/\s+/g, " ").trim();
    const title = cleanAgent ? `Authorize ${cleanAgent} to run command` : "Authorize running command";
    return { title, program };
  }
  return { title: clean || "Authentication required", program: "" };
}

function sendCommand(payload: Record<string, unknown>): void {
  const proc = runtime.proc;
  if (!proc?.stdin?.writable) return;
  try {
    proc.stdin.write(`${JSON.stringify(payload)}\n`);
  } catch {
    // Process exiting.
  }
}

function handleDaemonMessage(raw: string): void {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  const type = msg.t;
  const cookie = typeof msg.cookie === "string" ? msg.cookie : "";
  const cur = polkitStore.get();

  switch (type) {
    case "begin": {
      polkitStore.set({
        cookie,
        actionId: String(msg.actionId ?? ""),
        message: String(msg.message ?? ""),
        user: String(msg.user ?? ""),
        agent: String(msg.agent ?? ""),
        prompt: "Password: ",
        echo: false,
        responseRequired: true,
        submitted: false,
        failedCount: 0,
        info: "",
        error: "",
      });
      return;
    }
    case "request": {
      if (!cur || cur.cookie !== cookie) return;
      polkitStore.set({
        ...cur,
        prompt: String(msg.prompt ?? "Password: "),
        echo: Boolean(msg.echo),
        responseRequired: true,
        submitted: false,
      });
      return;
    }
    case "info": {
      if (!cur || cur.cookie !== cookie) return;
      polkitStore.set({ ...cur, info: String(msg.text ?? "") });
      return;
    }
    case "error": {
      if (!cur || cur.cookie !== cookie) return;
      polkitStore.set({ ...cur, error: String(msg.text ?? "") });
      return;
    }
    case "failed": {
      if (!cur || cur.cookie !== cookie) return;
      polkitStore.set({
        ...cur,
        responseRequired: false,
        submitted: false,
        failedCount: cur.failedCount + 1,
      });
      return;
    }
    case "done": {
      if (cur && cur.cookie === cookie) {
        polkitStore.set(null);
      }
      return;
    }
    case "taken": {
      // Another Polkit agent is already registered for this login session; stay quiet.
      return;
    }
  }
}

function stopHelper(): void {
  if (runtime.proc) {
    try {
      runtime.proc.kill();
    } catch {
      // Already dead.
    }
    runtime.proc = null;
  }
}

function startHelper(): void {
  if (runtime.proc || runtime.stopped) return;
  // Never hijack the host user session's Polkit agent inside headless tests.
  if (process.env.PROSCENIUM_TEST_SCRATCH && process.env.OMARCHY_POLKIT_TEST !== "1") {
    if (process.env.OMARCHY_POLKIT_PREVIEW === "1" && !runtime.preview) {
      runtime.preview = true;
      polkitStore.set({
        cookie: "preview-cookie",
        actionId: "org.freedesktop.policykit.exec",
        message: "Authentication is needed to run `/usr/bin/systemctl restart systemd-journald` as the super user",
        user: "sho",
        agent: "Claude",
        prompt: "Password: ",
        echo: false,
        responseRequired: true,
        submitted: false,
        failedCount: 0,
        info: "",
        error: "",
      });
    }
    return;
  }

  const proc = spawn("python3", ["-u", helperPath], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  runtime.proc = proc;

  if (proc.stdout) {
    const rl = createInterface({ input: proc.stdout });
    rl.on("line", handleDaemonMessage);
  }
  proc.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text) console.error(`[omarchy:polkit] ${text}`);
  });
  proc.on("exit", () => {
    if (runtime.proc === proc) runtime.proc = null;
    polkitStore.set(null);
  });
}

function attachPolkit(): () => void {
  runtime.users++;
  runtime.stopped = false;
  if (runtime.users === 1) {
    stopHelper();
    startHelper();
  }
  return () => {
    runtime.users--;
    if (runtime.users <= 0) {
      runtime.stopped = true;
      stopHelper();
    }
  };
}

/** Reactive active Polkit authentication prompt, or null when idle. */
export function usePolkit(): PolkitPrompt | null {
  useEffect(attachPolkit, []);
  return polkitStore.useStore();
}

/** Whether a Polkit password prompt is currently grabbing focus. */
export function usePolkitActive(): boolean {
  return polkitStore.useStore() !== null;
}

export function submitPolkitResponse(response: string): void {
  const cur = polkitStore.get();
  if (!cur || !cur.responseRequired || cur.submitted) return;
  if (cur.cookie === "preview-cookie") {
    if (response === "wrong") {
      polkitStore.set({ ...cur, failedCount: cur.failedCount + 1, submitted: false });
      return;
    }
    polkitStore.set(null);
    return;
  }
  polkitStore.set({ ...cur, submitted: true, error: "" });
  sendCommand({ t: "respond", cookie: cur.cookie, response });
}

export function cancelPolkitRequest(): void {
  const cur = polkitStore.get();
  if (!cur) return;
  const cookie = cur.cookie;
  polkitStore.set(null);
  if (cookie === "preview-cookie") return;
  sendCommand({ t: "cancel", cookie });
}
