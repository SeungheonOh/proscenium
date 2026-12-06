/**
 * Running the system's own tools (wpctl, nmcli, busctl, …) for the shell's
 * state and actions: once, with what they printed and whether they succeeded.
 */

import { execFile } from "node:child_process";

export interface Outcome {
  ok: boolean;
  stdout: string;
  /** What the tool said went wrong, trimmed; empty on success. */
  error: string;
}

/** Runs COMMAND to its end, for at most SECONDS. Never rejects: a missing tool is a failed outcome. */
export function call(command: string, args: string[], seconds = 5): Promise<Outcome> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: seconds * 1000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const said = (stderr || stdout).trim().split("\n").at(-1) ?? "";
      resolve({ ok: !error, stdout, error: error ? said || error.message : "" });
    });
  });
}
