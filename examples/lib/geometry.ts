import type { Rectangle } from "proscenium";

export type Direction = readonly [dx: number, dy: number];

/** A work area to lay out in before any output is known. */
export const fallbackArea: Rectangle = { x: 0, y: 0, width: 1280, height: 800 };

/** Arrow and Vim keys as directions on screen. */
export const directions: Record<string, Direction> = {
  Left: [-1, 0],
  Right: [1, 0],
  Up: [0, -1],
  Down: [0, 1],
  H: [-1, 0],
  L: [1, 0],
  K: [0, -1],
  J: [0, 1],
};

function center(box: Rectangle) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * The box next to `from` in `direction`, as Hyprland picks: of the boxes that
 * way, those beside it on the other axis first, the nearest edge first, then
 * the one sharing most of its side; with none beside it, the nearest overall.
 */
export function neighbour(
  boxes: ReadonlyMap<number, Rectangle>,
  from: number,
  [dx, dy]: Direction,
  loose = false,
): number | null {
  const origin = boxes.get(from);
  if (!origin) return null;
  const start = center(origin);
  const horizontal = dx !== 0;
  const sign = horizontal ? dx : dy;
  let best: number | null = null;
  let bestScore: [number, number, number] = [Infinity, Infinity, Infinity];
  for (const [id, box] of boxes) {
    if (id === from) continue;
    const middle = center(box);
    const along = horizontal ? (middle.x - start.x) * sign : (middle.y - start.y) * sign;
    if (along <= 0) continue;
    // From `from`'s edge that way to the box's near edge; negative where they overlap.
    const gap = horizontal
      ? sign > 0 ? box.x - (origin.x + origin.width) : origin.x - (box.x + box.width)
      : sign > 0 ? box.y - (origin.y + origin.height) : origin.y - (box.y + box.height);
    const shared = horizontal
      ? Math.min(origin.y + origin.height, box.y + box.height) - Math.max(origin.y, box.y)
      : Math.min(origin.x + origin.width, box.x + box.width) - Math.max(origin.x, box.x);
    const across = horizontal ? Math.abs(middle.y - start.y) : Math.abs(middle.x - start.x);
    // Windows must share a span across the direction, as Hyprland's do; workspaces, which sit anywhere, may fall back to the nearest.
    if (shared <= 0 && !loose) continue;
    const score: [number, number, number] =
      shared > 0 ? [0, Math.round(Math.max(gap, 0)), -shared] : [1, Math.max(gap, 0) + across, 0];
    if (score[0] < bestScore[0] || (score[0] === bestScore[0] &&
        (score[1] < bestScore[1] || (score[1] === bestScore[1] && score[2] < bestScore[2])))) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

/** The box, other than `skip`, that contains the point. */
export function boxAt(
  boxes: ReadonlyMap<number, Rectangle>,
  x: number,
  y: number,
  skip?: number,
): number | null {
  for (const [id, box] of boxes) {
    const inside = x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
    if (id !== skip && inside) return id;
  }
  return null;
}

/** A box `fraction` the size of `area`, centered in it. */
export function centered(area: Rectangle, fraction: number): Rectangle {
  const width = area.width * fraction;
  const height = area.height * fraction;
  return {
    x: area.x + (area.width - width) / 2,
    y: area.y + (area.height - height) / 2,
    width,
    height,
  };
}

/** The smallest box containing all of `boxes`, or null when there are none. */
export function union(boxes: Iterable<Rectangle>): Rectangle | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return left <= right ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}
