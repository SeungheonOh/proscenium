/**
 * The layout of the workspace in view, as Omarchy's bar shows it: its mark in
 * place of the workspace's number, a square for dwindle, a circle for scroll,
 * and the master layout's quilt. A press on it converts the workspace to the
 * next layout, live, as Super+L does. A strip wider than the screen shows a
 * thin track under the mark, its thumb where the view is along the strip.
 */

import { useContext } from "react";
import { Rect } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { BarIcon, barSlotCenter } from "./Bar.js";
import { stripViews, useWorkspaces } from "./Desk.js";
import { layoutGlyphs } from "./layouts.js";
import { alpha, useLook } from "./style.js";

/** The mark of the layout of the workspace with the keyboard, inside its workspace's item; nothing without one. */
export function LayoutMark() {
  const look = useLook();
  const { activeRoom } = useMeta();
  const { layout } = useWorkspaces();
  const middle = useContext(barSlotCenter);
  if (layout === null) return null;
  const strip = activeRoom !== null ? stripViews.get(activeRoom) : undefined;
  const overflow = layout === "scroll" && strip !== undefined && strip.total > strip.span;
  const track = look.px(12);
  const left = Math.round(middle - track / 2);
  const y = look.barHeight - look.px(4);
  return (
    <>
      <BarIcon icon={layoutGlyphs[layout]} />
      <Rect
        x={left}
        y={y}
        width={track}
        height={look.px(2)}
        fill={alpha(look.color.text, overflow ? 0.25 : 0)}
        interactive={false}
        transition={{ default: look.motion.quick }}
      />
      <Rect
        x={left + (overflow ? Math.round((strip!.view / strip!.total) * track) : 0)}
        y={y}
        width={overflow ? Math.max(Math.round((strip!.span / strip!.total) * track), 3) : track}
        height={look.px(2)}
        fill={alpha(look.color.text, overflow ? 1 : 0)}
        interactive={false}
        transition={{ default: look.motion.window, fill: look.motion.quick }}
      />
    </>
  );
}
