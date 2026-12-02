import { useState, type ReactNode } from "react";
import { Rect } from "../components.js";
import type { Color } from "../color.js";
import type { Rectangle } from "../store.js";
import { useTheme } from "./theme.js";

export type SplitOrientation = "horizontal" | "vertical";

export interface SplitLayout {
  first: Rectangle;
  divider: Rectangle;
  second: Rectangle;
  ratio: number;
}

export interface ComputeSplitOptions {
  minFirst?: number;
  minSecond?: number;
  dividerSize?: number;
}

/**
 * Computes pixel-snapped `first`, `divider`, and `second` rectangles inside `bounds`
 * for either `"horizontal"` (left | right) or `"vertical"` (top / bottom) splits.
 */
export function computeSplitRects(
  bounds: Rectangle,
  orientation: SplitOrientation,
  ratio: number,
  options: ComputeSplitOptions = {},
): SplitLayout {
  const dividerSize = Math.max(1, Math.round(options.dividerSize ?? 1));
  const total = orientation === "horizontal" ? Math.max(0, bounds.width) : Math.max(0, bounds.height);
  const available = Math.max(0, total - dividerSize);
  const requestedMinFirst = Math.max(0, Math.round(options.minFirst ?? 120));
  const requestedMinSecond = Math.max(0, Math.round(options.minSecond ?? 120));

  let minFirst = requestedMinFirst;
  let minSecond = requestedMinSecond;
  if (minFirst + minSecond > available && available > 0) {
    const scale = available / (minFirst + minSecond);
    minFirst = Math.floor(minFirst * scale);
    minSecond = Math.max(0, available - minFirst);
  } else if (available === 0) {
    minFirst = 0;
    minSecond = 0;
  }

  const maxFirst = Math.max(minFirst, available - minSecond);
  const clampedRatio = Number.isFinite(ratio) ? Math.min(0.95, Math.max(0.05, ratio)) : 0.5;
  const firstExtent = Math.min(maxFirst, Math.max(minFirst, Math.round(available * clampedRatio)));
  const secondExtent = Math.max(0, available - firstExtent);
  const actualRatio = available > 0 ? firstExtent / available : 0.5;

  if (orientation === "horizontal") {
    return {
      first: { x: bounds.x, y: bounds.y, width: firstExtent, height: bounds.height },
      divider: { x: bounds.x + firstExtent, y: bounds.y, width: dividerSize, height: bounds.height },
      second: { x: bounds.x + firstExtent + dividerSize, y: bounds.y, width: secondExtent, height: bounds.height },
      ratio: actualRatio,
    };
  }

  return {
    first: { x: bounds.x, y: bounds.y, width: bounds.width, height: firstExtent },
    divider: { x: bounds.x, y: bounds.y + firstExtent, width: bounds.width, height: dividerSize },
    second: { x: bounds.x, y: bounds.y + firstExtent + dividerSize, width: bounds.width, height: secondExtent },
    ratio: actualRatio,
  };
}

export interface SplitPaneProps {
  bounds: Rectangle;
  orientation?: SplitOrientation;
  ratio: number;
  minFirst?: number;
  minSecond?: number;
  dividerSize?: number;
  dividerHitSize?: number;
  onRatioChange: (ratio: number) => void;
  renderFirst: (rect: Rectangle, dragging: boolean) => ReactNode;
  renderSecond: (rect: Rectangle, dragging: boolean) => ReactNode;
  dividerColor?: Color;
  activeColor?: Color;
}

/**
 * Resizable horizontal or vertical split container.
 * Mounts both panes first and the draggable hairline handle last so compositor pointer grab
 * wins cleanly even when embedding `<Web>` or `<Window>` panes.
 */
export function SplitPane({
  bounds,
  orientation = "horizontal",
  ratio,
  minFirst = 120,
  minSecond = 120,
  dividerSize = 1,
  dividerHitSize = 14,
  onRatioChange,
  renderFirst,
  renderSecond,
  dividerColor,
  activeColor,
}: SplitPaneProps) {
  const { colors } = useTheme();
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);

  const dragging = dragRatio !== null;
  const layout = computeSplitRects(bounds, orientation, dragRatio ?? ratio, {
    minFirst,
    minSecond,
    dividerSize,
  });

  const horizontal = orientation === "horizontal";
  const hitSize = Math.max(dividerSize, Math.round(dividerHitSize));
  const halfHit = Math.floor((hitSize - dividerSize) / 2);
  const lineFill = dragging || hovered ? (activeColor ?? colors.accent) : (dividerColor ?? colors.line);

  const ratioFromPointer = (pos: { x: number; y: number }): number => {
    if (horizontal) {
      const span = Math.max(1, bounds.width - dividerSize);
      return computeSplitRects(bounds, "horizontal", (pos.x - bounds.x) / span, {
        minFirst,
        minSecond,
        dividerSize,
      }).ratio;
    }
    const span = Math.max(1, bounds.height - dividerSize);
    return computeSplitRects(bounds, "vertical", (pos.y - bounds.y) / span, {
      minFirst,
      minSecond,
      dividerSize,
    }).ratio;
  };

  return (
    <>
      {renderFirst(layout.first, dragging)}
      {renderSecond(layout.second, dragging)}
      <Rect
        x={layout.divider.x}
        y={layout.divider.y}
        width={layout.divider.width}
        height={layout.divider.height}
        fill={lineFill}
        interactive={false}
      />
      <Rect
        x={horizontal ? layout.divider.x - halfHit : layout.divider.x}
        y={horizontal ? layout.divider.y : layout.divider.y - halfHit}
        width={horizontal ? hitSize : layout.divider.width}
        height={horizontal ? layout.divider.height : hitSize}
        fill="#ffffff01"
        cursor={horizontal ? "ew-resize" : "ns-resize"}
        draggable
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => {
          if (!dragging) setHovered(false);
        }}
        onDrag={(pos) => setDragRatio(ratioFromPointer(pos))}
        onDragEnd={(pos) => {
          const finalRatio = ratioFromPointer(pos);
          setDragRatio(null);
          setHovered(false);
          onRatioChange(finalRatio);
        }}
      />
    </>
  );
}
