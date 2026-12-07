/**
 * What the launcher and the menu do to the desk rather than to the session:
 * take the paper out to draw on, and change how the workspace with the
 * keyboard arranges its windows.
 */

import { useMeta } from "../../meta/MetaProvider.js";
import { useWorkspaces } from "../Desk.js";
import { useSetLayout, type Layout } from "../layouts.js";
import { currentSurface, useSession } from "../session.js";

export interface DeskActions {
  /** How the workspace with the keyboard arranges its windows; null with none. */
  layout: Layout | null;
  /** Converts that workspace to a layout, live. */
  setLayout: (to: Layout) => void;
  /** Converts it to the next layout, as Super+L does. */
  cycleLayout: () => void;
  /** Takes the paper out, or puts it away, as Super+P does. */
  togglePaper: () => void;
}

export function useDeskActions(): DeskActions {
  const session = useSession();
  const workspaces = useWorkspaces();
  const { keyRoom } = useMeta();
  const setLayout = useSetLayout();
  return {
    layout: workspaces.layout,
    setLayout(to) {
      if (keyRoom !== null) setLayout(keyRoom, to);
    },
    cycleLayout: workspaces.cycleLayout,
    togglePaper() {
      // The paper lies on the canvas: from a workspace, go out to it first.
      if (currentSurface()?.kind !== "paper" && !workspaces.canvas) workspaces.toggleCanvas();
      session.toggle({ kind: "paper" });
    },
  };
}
