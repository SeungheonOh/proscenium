/**
 * Layout and formatting helpers for notification decks and cards.
 */

import { cardBorderWidth } from "../ui.js";
import { useLook } from "../style.js";
import type { Notice } from "../session.js";

/** A collapsed deck (Layout.js): each card behind drops 10 px and loses 3.5% of its scale; three are drawn. */
export const deckPeek = 10;
export const deckShrink = 0.035;
export const deckDrawn = 3;
export const deckLastOpacity = 0.55;

/** Omarchy's notification type: Liberation Sans, where installed; the shell font fills in what it lacks. */
export function cardFont(font: string): string {
  return `Liberation Sans, ${font}`;
}

export interface Measures {
  edge: number;
  border: number;
  width: number;
  minWidth: number;
  maxWidth: number;
  padX: number;
  padY: number;
  slot: number;
  gap: number;
  compactGap: number;
  lineGap: number;
  stampGap: number;
  button: number;
  buttonGap: number;
  cardGap: number;
  deckGap: number;
  titleSize: number;
  closeSize: number;
}

/** The card's measures, Omarchy's (Toast.qml), at the look's scale and clamped to OUTPUT-WIDTH. */
export function useMeasures(outputWidth: number): Measures {
  const look = useLook();
  const { px } = look;
  const edge = look.size.edgeMargin;
  const border = cardBorderWidth("popup");
  const minWidth = Math.min(px(160), Math.max(120, outputWidth - 2 * edge));
  const room = Math.max(minWidth, outputWidth - 2 * edge);
  return {
    edge,
    border,
    width: Math.min(px(380), room),
    minWidth,
    maxWidth: Math.min(px(560), room),
    // The card grid's inset, the border's two pixels included: words keep a panel's 14 from the card's edge.
    padX: Math.max(4, look.size.popupPad - border),
    padY: Math.max(4, look.size.popupPad - border),
    slot: px(40),
    gap: px(12),
    compactGap: px(8),
    lineGap: px(3),
    stampGap: px(8),
    button: look.size.control,
    buttonGap: look.size.controlGap,
    cardGap: px(6),
    deckGap: px(11),
    titleSize: look.type.title,
    closeSize: Math.round(look.type.caption * 1.44),
  };
}

/** Who a card is from, for its deck: an application's cards stack; the shell's own and notify-send's stand alone. */
export function deckOf(notice: Notice): string {
  return notice.app && notice.app !== "notify-send" ? `app:${notice.app}` : `card:${notice.id}`;
}

const weekdayFormat = new Intl.DateTimeFormat("en", { weekday: "short" });

/** "", then minutes, then the time, then "yesterday", then the day. */
export function ago(at: number, now: number): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 300) return "";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  const then = new Date(at);
  if (new Date(now).toDateString() === then.toDateString())
    return `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  if (new Date(now - 86400000).toDateString() === then.toDateString()) return "yesterday";
  return weekdayFormat.format(then);
}

export interface Place {
  y: number;
  width: number;
  height: number;
  scale: number;
  opacity: number;
  front: boolean;
  hidden: boolean;
  deck: string;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Every card's place, newest deck first. A shut deck takes its front card's
 * size for all of its cards, so a taller one behind does not hang out of it.
 * Decks that would run past ROOM are hidden and counted.
 */
export function layOut(
  notices: readonly Notice[],
  sizeOf: (notice: Notice) => Size,
  openDeck: string | null,
  m: Measures,
  room: number,
) {
  const decks: { key: string; cards: Notice[] }[] = [];
  for (const notice of notices) {
    const key = deckOf(notice);
    const deck = decks.find((each) => each.key === key);
    if (deck) deck.cards.push(notice);
    else decks.push({ key, cards: [notice] });
  }
  const places = new Map<number, Place>();
  let y = 0;
  let width = 0;
  let over = 0;
  for (const deck of decks) {
    const open = deck.key === openDeck;
    const top = y;
    const front = sizeOf(deck.cards[0]!);
    let bottom = top;
    const mine: [number, Place][] = [];
    deck.cards.forEach((notice, r) => {
      if (open) {
        const size = sizeOf(notice);
        mine.push([
          notice.id,
          { y: bottom, ...size, scale: 1, opacity: 1, front: r === 0, hidden: false, deck: deck.key },
        ]);
        bottom += size.height + m.cardGap;
      } else {
        const shown = r < deckDrawn;
        mine.push([
          notice.id,
          {
            y: top + r * deckPeek,
            ...front,
            scale: Math.max(0.7, 1 - r * deckShrink),
            opacity: r === 0 ? 1 : shown ? (r === deckDrawn - 1 ? deckLastOpacity : 0.85) : 0,
            front: r === 0,
            hidden: !shown,
            deck: deck.key,
          },
        ]);
      }
    });
    if (open) bottom -= m.cardGap;
    else bottom = top + front.height + Math.min(deck.cards.length - 1, deckDrawn - 1) * deckPeek;
    const fits = bottom <= room || top === 0;
    for (const [id, place] of mine) places.set(id, fits ? place : { ...place, hidden: true, opacity: 0 });
    if (!fits) {
      over += deck.cards.length;
      continue;
    }
    for (const [, place] of mine) if (!place.hidden) width = Math.max(width, place.width);
    y = bottom + m.deckGap;
  }
  return { decks, places, height: Math.max(0, y - m.deckGap), width, over };
}

/** How wide the stack's widest card is, as measured, before it is laid out. */
export function widest(notices: readonly Notice[], sizes: ReadonlyMap<number, Size>, m: Measures): number {
  return Math.max(0, ...notices.map((notice) => sizes.get(notice.id)?.width ?? m.width));
}
