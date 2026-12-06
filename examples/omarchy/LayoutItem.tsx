/**
 * The bar's layout item: the layout of the workspace with the keyboard as a
 * glyph, next to the workspace numbers. A click converts the workspace to the
 * next layout, live, as Super+J does. A strip wider than the screen shows a
 * thin track under the glyph, its thumb where the view is along the strip.
 */

import { Rect } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { BarIcon, Item } from "./Bar.js";
import { stripViews, useWorkspaces } from "./Desk.js";
import { layoutGlyphs, layoutNames } from "./layouts.js";
import { alpha, useLook } from "./style.js";

export function LayoutItem({ x, width }: { x: number; width: number }) {
  const look = useLook();
  const { activeRoom } = useMeta();
  const { layout, cycleLayout } = useWorkspaces();
  if (layout === null) return null;
  const strip = activeRoom !== null ? stripViews.get(activeRoom) : undefined;
  const overflow = layout === "scroll" && strip !== undefined && strip.total > strip.span;
  const track = width - look.px(8);
  const left = x + look.px(4);
  const y = look.barHeight - look.px(5);
  return (
    <>
      <Item x={x} width={width} onPress={cycleLayout} tip={`${layoutNames[layout]} layout · Super+J`}>
        <BarIcon icon={layoutGlyphs[layout]} />
      </Item>
      <Rect
        x={left}
        y={y}
        width={track}
        height={2}
        fill={alpha(look.color.text, overflow ? 0.25 : 0)}
        interactive={false}
        transition={{ default: look.motion.quick }}
      />
      <Rect
        x={left + (overflow ? (strip!.view / strip!.total) * track : 0)}
        y={y}
        width={overflow ? Math.max((strip!.span / strip!.total) * track, 3) : track}
        height={2}
        fill={alpha(look.color.accent, overflow ? 1 : 0)}
        interactive={false}
        transition={{ default: look.motion.window, fill: look.motion.quick }}
      />
    </>
  );
}
