/**
 * Where the bar panels open on the screen are, for what must keep clear of
 * them: the notifications drop below one open over their column. Each panel
 * card (one per part of the bar) reports its box as it lays out, and whether
 * it is up, under a key of its own; what is not up is not listed.
 *
 * The panel card's side of it, in popups/Popups.tsx's SectionCard:
 *   const key = useId();
 *   useLayoutEffect(() => panelShown(key, live), [live]);
 *   <Card … onLayout={(box) => reportPanel(key, box)}>
 */

import { useSyncExternalStore } from "react";
import type { LayoutBox } from "proscenium";

const laid = new Map<string, LayoutBox>();
const up = new Set<string>();
let shown: readonly LayoutBox[] = [];
const listeners = new Set<() => void>();

function changed(): void {
  const next = [...up].flatMap((key) => (laid.has(key) ? [laid.get(key)!] : []));
  if (next.length === shown.length && next.every((box, index) => box === shown[index])) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Panel card KEY laid out at BOX (its onLayout). */
export function reportPanel(key: string, box: LayoutBox): void {
  const was = laid.get(key);
  if (was && was.x === box.x && was.y === box.y && was.width === box.width && was.height === box.height) return;
  laid.set(key, { x: box.x, y: box.y, width: box.width, height: box.height });
  changed();
}

/** Whether panel card KEY is up: it reads as gone from the first frame of its going. */
export function panelShown(key: string, isUp: boolean): void {
  if (isUp) up.add(key);
  else up.delete(key);
  changed();
}

/** Drop all stored layout and visibility state for an unmounted panel card KEY. */
export function forgetPanel(key: string): void {
  up.delete(key);
  laid.delete(key);
  changed();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The boxes of the panels up on the screen. */
export function usePanelBoxes(): readonly LayoutBox[] {
  return useSyncExternalStore(subscribe, () => shown);
}
