/**
 * Hyprland's master layout: the first window is the master, on the left, and
 * the others stack on the right. Its line is the master's share of the width
 * (Hyprland's mfact: 0.55 to start, kept from 0.05 to 0.95), and each line
 * between two stacked windows shares out the height the two of them have, as
 * dragging it in Hyprland does. Pure functions over plain data, measured as
 * dwindle.ts measures, gaps not taken.
 */

import type { Rectangle } from "proscenium";
import type { MinimumSize } from "./dwindle.js";

/** What a master workspace remembers of its sizes: the master's share, and each stacked window's weight (1 if none). */
export interface MasterSizes {
  ratio?: number;
  weights?: Record<number, number>;
}

export const defaultMasterRatio = 0.55;
const minMasterRatio = 0.05;
const maxMasterRatio = 0.95;

/** The weights of STACK, one each that none is set for. */
function weightsOf(stack: readonly number[], sizes: MasterSizes): number[] {
  return stack.map((id) => {
    const weight = sizes.weights?.[id];
    return weight !== undefined && weight > 0 ? weight : 1;
  });
}

/** Where TILED (the master first) go in ROOT, gaps not taken. */
export function masterNodes(tiled: readonly number[], root: Rectangle, sizes: MasterSizes = {}): Map<number, Rectangle> {
  const boxes = new Map<number, Rectangle>();
  if (tiled.length === 0) return boxes;
  const [master, ...stack] = tiled;
  if (stack.length === 0) {
    boxes.set(master!, root);
    return boxes;
  }
  const width = root.width * (sizes.ratio ?? defaultMasterRatio);
  boxes.set(master!, { ...root, width });
  const weights = weightsOf(stack, sizes);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let y = root.y;
  stack.forEach((id, index) => {
    const height = (root.height * weights[index]!) / total;
    boxes.set(id, { x: root.x + width, y, width: root.width - width, height });
    y += height;
  });
  return boxes;
}

/** A line of the master layout: the master's (`index` -1), or the one under stacked window `index`. */
export interface MasterLine {
  index: number;
  /** Whether it runs across, between two stacked windows. */
  stacked: boolean;
  /** Where it is, an x or a y, how far it can go, and the box it divides: what a drag measures against. */
  position: number;
  min: number;
  max: number;
  box: Rectangle;
}

/** Every line of TILED's master layout in ROOT, with the bounds a drag keeps to. */
export function masterLines(tiled: readonly number[], root: Rectangle, sizes: MasterSizes = {}, minimum: MinimumSize = () => ({ width: 0, height: 0 })): MasterLine[] {
  const [master, ...stack] = tiled;
  if (master === undefined || stack.length === 0) return [];
  const boxes = masterNodes(tiled, root, sizes);
  const stackWidth = Math.max(...stack.map((id) => minimum(id).width));
  const position = root.x + boxes.get(master)!.width;
  const lines: MasterLine[] = [
    {
      index: -1,
      stacked: false,
      position,
      min: Math.min(position, Math.max(root.x + root.width * minMasterRatio, root.x + minimum(master).width)),
      max: Math.max(position, Math.min(root.x + root.width * maxMasterRatio, root.x + root.width - stackWidth)),
      box: root,
    },
  ];
  for (let index = 0; index < stack.length - 1; index++) {
    const above = boxes.get(stack[index]!)!;
    const below = boxes.get(stack[index + 1]!)!;
    const at = above.y + above.height;
    lines.push({
      index,
      stacked: true,
      position: at,
      min: Math.min(at, above.y + minimum(stack[index]!).height),
      max: Math.max(at, below.y + below.height - minimum(stack[index + 1]!).height),
      box: { x: above.x, y: above.y, width: above.width, height: above.height + below.height },
    });
  }
  return lines;
}

/** SIZES with line INDEX of TILED's layout in ROOT put at POSITION, as far as its bounds let it. */
export function moveMasterLine(
  tiled: readonly number[],
  root: Rectangle,
  sizes: MasterSizes,
  index: number,
  position: number,
  minimum?: MinimumSize,
): MasterSizes {
  const line = masterLines(tiled, root, sizes, minimum).find((each) => each.index === index);
  if (!line) return sizes;
  const at = Math.min(Math.max(position, line.min), line.max);
  if (index === -1) return { ...sizes, ratio: (at - root.x) / root.width };
  // The two windows the line is between share their height anew; every other keeps its own, and all are written
  // down as the shares they show, so none set before shifts.
  const stack = tiled.slice(1);
  const boxes = masterNodes(tiled, root, sizes);
  const weights: Record<number, number> = {};
  for (const id of stack) weights[id] = boxes.get(id)!.height / root.height;
  const above = stack[index]!;
  const below = stack[index + 1]!;
  const both = weights[above]! + weights[below]!;
  weights[above] = (at - line.box.y) / root.height;
  weights[below] = both - weights[above]!;
  return { ...sizes, weights };
}
