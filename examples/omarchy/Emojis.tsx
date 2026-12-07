/**
 * The emoji picker (Super+Ctrl+E), as Omarchy's (plugins/emojis/Emojis.qml):
 * a card 400 by 500, emojis in 44-pixel cells eight to a row, found by their
 * keywords. Left and Right step through them, wrapping; Up and Down go a row,
 * Page Up and Page Down a page. Return, or a click, puts the emoji into the
 * window that had the keyboard, as omarchy-menu-emoji-insert does: the card
 * goes and the emoji is pasted there with Shift+Insert, and, copied only for
 * that, it is not kept in the clipboard's history. On a compositor that cannot
 * send keys it is copied, for the window's own paste.
 *
 * The emojis and their keywords are Omarchy's own list, read where Omarchy is
 * installed; without Omarchy the picker says it has none.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Group, instant, Rect, Text, useClipboard, useFocusedWindow, type StageKeyEvent, type StagePointerEvent, type StageWheelEvent } from "proscenium";
import { pasteInto } from "./Clipboard.js";
import { omarchyPath } from "./launcher/omarchy.js";
import { EmptyState, Field, metrics, Overlay, OverlayLayer, Presence, useFixedFrame } from "./launcher/Overlay.js";
import { useSession, useSurfaceIs } from "./session.js";
import { useLook } from "./style.js";
import { cardBorderWidth, cardInnerSize, edgeFade, innerRadius, rowFill } from "./ui.js";
import { useSettled } from "./AppGrid.js";

interface Emoji {
  /** The emoji. */
  e: string;
  /** Its keywords, space-separated. */
  k: string;
}

/** Omarchy's emoji list, lazily read on first open; empty where Omarchy is not installed. */
let cachedEmojis: readonly Emoji[] | null = null;
function loadEmojis(): readonly Emoji[] {
  if (cachedEmojis !== null) return cachedEmojis;
  if (!omarchyPath) {
    cachedEmojis = [];
    return cachedEmojis;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(omarchyPath, "shell/plugins/emojis/emojis.json"), "utf8"));
    cachedEmojis = Array.isArray(parsed) ? parsed.filter((each): each is Emoji => typeof each?.e === "string") : [];
  } catch {
    cachedEmojis = [];
  }
  return cachedEmojis;
}

/** At most this many are shown for a search, as Omarchy caps it. */
const most = 1000;

export function Emojis() {
  const open = useSurfaceIs((surface) => surface?.kind === "emoji");
  return (
    <OverlayLayer>
      <Presence open={open}>
        <EmojiCard key="emoji" />
      </Presence>
    </OverlayLayer>
  );
}

function EmojiCard() {
  const session = useSession();
  const look = useLook();
  const m = metrics(look);
  const { copy } = useClipboard();
  const border = cardBorderWidth("menu");
  // Eight columns and nine rows of 44-pixel cells inside the card's border, padding and search line.
  const frame = useFixedFrame(8 * 44 + 2 * (18 + border), 9 * 44 + 2 * (18 + border) + 34 + 6);
  // The window the keyboard was in as the card came: what the emoji goes into.
  const focusedNow = useFocusedWindow();
  const target = useRef(focusedNow);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const emojis = useMemo(() => loadEmojis(), []);
  const found = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    const all = wanted === "" ? emojis : emojis.filter((emoji) => emoji.k.toLowerCase().includes(wanted));
    return all.slice(0, most);
  }, [emojis, query]);

  const cell = Math.max(look.px(44), look.type.display + look.space.md);
  const innerBox = cardInnerSize(look, "menu", frame.width, frame.height, m.pad);
  const inner = innerBox.width;
  const columns = Math.max(1, Math.floor(inner / cell));
  const height = innerBox.height - m.header - m.headerGap;
  const page = Math.max(1, Math.floor(height / cell));
  const count = found.length;
  const index = count === 0 ? -1 : Math.min(selected, count - 1);

  const pick = (at: number) => {
    const emoji = found[at];
    if (!emoji) return;
    session.close();
    if (!pasteInto(target.current, emoji.e, copy, false)) session.notify({ title: "Copied", body: emoji.e });
  };

  const key = (event: StageKeyEvent) => {
    if (event.modifiers.includes("alt") || event.modifiers.includes("logo")) return false;
    if (count === 0) return ["Left", "Right", "Up", "Down", "Prior", "Next", "Return", "KP_Enter"].includes(event.key);
    const at = Math.max(0, index);
    const clamp = (next: number) => Math.max(0, Math.min(count - 1, next));
    switch (event.key) {
      case "Left":
      case "KP_Left":
        setSelected((at - 1 + count) % count);
        return true;
      case "Right":
      case "KP_Right":
        setSelected((at + 1) % count);
        return true;
      case "Up":
      case "KP_Up":
        setSelected(clamp(at - columns));
        return true;
      case "Down":
      case "KP_Down":
        setSelected(clamp(at + columns));
        return true;
      case "Prior":
      case "Page_Up":
        setSelected(clamp(at - columns * page));
        return true;
      case "Next":
      case "Page_Down":
        setSelected(clamp(at + columns * page));
        return true;
      case "Return":
      case "KP_Enter":
        pick(at);
        return true;
    }
    return false;
  };

  return (
    <Overlay frame={frame} onClose={session.close}>
      <Field
        value={query}
        onChange={(text) => {
          setQuery(text);
          setSelected(0);
        }}
        placeholder="Search emojis…"
        onKey={key}
        onClose={session.close}
      />
      <Box height={m.headerGap} flexShrink={0} />
      {count === 0 ? (
        <EmptyState
          text={emojis.length === 0 ? "No emoji list: Omarchy is not installed" : `No matches for “${query.trim()}”`}
          width={inner}
          height={height}
        />
      ) : (
        <Grid
          found={found}
          selected={index}
          onSelect={setSelected}
          onPick={pick}
          cell={cell}
          columns={columns}
          width={columns * cell}
          height={height}
          resetKey={query}
        />
      )}
    </Overlay>
  );
}

interface GridProps {
  found: readonly Emoji[];
  selected: number;
  onSelect: (index: number) => void;
  onPick: (index: number) => void;
  cell: number;
  columns: number;
  width: number;
  height: number;
  resetKey: string;
}

/** The emojis in rows of COLUMNS cells: only the rows near the view are drawn, and the view glides to the selection. */
function Grid({ found, selected, onSelect, onPick, cell, columns, width, height, resetKey }: GridProps) {
  const look = useLook();
  const rows = Math.ceil(found.length / columns);
  const total = rows * cell;
  const most = Math.max(0, total - height);
  const [scroll, setScroll] = useState(0);
  // What was last shown, to tell a step from a leap: a leap does not glide past rows that are not there.
  const was = useRef({ selected, resetKey, scroll });
  const fresh = was.current.resetKey !== resetKey;
  let s = fresh ? 0 : Math.max(0, Math.min(most, scroll));
  if (fresh || was.current.selected !== selected) {
    // Its row whole, and the row each side of it where there is one.
    const top = Math.floor(selected / columns) * cell;
    const around = height >= 3 * cell ? cell : 0;
    if (top + cell + around > s + height) s = Math.min(most, top + cell + around - height);
    if (top - around < s) s = Math.max(0, top - around);
  }
  if (s !== scroll) {
    // Sync scroll offset in commit phase instead of calling setState during render.
  }
  const leap = fresh || Math.abs(s - was.current.scroll) > height;
  useLayoutEffect(() => {
    was.current = { selected, resetKey, scroll: s };
    if (s !== scroll) setScroll(s);
  });

  // Opening, only the rows in view are built; the two either side, for a glide, once the card has arrived.
  const settled = useSettled();
  const first = Math.max(0, Math.floor(s / cell) - (settled ? 2 : 0));
  const last = Math.min(rows, Math.ceil((s + height) / cell) + (settled ? 2 : 0));
  const at = (event: StagePointerEvent) => {
    const column = Math.floor(event.localX / cell);
    const row = Math.floor((event.localY + s) / cell);
    const index = row * columns + column;
    return column < columns && index < found.length ? index : -1;
  };
  const reach = look.px(20);

  return (
    <Box
      width={width}
      height={height}
      flexShrink={0}
      alignSelf="center"
      clip
      shaders={[
        {
          id: "edges",
          shader: edgeFade,
          uniforms: { top: s > 0.5 ? reach : 0, bottom: s < most - 0.5 ? reach : 0 },
          transition: look.motion.quick,
        },
      ]}
    >
      <Group position="absolute" x={0} y={-s} transition={leap ? instant : { default: look.motion.scroll }}>
        {selected >= 0 && (
          <Rect
            x={(selected % columns) * cell}
            y={Math.floor(selected / columns) * cell}
            width={cell}
            height={cell}
            radius={innerRadius(look)}
            fill={rowFill(look, { selected: true })}
            transition={{ default: leap ? instant : look.motion.glide, fill: look.motion.theme }}
          />
        )}
        {found.slice(first * columns, last * columns).map((emoji, offset) => {
          const index = first * columns + offset;
          return (
            <Box
              key={`${index}:${emoji.e}`}
              position="absolute"
              x={(index % columns) * cell}
              y={Math.floor(index / columns) * cell}
              width={cell}
              height={cell}
              alignItems="center"
              justifyContent="center"
            >
              <Text font={look.font} size={look.type.display} maxLines={1}>
                {emoji.e}
              </Text>
            </Box>
          );
        })}
      </Group>
      <Group
        position="absolute"
        x={0}
        y={0}
        width={width}
        height={height}
        cursor="pointer"
        onPointerMove={(event: StagePointerEvent) => {
          const index = at(event);
          if (index >= 0 && index !== selected) onSelect(index);
        }}
        onPointerUp={(event: StagePointerEvent) => {
          const index = at(event);
          if (index >= 0) onPick(index);
        }}
        onWheel={(event: StageWheelEvent) => {
          if (event.orientation !== "vertical") return;
          event.stopPropagation();
          const by = event.source === "wheel" ? Math.sign(event.delta) * 3 * cell : event.delta;
          setScroll((was) => Math.max(0, Math.min(most, was + by)));
        }}
      />
    </Box>
  );
}
