#!/usr/bin/env node
/**
 * Desktop-control CLI bridge invoked by the background `codex` / `agy` worker via run_command.
 * Connects over Unix domain socket (`OMARCHY_VOICE_WORKER_SOCK`) to execute live
 * screenshots, virtual input, window/workspace/system controls in voiceTools.ts.
 */

import { connect } from "node:net";

const socketPath = process.env.OMARCHY_VOICE_WORKER_SOCK;
if (!socketPath) {
  console.error("OMARCHY_VOICE_WORKER_SOCK is not set.");
  process.exit(1);
}

const [, , sub, ...rest] = process.argv;

function reqNum(raw, label) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    throw new Error(`Missing numeric ${label}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric ${label}: ${raw}`);
  return n;
}

function parseObjectJson(raw, label) {
  const parsed = raw ? JSON.parse(raw) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} payload must be a JSON object`);
  }
  return parsed;
}

function toRequest(cmd, args) {
  switch (cmd) {
    case "open-url":
      return {
        name: "open_url",
        args: { url: args[0] ?? "", ...(args[1] ? { browser: args[1] } : {}) },
      };
    case "screenshot":
      return { name: "take_screenshot_file", args: args[0] ? { path: args[0] } : {} };
    case "click":
      return {
        name: "mouse_click",
        args: {
          x: reqNum(args[0], "x"),
          y: reqNum(args[1], "y"),
          button: args[2] && ["left", "right", "middle"].includes(args[2]) ? args[2] : "left",
          double: args.includes("double"),
        },
      };
    case "move":
      return { name: "mouse_move", args: { x: reqNum(args[0], "x"), y: reqNum(args[1], "y") } };
    case "drag":
      return {
        name: "mouse_drag",
        args: {
          from_x: reqNum(args[0], "from_x"),
          from_y: reqNum(args[1], "from_y"),
          to_x: reqNum(args[2], "to_x"),
          to_y: reqNum(args[3], "to_y"),
          button: args[4] || "left",
        },
      };
    case "scroll":
      return {
        name: "mouse_scroll",
        args: { x: reqNum(args[0], "x"), y: reqNum(args[1], "y"), steps: reqNum(args[2] ?? 3, "steps") },
      };
    case "type": {
      const enterIdx = args.indexOf("--enter");
      const pressEnter = enterIdx !== -1;
      const words = pressEnter ? args.filter((_, i) => i !== enterIdx) : args;
      return { name: "type_text", args: { text: words.join(" "), press_enter: pressEnter } };
    }
    case "keys":
      return { name: "press_keys", args: { keys: args.join("+") } };
    case "launch":
      return { name: "launch_app", args: { command: args.join(" ") } };
    case "window": {
      const action = args[0] || "list";
      const target = args.slice(1).join(" ");
      const num = /^\d+$/.test(target) ? Number(target) : undefined;
      return {
        name: "manage_window",
        args: { action, ...(num !== undefined ? { id: num } : target ? { query: target } : {}) },
      };
    }
    case "workspace":
      return args[0] === "canvas"
        ? { name: "switch_workspace", args: { canvas: true } }
        : { name: "switch_workspace", args: { workspace: Number(args[0]) } };
    case "system":
      return { name: "control_system", args: parseObjectJson(args.join(" ").trim(), "system") };
    case "clipboard":
      return {
        name: "clipboard",
        args: { action: args[0] || "read", ...(args.length > 1 ? { text: args.slice(1).join(" ") } : {}) },
      };
    case "math":
      return {
        name: "push_ui",
        args: {
          kind: "math",
          content: args[0] ?? "",
          ...(args.length > 1 ? { title: args.slice(1).join(" ") } : {}),
        },
      };
    case "ui":
      return args[0] === "clear"
        ? { name: "push_ui", args: { clear: true } }
        : { name: "push_ui", args: parseObjectJson(args.join(" ").trim(), "ui") };
    default:
      throw new Error(
        `Unknown subcommand "${cmd ?? ""}". Use: open-url | screenshot | click | move | drag | scroll | type | keys | launch | window | workspace | system | clipboard | math | ui`,
      );
  }
}

let req;
try {
  req = toRequest(sub, rest);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const client = connect(socketPath, () => {
  client.write(JSON.stringify(req) + "\n");
});

let buf = "";
let gotReply = false;
client.setTimeout(30_000, () => {
  console.error("voiceDesktop request timed out");
  client.destroy();
  process.exit(1);
});

client.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  const nl = buf.indexOf("\n");
  if (nl !== -1) {
    gotReply = true;
    console.log(buf.slice(0, nl));
    client.end();
  }
});

client.on("close", () => {
  if (!gotReply) {
    console.error("voiceDesktop socket closed before receiving a reply");
    process.exit(1);
  }
});

client.on("error", (err) => {
  console.error(`voiceDesktop socket error: ${err.message}`);
  process.exit(1);
});
