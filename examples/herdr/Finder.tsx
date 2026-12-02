// The finder overlay (pages/finder): Projectile for the pane's project, over
// everything, centered. It stays mounted, so it opens at once; autoFocus gives
// it the keyboard whenever it shows.

import { Rect, scale, spring, Web, type OutputInfo } from "proscenium";
import finderPage from "../pages/finder/index.tsx?url";
import type { FinderMode, FinderProject, FinderProps } from "../pages/finder/index.js";
import { usePageChannel } from "./channel.js";
import { UiScreen } from "./UiScale.js";
import { grepProject, listDirectories, listFiles } from "./files.js";

export type { FinderMode, FinderProject };

/** Where the finder sends you: a file of the project (at a line), another pane, or a new workspace's directory. */
export type FinderTarget =
  | { path: string; line?: number; column?: number; length?: number }
  | { pane: string }
  | { directory: string };

const appear = spring({ duration: 0.22 });

interface FinderOverlayProps {
  output: OutputInfo;
  open: { mode: FinderMode; opened: number } | null;
  root: string | null;
  recent: string[];
  projects: FinderProject[];
  dark?: boolean;
  onGo: (target: FinderTarget) => void;
  onClose: () => void;
}

export function FinderOverlay({ output, open, root, recent, projects, dark = false, onGo, onClose }: FinderOverlayProps) {
  const channel = usePageChannel(async (action, args) => {
    // Directories are anyone's, so asked without a project.
    if (action === "dirs") return listDirectories(String(args.path ?? ""));
    if (!root || args.root !== root) throw new Error("stale request");
    if (action === "list") return listFiles(root);
    if (action === "grep") return grepProject(root, String(args.pattern ?? ""));
    throw new Error(`unknown request ${action}`);
  });
  const compact = output.width < 520 || output.height < 480;
  const width = Math.max(240, Math.min(760, output.width - (compact ? 16 : 32)));
  const height = Math.max(160, Math.min(480, output.height - (compact ? 32 : 72)));
  const cardX = Math.round((output.width - width) / 2);
  const cardY = Math.max(
    compact ? 10 : 20,
    Math.min(output.height - height - (compact ? 10 : 20), Math.round(output.height * (compact ? 0.05 : 0.1))),
  );
  const props: FinderProps = {
    shown: open !== null,
    mode: open?.mode ?? "files",
    opened: open?.opened ?? 0,
    root: root ?? "",
    title: root?.split("/").pop() ?? "",
    recent,
    projects,
    dark,
    reply: channel.reply,
  };
  return (
    <UiScreen output={output.name}>
      {/* Dimmed scrim behind Finder so clicking outside closes cleanly. */}
      <Rect
        x={0}
        y={0}
        width={output.width}
        height={output.height}
        fill={dark ? "#05070b99" : "#0f172a2e"}
        opacity={open ? 1 : 0}
        interactive={open !== null}
        transition={appear}
        onPointerDown={onClose}
      />
      {/* Solid behind the page, so nothing under the finder shows through while it fades. */}
      <Rect
        x={cardX}
        y={cardY}
        width={width}
        height={height}
        radius={12}
        fill={dark ? "#11141b" : "#ffffff"}
        shadow={{ color: dark ? "#00000073" : "#0f172a24", blur: 28, y: 10 }}
        interactive={false}
        opacity={open ? 1 : 0}
        transform={scale(open ? 1 : 0.97)}
        transition={appear}
      />
      <Web
        src={finderPage}
        props={props}
        autoFocus
        interactive={open !== null}
        x={cardX}
        y={cardY}
        width={width}
        height={height}
        radius={12}
        border={{ width: 1, color: dark ? "#ffffff1c" : "#0f172a1c" }}
        opacity={open ? 1 : 0}
        transform={scale(open ? 1 : 0.97)}
        transition={appear}
        onMessage={(name, value) => {
          if (channel.onMessage(name, value)) return;
          if (name === "go") onGo(value as FinderTarget);
          else if (name === "close") onClose();
        }}
      />
    </UiScreen>
  );
}
