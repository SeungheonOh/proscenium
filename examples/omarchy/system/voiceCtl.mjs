#!/usr/bin/env node
/**
 * CLI bridge for `agy` (Google AI Ultra backend) to invoke Omarchy desktop
 * control actions via the local Unix socket created by voiceTools.ts.
 */

import { connect } from "node:net";

const socketPath = process.env.OMARCHY_VOICE_CTL_SOCK;
if (!socketPath) {
  console.error("OMARCHY_VOICE_CTL_SOCK is not set.");
  process.exit(1);
}

const [, , sub, ...rest] = process.argv;

function toRequest(cmd, args) {
  switch (cmd) {
    case "screenshot":
      return { name: "take_screenshot_file", args: args[0] ? { path: args[0] } : {} };
    case "click":
      return {
        name: "mouse_click",
        args: {
          x: Number(args[0]),
          y: Number(args[1]),
          button: args[2] && ["left", "right", "middle"].includes(args[2]) ? args[2] : "left",
          double: args.includes("double"),
        },
      };
    case "move":
      return { name: "mouse_move", args: { x: Number(args[0]), y: Number(args[1]) } };
    case "drag":
      return {
        name: "mouse_drag",
        args: {
          from_x: Number(args[0]),
          from_y: Number(args[1]),
          to_x: Number(args[2]),
          to_y: Number(args[3]),
          button: args[4] || "left",
        },
      };
    case "scroll":
      return {
        name: "mouse_scroll",
        args: { x: Number(args[0]), y: Number(args[1]), steps: Number(args[2] ?? 3) },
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
    case "system": {
      const raw = args.join(" ").trim();
      const parsed = raw ? JSON.parse(raw) : {};
      return { name: "control_system", args: parsed };
    }
    case "clipboard":
      return {
        name: "clipboard",
        args: { action: args[0] || "read", ...(args.length > 1 ? { text: args.slice(1).join(" ") } : {}) },
      };
    case "close":
      return { name: "close_voice_assistant", args: {} };
    default:
      throw new Error(
        `Unknown subcommand "${cmd ?? ""}". Use: screenshot | click | move | drag | scroll | type | keys | launch | window | workspace | system | clipboard | close`,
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
client.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  const nl = buf.indexOf("\n");
  if (nl !== -1) {
    const line = buf.slice(0, nl);
    console.log(line);
    client.end();
  }
});

client.on("error", (err) => {
  console.error(`voiceCtl socket error: ${err.message}`);
  process.exit(1);
});
