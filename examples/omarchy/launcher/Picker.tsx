/**
 * A field over a list: what the launcher is in each of its modes. What is
 * typed narrows the list, the arrows move the selection, Return activates it.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Image, type StageKeyEvent } from "proscenium";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import { Label, type GlyphName } from "../ui.js";
import {
  cardChrome,
  Field,
  fieldGap,
  fieldHeight,
  iconCell,
  listKey,
  movedBy,
  Overlay,
  rowHeight,
  useOverlayFrame,
} from "./Overlay.js";
import { useInks } from "./ink.js";
import { PickList } from "./PickList.js";

export interface PickerProps<T> {
  icon: GlyphName;
  placeholder: string;
  /** The card's width at font size 12. */
  width: number;
  /** Rows shown at once, at most. */
  rows: number;
  /** The rows for what is typed. Keep it the same function while its answers are the same. */
  itemsFor: (query: string) => readonly T[];
  keyOf: (item: T) => string;
  renderRow: (item: T, selected: boolean) => ReactNode;
  /** The row selected while nothing is typed: the first unless given. */
  initial?: number;
  /** The selection moved to ITEM (null when nothing matches). */
  onSelect?: (item: T | null) => void;
  onActivate: (item: T) => void;
  /** What to say when no row matches QUERY, or there are none at all. */
  empty: (query: string) => string;
  /** At the field's right end. */
  trailing?: ReactNode;
  /** A key before the list sees it; true if it was used. */
  onKey?: (event: StageKeyEvent) => boolean;
  /** The image file a row of ITEM draws, if it draws one: see Held. */
  imageOf?: (item: T) => string | null;
}

/**
 * Keeps image files loaded. An image is read when the first thing that draws it
 * appears and dropped with the last, and reading takes a frame or two: a row
 * that comes back after its list was empty, or that the list leaps to, would
 * show its text first and its icon after. The list's rows keep theirs here
 * while the card is open, so only a row never listed before has to read.
 */
function Held({ sources }: { sources: readonly string[] }) {
  return (
    <Box position="absolute" x={0} y={0} width={1} height={1} opacity={0} clip>
      {sources.map((source) => (
        <Image key={source} src={source} width={1} height={1} />
      ))}
    </Box>
  );
}

export function Picker<T>({
  icon,
  placeholder,
  width,
  rows,
  itemsFor,
  keyOf,
  renderRow,
  initial = 0,
  onSelect,
  onActivate,
  empty,
  trailing,
  onKey,
  imageOf,
}: PickerProps<T>) {
  const look = useLook();
  const inks = useInks();
  const session = useSession();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initial);
  const items = useMemo(() => itemsFor(query), [itemsFor, query]);
  const index = Math.min(selected, items.length - 1);

  const row = rowHeight(look);
  const above = cardChrome(look) + fieldHeight(look) + fieldGap(look);
  const frame = useOverlayFrame(width);
  const fit = Math.max(1, Math.min(rows, Math.floor((frame.maxHeight - above) / row)));
  const inner = frame.width - 2 * look.size.popupPad;
  // The list's height in rows, and whether it just lost some: the card then follows at once.
  const shown = Math.max(1, Math.min(fit, items.length));
  const before = useRef(shown);
  const shrank = shown < before.current;
  useEffect(() => {
    before.current = shown;
  });

  // The images of the rows a list starts and ends with: the ones shown first, and the ones a key leaps to.
  const held = useRef(new Set<string>());
  if (imageOf) {
    for (const item of [...items.slice(0, 2 * fit), ...items.slice(-fit)]) {
      const source = imageOf(item);
      if (source !== null) held.current.add(source);
    }
  }

  const choose = (next: number, among: readonly T[] = items) => {
    setSelected(next);
    onSelect?.(among[next] ?? null);
  };

  const type = (text: string) => {
    setQuery(text);
    choose(text === "" ? initial : 0, itemsFor(text));
  };

  const key = (event: StageKeyEvent) => {
    if (onKey?.(event)) return true;
    const meaning = listKey(event);
    if (!meaning) return false;
    const next = movedBy(meaning, index, items.length, fit);
    if (next === null) {
      const item = items[index];
      if (item !== undefined) onActivate(item);
    } else if (next !== index && items.length > 0) {
      choose(next);
    }
    return true;
  };

  return (
    <Overlay frame={frame} onClose={session.close} snap={shrank}>
      <Field
        icon={icon}
        value={query}
        onChange={type}
        placeholder={placeholder}
        onKey={key}
        onTab={(by) => {
          const next = movedBy({ kind: "move", by, wrap: true }, index, items.length, fit);
          if (next !== null && next !== index && items.length > 0) choose(next);
        }}
        trailing={trailing}
      />
      <Box height={fieldGap(look)} flexShrink={0} />
      {items.length > 0 ? (
        <PickList
          items={items}
          keyOf={keyOf}
          renderRow={renderRow}
          selected={index}
          onSelect={choose}
          onActivate={(at) => {
            const item = items[at];
            if (item !== undefined) onActivate(item);
          }}
          width={inner}
          rows={fit}
          resetKey={query}
        />
      ) : (
        <Box
          height={row}
          flexShrink={0}
          flexDirection="row"
          alignItems="center"
          paddingLeft={look.size.rowPadX + iconCell(look) + look.space.lg}
          paddingRight={look.size.rowPadX}
        >
          <Label color={inks.note} flexShrink={1}>
            {empty(query)}
          </Label>
        </Box>
      )}
      {imageOf && <Held sources={[...held.current]} />}
    </Overlay>
  );
}
