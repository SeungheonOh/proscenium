/**
 * A search line over a list: the launcher in each of its modes, and the keys.
 * What is typed narrows the list, the arrows move the selection, Return
 * activates it. The card is Omarchy's menu card: it opens centred, and from
 * the first keystroke its top edge stays where it is.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, Image, Preload, useFeature, type StageKeyEvent } from "proscenium";
import { useSession } from "../session.js";
import { revealAfter, useLook } from "../style.js";
import { cardInnerSize } from "../ui.js";
import {
  cardChrome,
  EmptyState,
  emptyHeight,
  Field,
  listKey,
  metrics,
  movedBy,
  Overlay,
  useListFrame,
} from "./Overlay.js";
import { foldHeight, layoutRows, PickList } from "./PickList.js";

export interface PickerProps<T> {
  placeholder: string;
  /** The card's width at font size 12. */
  width: number;
  /** The rows for what is typed. Keep it the same function while its answers are the same. */
  itemsFor: (query: string) => readonly T[];
  keyOf: (item: T) => string;
  renderRow: (item: T, selected: boolean) => ReactNode;
  /** A row's height, if not Omarchy's 50 pixels; keep it the same function. */
  heightOf?: (item: T) => number;
  /** The most rows shown at once, before the list folds; as many as fit unless given. */
  rows?: number;
  /** The card's greatest height at font size 12, if it has one. */
  maxHeight?: number;
  /** The row selected while nothing is typed: the first unless given. */
  initial?: number;
  /** The selection moved to ITEM (null when nothing matches). */
  onSelect?: (item: T | null) => void;
  onActivate: (item: T) => void;
  /** What to say when no row matches QUERY, or there are none at all. */
  empty: (query: string) => string;
  /** At the search line's right end. */
  trailing?: ReactNode;
  /** A key before the list sees it; true if it was used. */
  onKey?: (event: StageKeyEvent) => boolean;
  /** The image file a row of ITEM draws, if it draws one: see Held. */
  imageOf?: (item: T) => string | null;
  /** What lies over the card, e.g. a question it asks. */
  over?: ReactNode;
}

/**
 * Keeps image files loaded, drawn at SIZE (logical pixels, as the rows draw them).
 * An image is read when the first thing that draws it appears and dropped with the
 * last, and reading takes a frame or two: a row that comes back after its list was
 * empty, or that the list leaps to, would show its text first and its icon after.
 * The compositor keeps preloaded pictures decoded and uploaded while this is
 * mounted, at the size they are drawn, so a row's icon is there in its first frame
 * (4 bytes x side^2 each, side being SIZE times the output's scale). One without
 * "image-preload" keeps a pixel of each drawn, all but transparent: a node at
 * opacity 0 is never drawn, and so keeps nothing.
 */
export function Held({ sources, size }: { sources: readonly string[]; size: number }) {
  const preloads = useFeature("image-preload");
  if (preloads) return <Preload sources={sources} size={size} />;
  return (
    <Box position="absolute" x={0} y={0} width={1} height={1} opacity={0.004} interactive={false}>
      {sources.map((source) => (
        <Image key={source} src={source} width={1} height={1} />
      ))}
    </Box>
  );
}

export function Picker<T>({
  placeholder,
  width,
  itemsFor,
  keyOf,
  renderRow,
  heightOf,
  rows,
  maxHeight,
  initial = 0,
  onSelect,
  onActivate,
  empty,
  trailing,
  onKey,
  imageOf,
  over,
}: PickerProps<T>) {
  const look = useLook();
  const session = useSession();
  const m = metrics(look);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initial);
  const items = useMemo(() => itemsFor(query), [itemsFor, query]);
  const index = Math.min(selected, items.length - 1);

  const layout = useMemo(() => layoutRows(items.map((item) => heightOf?.(item) ?? m.row), -1, m), [items, heightOf, m.row]);
  const byRows = rows === undefined ? Infinity : rows * m.row + (rows - 1) * m.gap + m.gap + m.peek;
  const capped = Math.min(byRows, maxHeight === undefined ? Infinity : look.px(maxHeight) - cardChrome(look));
  const { frame, list, freeze } = useListFrame(width, cardChrome(look), (available) =>
    items.length === 0 ? emptyHeight(look) : foldHeight(layout, Math.min(available, capped), m),
  );
  const { width: inner } = cardInnerSize(look, "menu", frame.width, frame.height, m.pad);

  // Every image the unfiltered list draws, read from the moment the card opens:
  // whatever a search then brings up has its icon ready, and none pops in.
  const [held, setHeld] = useState<string[]>(() =>
    imageOf ? [...new Set(itemsFor("").flatMap((item) => imageOf(item) ?? []))] : [],
  );
  useEffect(() => {
    if (!imageOf) return;
    setHeld((prev) => {
      const seen = new Set(prev);
      let added = false;
      for (const item of [...items.slice(0, 24), ...items.slice(-12)]) {
        const source = imageOf(item);
        if (source !== null && !seen.has(source)) {
          seen.add(source);
          added = true;
        }
      }
      return added ? [...seen] : prev;
    });
  }, [imageOf, items]);

  const choose = (next: number, among: readonly T[] = items) => {
    setSelected(next);
    onSelect?.(among[next] ?? null);
  };

  const type = (text: string) => {
    freeze();
    setQuery(text);
    choose(text === "" ? initial : 0, itemsFor(text));
  };

  const key = (event: StageKeyEvent) => {
    if (onKey?.(event)) return true;
    const meaning = listKey(event);
    if (!meaning) return false;
    const next = movedBy(meaning, index, items.length);
    if (next === null) {
      const item = items[index];
      if (item !== undefined) onActivate(item);
    } else if (next !== index && items.length > 0) {
      choose(next);
    }
    return true;
  };

  return (
    <Overlay frame={frame} onClose={session.close} over={over}>
      <Field
        value={query}
        onChange={type}
        placeholder={placeholder}
        onKey={key}
        onClose={session.close}
        onTab={(by) => {
          const next = movedBy({ kind: "move", by }, index, items.length);
          if (next !== null && next !== index && items.length > 0) choose(next);
        }}
        trailing={trailing}
      />
      <Box height={m.headerGap} flexShrink={0} />
      <Box
        width={inner}
        height={list}
        flexShrink={0}
        clip
        transition={{ width: look.motion.resize, height: look.motion.resize }}
      >
        {items.length > 0 ? (
          <PickList
            items={items}
            keyOf={keyOf}
            renderRow={renderRow}
            layout={layout}
            selected={index}
            onSelect={choose}
            onActivate={(at) => {
              const item = items[at];
              if (item !== undefined) onActivate(item);
            }}
            width={inner}
            height={list}
            resetKey={query}
          />
        ) : (
          <EmptyState
            text={empty(query)}
            width={inner}
            height={list}
            initial={{ opacity: 0 }}
            transition={{ opacity: revealAfter(look, look.motion.resize, 0.35) }}
          />
        )}
      </Box>
      {imageOf && held.length > 0 && <Held sources={held} size={look.type.iconLarge} />}
    </Overlay>
  );
}
