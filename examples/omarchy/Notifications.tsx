/**
 * Notifications, as Omarchy's shell draws them (plugins/notifications): cards
 * hung from the screen's top right, 5 px under the bar and from the edge, the
 * newest on top, grouped into a deck per application. A collapsed deck shows
 * its newest card with two more peeking 10 px under it; the pointer opens the
 * deck it is over, and holds every card's time while it is there. A card
 * drops in from 24 px above over 250 ms and rises away over 200 ms, and the
 * cards around it glide on the same clock; an update to a card (a sender's
 * replaces_id, a progress bar) changes it where it is.
 *
 * Left click runs the card's default action or brings the sender's window
 * forward; right or middle click dismisses it. The keys are Omarchy's
 * (default/hypr/bindings/utilities.lua): Super+Comma acts on the newest,
 * Super+Alt+Comma dismisses it, Super+Shift+Comma dismisses all,
 * Super+Ctrl+Comma hands the keyboard to the cards, Super+Shift+Alt+Comma
 * brings the last few back, Super+Ctrl+Alt+Comma silences them.
 *
 * A phone has them at the bottom instead, the newest lowest: its top is where
 * the bar's popups drop and the launcher's field is.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Group,
  Image,
  Rect,
  Screen,
  Shortcut,
  Text,
  tween,
  scale,
  useKeyboardGrab,
  useRemote,
  type LayoutBox,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { config } from "./config.js";
import { useWorkspaces } from "./Desk.js";
import { useLocked } from "./Lock.js";
import { flashMessage } from "./Osd.js";
import { useSession, type Notice } from "./session.js";
import { alpha, useLook, type Look } from "./style.js";
import {
  attachServer,
  dismiss,
  dismissAll,
  hold,
  invoke,
  newest,
  replayHistory,
  setFullscreen,
  setLinkColor,
} from "./system/notifications.js";
import { Card, glyph } from "./ui.js";

/** Omarchy's motion for the cards (Service.qml): in over 250 ms, out over 200, on its strong ease-out. */
const easeOutQuint: [number, number, number, number] = [0.23, 1, 0.32, 1];
const arriveSeconds = 0.25;
const leaveSeconds = 0.2;
/** A crossfade inside a card (Toast.qml `fade`). */
const fadeSeconds = 0.15;
/** How far a card drops in from, and rises by on its way out. */
const travel = 24;
/** The pointer may cross a gap between cards this long before an open deck closes (Service.qml collapseGrace). */
const collapseGrace = 120;
/** The keyboard goes back after this long without a key (Service.qml keyboardIdle). */
const keyboardIdle = 10000;

/** A collapsed deck (Layout.js): each card behind drops 10 px and loses 3.5% of its scale; three are drawn. */
const peek = 10;
const shrink = 0.035;
const drawn = 3;
const lastDrawn = 0.55;

/** Omarchy's notification type: Liberation Sans, where installed; the shell font fills in what it lacks. */
function cardFont(look: Look): string {
  return `Liberation Sans, ${look.font}`;
}

/** Qt.darker: the color with its value divided by FACTOR. */
function darker(color: string, factor: number): string {
  const channels = [1, 3, 5].map((at) => Math.round(parseInt(color.slice(at, at + 2), 16) / factor));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** The card's measures, Omarchy's (Toast.qml), at the look's scale. */
function useMeasures() {
  const look = useLook();
  const { px } = look;
  return {
    edge: px(config.gapsOut / 2),
    border: 2,
    width: px(380),
    minWidth: px(160),
    maxWidth: px(560),
    padX: px(12),
    padY: px(7),
    padYBody: px(10),
    slot: px(40),
    gap: px(12),
    compactGap: px(8),
    lineGap: px(3),
    stampGap: px(8),
    segment: look.size.control + px(6),
    cardGap: px(6),
    deckGap: px(11),
    titleSize: look.type.title,
    closeSize: Math.round(look.type.caption * 1.44),
  };
}
type Measures = ReturnType<typeof useMeasures>;

/** Who a card is from, for its deck: an application's cards stack; the shell's own and notify-send's stand alone. */
function deckOf(notice: Notice): string {
  return notice.app && notice.app !== "notify-send" ? `app:${notice.app}` : `card:${notice.id}`;
}

/** "", then minutes, then the time, then "yesterday", then the day (Toast.qml ago()). */
function ago(at: number, now: number): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 300) return "";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  const then = new Date(at);
  if (new Date(now).toDateString() === then.toDateString())
    return `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  if (new Date(now - 86400000).toDateString() === then.toDateString()) return "yesterday";
  return then.toLocaleDateString("en", { weekday: "short" });
}

/** Where a card goes, from Layout.js compute(). */
interface Place {
  y: number;
  width: number;
  height: number;
  scale: number;
  opacity: number;
  front: boolean;
  hidden: boolean;
  deck: string;
}

interface Size {
  width: number;
  height: number;
}

/**
 * Every card's place, newest deck first. A shut deck takes its front card's
 * size for all of its cards, so a taller one behind does not hang out of it.
 * Decks that would run past ROOM are hidden and counted.
 */
function layOut(notices: readonly Notice[], sizeOf: (notice: Notice) => Size, openDeck: string | null, m: Measures, room: number) {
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
        mine.push([notice.id, { y: bottom, ...size, scale: 1, opacity: 1, front: r === 0, hidden: false, deck: deck.key }]);
        bottom += size.height + m.cardGap;
      } else {
        const shown = r < drawn;
        mine.push([
          notice.id,
          {
            y: top + r * peek,
            ...front,
            scale: Math.max(0.7, 1 - r * shrink),
            opacity: r === 0 ? 1 : shown ? (r === drawn - 1 ? lastDrawn : 0.85) : 0,
            front: r === 0,
            hidden: !shown,
            deck: deck.key,
          },
        ]);
      }
    });
    if (open) bottom -= m.cardGap;
    else bottom = top + front.height + Math.min(deck.cards.length - 1, drawn - 1) * peek;
    // Never past the screen: what does not fit waits, counted, until there is room.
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

/** A card leaving: where it was, and where it rises to. */
interface Departure {
  notice: Notice;
  place: Place;
  until: number;
}

export function Notifications() {
  const session = useSession();
  const { notices, output, quiet, setQuiet } = session;
  const look = useLook();
  const m = useMeasures();
  const remote = useRemote();
  const meta = useMeta();
  const { fullscreen } = useWorkspaces();
  const locked = useLocked();

  useEffect(() => attachServer(), []);
  useLayoutEffect(() => setLinkColor(look.color.accent), [look.color.accent]);
  useLayoutEffect(() => setFullscreen(fullscreen), [fullscreen]);

  // What each card measured itself at, and which deck the pointer or the keyboard has open.
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(new Map());
  const [hover, setHover] = useState<{ card: number; deck: string } | null>(null);
  const [keyboard, setKeyboard] = useState<number | null>(null);
  const grace = useRef<NodeJS.Timeout | null>(null);
  const idle = useRef<NodeJS.Timeout | null>(null);
  const [now, setNow] = useState(Date.now());

  // The age stamps read against a clock that ticks only while there are cards.
  useEffect(() => {
    if (notices.length === 0) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(timer);
  }, [notices.length > 0]);

  const measured = (id: number, box: LayoutBox) => {
    setSizes((all) => {
      const was = all.get(id);
      if (was && Math.abs(was.width - box.width) < 0.5 && Math.abs(was.height - box.height) < 0.5) return all;
      const next = new Map(all);
      next.set(id, { width: box.width, height: box.height });
      return next;
    });
  };
  // Sizes of cards gone are let go.
  useEffect(() => {
    if ([...sizes.keys()].some((id) => !notices.some((notice) => notice.id === id) && !departures.current.has(id)))
      setSizes((all) => new Map([...all].filter(([id]) => notices.some((notice) => notice.id === id))));
  }, [notices]);

  const selected = keyboard !== null && notices.some((notice) => notice.id === keyboard) ? keyboard : null;
  const openDeck = selected !== null ? deckOf(notices.find((notice) => notice.id === selected)!) : (hover?.deck ?? null);
  // Nothing goes while the cards are read.
  const reading = hover !== null || selected !== null;
  useEffect(() => hold(reading), [reading]);
  useEffect(() => () => hold(false), []);

  const top = look.barHeight + m.edge;
  const room = output.height - top - m.edge;
  const sizeOf = (notice: Notice): Size => {
    const size = sizes.get(notice.id);
    return size ?? { width: m.width, height: look.px(58) };
  };
  const layout = layOut(notices, sizeOf, openDeck, m, room);

  // A card that went keeps its last place to rise out of, under the ones closing in over it.
  const departures = useRef(new Map<number, Departure>());
  const last = useRef<{ notices: readonly Notice[]; places: Map<number, Place> }>({ notices: [], places: new Map() });
  const [, settle] = useState(0);
  const arrived = useRef(new Set<number>());
  const clock = useRef(arriveSeconds);
  if (last.current.notices !== notices) {
    const ids = new Set(notices.map((notice) => notice.id));
    let left = false;
    for (const notice of last.current.notices) {
      const place = last.current.places.get(notice.id);
      if (ids.has(notice.id) || !place || departures.current.has(notice.id)) continue;
      departures.current.set(notice.id, { notice, place, until: Date.now() + leaveSeconds * 1000 });
      left = true;
    }
    const fresh = notices.some((notice) => !last.current.notices.some((each) => each.id === notice.id));
    // Whatever moves takes the clock of what made it move: an arrival's 250 ms, a departure's 200.
    clock.current = fresh ? arriveSeconds : left ? leaveSeconds : clock.current;
    last.current = { notices, places: layout.places };
  } else last.current.places = layout.places;
  useEffect(() => {
    if (departures.current.size === 0) return;
    const soonest = Math.min(...[...departures.current.values()].map((each) => each.until));
    const timer = setTimeout(
      () => {
        for (const [id, each] of departures.current) if (each.until <= Date.now()) departures.current.delete(id);
        settle((n) => n + 1);
      },
      Math.max(0, soonest - Date.now()) + 20,
    );
    return () => clearTimeout(timer);
  });

  // The pointer: over a card opens its deck; off them all, a moment later, it shuts.
  const enter = (notice: Notice) => {
    if (grace.current) clearTimeout(grace.current);
    grace.current = null;
    clock.current = arriveSeconds;
    setHover({ card: notice.id, deck: deckOf(notice) });
  };
  const leave = () => {
    if (grace.current) clearTimeout(grace.current);
    grace.current = setTimeout(() => {
      grace.current = null;
      clock.current = leaveSeconds;
      setHover(null);
    }, collapseGrace);
  };
  useEffect(() => {
    if (hover && !notices.some((notice) => notice.id === hover.card) && !grace.current) leave();
  }, [notices, hover]);

  /** The sender's window, by its desktop entry or its name: what a click on its card brings forward. */
  const windowOf = (notice: Notice): number | null => {
    const squash = (text: string) => text.toLowerCase().replace(/\.desktop$/, "").replace(/[^a-z0-9.]+/g, "");
    const wanted = [notice.desktop, notice.app].filter((name): name is string => !!name && name !== "notify-send").map(squash);
    if (!wanted.length) return null;
    let found: number | null = null;
    for (const [id, info] of meta.windows) {
      const app = squash(info.appId);
      if (wanted.some((want) => app === want || app.endsWith(`.${want}`) || want.endsWith(`.${app}`) || app.replace(/\./g, "") === want.replace(/\./g, "")))
        found = id;
    }
    return found;
  };
  /** A click: the sender's default action, or its window, and the card goes (Service.qml activate). */
  const activate = (notice: Notice) => {
    if (notice.hasDefault) {
      invoke(notice.id, "default");
      return;
    }
    const window = windowOf(notice);
    if (window !== null) meta.reveal(window);
    dismiss(notice.id);
  };
  /** Super+Comma: with one thing to do, that; with several, the keyboard to choose; with none, it goes. */
  const act = () => {
    const card = newest();
    if (!card) return;
    const deeds = card.actions?.length ?? 0;
    const click = !!card.hasDefault || windowOf(card) !== null;
    if (deeds + (click ? 1 : 0) > 1) startKeyboard(card.id);
    else if (click) activate(card);
    else if (deeds) invoke(card.id, card.actions![0]!.key);
    else dismiss(card.id);
  };

  // The keyboard: arrows move between cards, a number presses a button, Return clicks, Delete dismisses.
  const order = layout.decks.flatMap((deck) => deck.cards.map((card) => card.id));
  const restartIdle = () => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setKeyboard(null), keyboardIdle);
  };
  const startKeyboard = (id?: number) => {
    const first = id ?? order[0];
    if (first === undefined) return;
    setKeyboard(first);
    restartIdle();
  };
  const stopKeyboard = () => {
    if (idle.current) clearTimeout(idle.current);
    setKeyboard(null);
  };
  useEffect(() => {
    if (keyboard !== null && selected === null) {
      // The card it had went: the one in its place, or none.
      if (order.length) setKeyboard(order[0]!);
      else stopKeyboard();
    }
  }, [keyboard, selected, order.length]);
  useKeyboardGrab(
    selected === null
      ? null
      : (event: StageKeyEvent) => {
          if (!event.pressed) return;
          restartIdle();
          const card = notices.find((notice) => notice.id === selected)!;
          const at = order.indexOf(selected);
          const move = (step: number) => {
            const next = order[at + step];
            if (next !== undefined) setKeyboard(next);
          };
          if (event.key === "Escape") stopKeyboard();
          else if (["Down", "j", "Tab"].includes(event.key)) move(1);
          else if (["Up", "k", "ISO_Left_Tab"].includes(event.key)) move(-1);
          else if (event.key === "Return" || event.key === "KP_Enter") {
            stopKeyboard();
            activate(card);
          } else if (event.key === "Delete" || event.key === "BackSpace") {
            setKeyboard(order[at + 1] ?? order[at - 1] ?? null);
            dismiss(card.id);
          } else if (/^[1-9]$/.test(event.text) && Number(event.text) <= (card.actions?.length ?? 0)) {
            stopKeyboard();
            invoke(card.id, card.actions![Number(event.text) - 1]!.key);
          }
        },
  );

  const right = output.width - m.edge;
  // On a phone, the newest lowest, over the dock and the keyboard.
  const base = look.touch ? output.height - remote.keyboardHeight - look.px(34) - m.edge - layout.height : top;
  // The cards are clipped at the bar, so one dropping in comes from under it, and their shadows have room.
  const clipLeft = Math.max(0, right - m.maxWidth - look.px(64));
  const clipTop = look.touch ? 0 : look.barHeight;
  const rise = (place: Place) => place.y - travel;
  const motion = tween(clock.current, easeOutQuint);
  const leaving = tween(leaveSeconds, easeOutQuint);

  const card = (notice: Notice, place: Place, gone: boolean) => {
    const hovered = hover?.card === notice.id;
    const open = place.deck === openDeck;
    const fresh = !arrived.current.has(notice.id);
    if (!gone) arrived.current.add(notice.id);
    const y = base - clipTop + (gone ? rise(place) : place.y);
    return (
      <NoticeCard
        key={notice.id}
        notice={notice}
        x={right - place.width - clipLeft}
        y={y}
        place={place}
        measures={m}
        sole={notices.length === 1}
        open={open}
        hovered={hovered && !gone}
        selected={selected === notice.id}
        hints={selected === notice.id}
        now={now}
        initial={fresh && !gone ? { opacity: 0, y: y - travel } : undefined}
        motion={gone ? leaving : motion}
        gone={gone}
        onMeasure={(box) => measured(notice.id, box)}
        onEnter={() => enter(notice)}
        onLeave={leave}
        onActivate={() => activate(notice)}
        onDismiss={() => dismiss(notice.id)}
        onAction={(key) => invoke(notice.id, key)}
      />
    );
  };

  for (const id of arrived.current) if (!notices.some((notice) => notice.id === id)) arrived.current.delete(id);
  const gone = [...departures.current.values()].filter((each) => !notices.some((notice) => notice.id === each.notice.id));
  return (
    <Screen>
      <Group x={clipLeft} y={clipTop} width={output.width - clipLeft} height={output.height - clipTop} clip>
        {/* Leaving cards under the rest, so the one taking a place covers it on the way up. */}
        {gone.map((each) => card(each.notice, each.place, true))}
        {[...notices].reverse().map((notice) => card(notice, layout.places.get(notice.id)!, false))}
        {layout.over > 0 && (
          <More count={layout.over} right={right - clipLeft} y={base - clipTop + layout.height + m.deckGap} motion={motion} />
        )}
      </Group>
      {!locked && (
        <>
          <Shortcut keys="Super+Comma" onPress={act} />
          <Shortcut keys="Super+Alt+Comma" onPress={() => newest() && dismiss(newest()!.id)} />
          {/* Shift makes the comma a "less" where Shift+Comma types "<", as on a US layout: both names are bound. */}
          <Shortcut keys="Super+Shift+Comma" onPress={dismissAll} />
          <Shortcut keys="Super+Shift+less" onPress={dismissAll} />
          <Shortcut keys="Super+Ctrl+Comma" onPress={() => (selected !== null ? stopKeyboard() : startKeyboard())} />
          <Shortcut keys="Super+Shift+Alt+Comma" onPress={replayHistory} />
          <Shortcut keys="Super+Shift+Alt+less" onPress={replayHistory} />
          <Shortcut
            keys="Super+Ctrl+Alt+Comma"
            onPress={() => {
              setQuiet(!quiet);
              flashMessage(quiet ? glyph.bell : glyph.bellOff, quiet ? "Notifications on" : "Notifications silenced");
            }}
          />
        </>
      )}
    </Screen>
  );
}

/** How many cards wait below for room, under the last that fits: a tag hung from the right edge. */
function More({ count, right, y, motion }: { count: number; right: number; y: number; motion: ReturnType<typeof tween> }) {
  const look = useLook();
  const label = `+${count} more`;
  const width = Math.ceil(label.length * look.type.small * 0.6) + 2 * look.space.lg;
  return (
    <Card
      variant="tooltip"
      x={right - width}
      y={y}
      width={width}
      height={look.px(22)}
      padding={0}
      alignItems="center"
      justifyContent="center"
      interactive={false}
      initial={{ opacity: 0 }}
      exit={{ opacity: 0 }}
      transition={{ default: motion, fill: look.motion.theme, border: look.motion.theme }}
    >
      <Text font={look.font} size={look.type.small} color={look.color.dim} maxLines={1}>
        {label}
      </Text>
    </Card>
  );
}

interface NoticeCardProps {
  notice: Notice;
  x: number;
  y: number;
  place: Place;
  measures: Measures;
  /** The only card on screen: its body opens under the pointer. */
  sole: boolean;
  /** Its deck is open. */
  open: boolean;
  hovered: boolean;
  /** The keyboard's card. */
  selected: boolean;
  /** Number its buttons, for the keyboard. */
  hints: boolean;
  now: number;
  initial?: { opacity: number; y: number };
  motion: ReturnType<typeof tween>;
  gone: boolean;
  onMeasure: (box: LayoutBox) => void;
  onEnter: () => void;
  onLeave: () => void;
  onActivate: () => void;
  onDismiss: () => void;
  onAction: (key: string) => void;
}

const leftButton = 272;

function NoticeCard(props: NoticeCardProps) {
  const { notice, x, y, place, measures: m, sole, open, hovered, selected, hints, now, initial, motion, gone } = props;
  const look = useLook();
  const { color } = look;
  const pressed = useRef<number | null>(null);
  const text = color.text;
  const dim = darker(text, 1.4);
  const urgent = notice.urgency === 2;
  const tint = urgent ? color.red : notice.urgency === 0 ? dim : color.accent;
  const body = notice.markup ?? notice.body;
  const hasBody = !!body;
  const actions = notice.actions ?? [];
  // A one-liner with nothing to press hugs its words; the rest keep the standard column.
  const hug = !hasBody && actions.length === 0 && notice.progress === undefined;
  // Behind the front of a shut deck a card is a shape: its words would read through the one in front.
  const content = open || place.front;
  const bodyOpen = open || (hovered && sole);
  const actionsShown = actions.length > 0 && (open ? hovered || selected : place.front);
  const age = ago(notice.at, now);
  const font = cardFont(look);

  // The mark: the sender's picture, its application's icon, a glyph, or the first letter of its name.
  const anonymous = !notice.app || notice.app === "notify-send";
  const glyphText = notice.glyph ?? (notice.icon ? glyph[notice.icon] : undefined);
  const compact = !notice.image && !notice.appIcon && !!glyphText && !hasBody;
  const lettered = !notice.image && !notice.appIcon && !glyphText && !anonymous;
  let mark: ReactNode = null;
  if (notice.image || notice.appIcon) {
    mark = (
      <Image
        src={(notice.image ?? notice.appIcon)!}
        width={m.slot}
        height={m.slot}
        fit={notice.image ? "cover" : "contain"}
        radius={notice.image ? look.radius : 0}
        flexShrink={0}
      />
    );
  } else if (glyphText) {
    const size = compact ? look.type.icon : look.type.displayLarge;
    mark = (
      <Box
        width={compact ? undefined : m.slot}
        height={compact ? undefined : m.slot}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
        onLayout={compact ? (box) => box.width !== natural.mark && setNatural((was) => ({ ...was, mark: box.width })) : undefined}
      >
        <Text font={notice.glyph ? `omarchy, ${look.font}` : look.font} size={size} color={text} maxLines={1} transition={{ color: look.motion.theme }}>
          {glyphText}
        </Text>
      </Box>
    );
  } else if (lettered) {
    mark = (
      <Box
        width={m.slot}
        height={m.slot}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
        radius={look.radius}
        fill={alpha(tint, 0.14)}
        transition={{ fill: look.motion.theme }}
      >
        <Text font={look.font} size={look.type.body} weight={600} color={dim} maxLines={1}>
          {notice.app!.slice(0, 1).toUpperCase()}
        </Text>
      </Box>
    );
  }

  // The age and the hover ✕ share one square and crossfade, so nothing in the headline moves.
  const stampWidth = Math.ceil(age.length * look.type.small * 0.6);
  const closeWidth = Math.ceil(m.closeSize * 0.6) + look.px(6);
  const slotWidth = Math.max(stampWidth, closeWidth);
  const fade = tween(fadeSeconds, "ease-in-out");
  // A one-liner is as wide as its words would be unwrapped, measured apart so the width never feeds back into them.
  const [natural, setNatural] = useState({ title: 0, mark: 0 });
  const markRoom = mark ? (compact ? natural.mark : m.slot) + (compact ? m.compactGap : m.gap) : 0;
  const hugged = 2 * (m.border + m.padX) + markRoom + Math.ceil(natural.title) + 1 + m.stampGap + slotWidth;
  const width = hug ? Math.min(m.maxWidth, Math.max(m.minWidth, hugged)) : m.width;

  const stop = (event: StagePointerEvent) => event.stopPropagation();
  return (
    <Card
      variant="popup"
      x={x}
      y={y}
      width={place.width}
      height={place.height}
      padding={0}
      opacity={place.hidden || gone ? 0 : place.opacity}
      transform={[scale(place.scale)]}
      originX={0.5}
      originY={0}
      clip
      interactive={!gone && !place.hidden}
      initial={initial}
      transition={{
        x: motion,
        y: motion,
        width: motion,
        height: motion,
        transform: motion,
        opacity: motion,
        fill: look.motion.theme,
        border: look.motion.theme,
      }}
      onPointerEnter={gone ? undefined : props.onEnter}
      onPointerLeave={gone ? undefined : props.onLeave}
      onPointerDown={(event) => {
        pressed.current = event.button ?? leftButton;
      }}
      onPointerUp={() => {
        // The release carries no button of its own: the press said which it was.
        const button = pressed.current;
        pressed.current = null;
        if (button === null) return;
        if (button === leftButton) props.onActivate();
        else props.onDismiss();
      }}
      cursor="pointer"
    >
      {/* The keyboard's card is tinted with the hover wash, buttons and all. */}
      <Rect
        position="absolute"
        x={0}
        y={0}
        width="100%"
        height="100%"
        fill={selected ? color.fillSelected : alpha(color.text, 0)}
        transition={{ fill: look.motion.quick }}
        interactive={false}
      />
      {hug && (
        <Text
          position="absolute"
          x={0}
          y={0}
          font={font}
          size={m.titleSize}
          weight="bold"
          maxLines={1}
          opacity={0}
          interactive={false}
          onLayout={(box) => box.width !== natural.title && setNatural((was) => ({ ...was, title: box.width }))}
        >
          {notice.title}
        </Text>
      )}
      <Box
        position="absolute"
        x={0}
        y={0}
        width={width}
        flexDirection="column"
        onLayout={props.onMeasure}
        opacity={content ? 1 : 0}
        transition={{ opacity: tween(content ? fadeSeconds : fadeSeconds / 2, [0.33, 1, 0.68, 1]) }}
      >
        <Box
          flexDirection="row"
          alignItems="flex-start"
          gap={compact ? m.compactGap : m.gap}
          paddingX={m.border + m.padX}
          paddingTop={m.border + (hasBody ? m.padYBody : m.padY)}
          paddingBottom={(actionsShown ? 0 : m.border) + (hasBody ? m.padYBody : m.padY)}
        >
          {mark}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} gap={m.lineGap} minHeight={mark && !compact ? m.slot : undefined} justifyContent="center">
            <Box flexDirection="row" alignItems="center" gap={m.stampGap}>
              <Text
                font={font}
                size={m.titleSize}
                weight="bold"
                color={text}
                maxLines={bodyOpen ? 8 : 3}
                flexShrink={1}
                flexGrow={1}
                transition={{ color: look.motion.theme }}
              >
                {notice.title}
              </Text>
              <Box width={slotWidth} height={look.px(16)} flexShrink={0} alignItems="flex-end" justifyContent="center">
                {age && (
                  <Text
                    position="absolute"
                    x={slotWidth - stampWidth}
                    font={look.font}
                    size={look.type.small}
                    color={dim}
                    maxLines={1}
                    opacity={hovered ? 0 : 1}
                    transition={{ opacity: fade, color: look.motion.theme }}
                    interactive={false}
                  >
                    {age}
                  </Text>
                )}
                <Close hovered={hovered} size={m.closeSize} width={closeWidth} dim={dim} fade={fade} onPress={props.onDismiss} stop={stop} />
              </Box>
            </Box>
            {hasBody && (
              <Text
                font={font}
                size={m.titleSize}
                color={darker(text, 1.15)}
                markup={notice.markup !== undefined}
                maxLines={bodyOpen ? 8 : 2}
                transition={{ color: look.motion.theme }}
              >
                {body}
              </Text>
            )}
            {notice.progress !== undefined && <Progress value={notice.progress} />}
          </Box>
        </Box>
        {actionsShown && (
          <Actions actions={actions} measures={m} dim={dim} hints={hints} onAction={props.onAction} stop={stop} />
        )}
      </Box>
    </Card>
  );
}

/** The ✕ that dismisses a card, there while the pointer is over it. */
function Close(props: { hovered: boolean; size: number; width: number; dim: string; fade: ReturnType<typeof tween>; onPress: () => void; stop: (event: StagePointerEvent) => void }) {
  const look = useLook();
  const [hot, setHot] = useState(false);
  const down = useRef(false);
  return (
    <Box
      position="absolute"
      x={0}
      y={0}
      width="100%"
      height="100%"
      alignItems="flex-end"
      justifyContent="center"
      opacity={props.hovered ? 1 : 0}
      interactive={props.hovered}
      transition={{ opacity: props.fade }}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
      onPointerDown={(event) => {
        props.stop(event);
        down.current = (event.button ?? leftButton) === leftButton;
      }}
      onPointerUp={(event) => {
        props.stop(event);
        if (down.current) props.onPress();
        down.current = false;
      }}
    >
      <Text
        font={look.font}
        size={props.size}
        color={hot ? look.color.text : props.dim}
        maxLines={1}
        transition={{ color: look.motion.quick }}
        interactive={false}
      >
        ✕
      </Text>
    </Box>
  );
}

/** The sender's "value" hint as a bar, its fill gliding to each new value. */
function Progress({ value }: { value: number }) {
  const look = useLook();
  const [width, setWidth] = useState(0);
  const height = look.px(4);
  return (
    <Box height={height} marginTop={look.space.sm} onLayout={(box) => setWidth(box.width)}>
      <Rect position="absolute" x={0} y={0} width="100%" height={height} radius={height / 2} fill={alpha(look.color.text, 0.18)} />
      <Rect
        position="absolute"
        x={0}
        y={0}
        width={Math.round((width * value) / 100)}
        height={height}
        radius={height / 2}
        fill={look.color.accent}
        transition={{ width: tween(0.14, [0.33, 1, 0.68, 1]), fill: look.motion.theme }}
      />
    </Box>
  );
}

/**
 * The buttons, as a bar along the card's bottom edge (Toast.qml, DeedButton.qml):
 * a hairline above, equal segments split by hairlines, three to a line, a
 * short last line stretched across.
 */
function Actions(props: {
  actions: readonly { key: string; label: string }[];
  measures: Measures;
  dim: string;
  hints: boolean;
  onAction: (key: string) => void;
  stop: (event: StagePointerEvent) => void;
}) {
  const { actions, measures: m, dim } = props;
  const look = useLook();
  const rule = alpha(dim, 0.35);
  const lines: { key: string; label: string; index: number }[][] = [];
  actions.forEach((action, index) => {
    if (index % 3 === 0) lines.push([]);
    lines.at(-1)!.push({ ...action, index });
  });
  return (
    <Box flexDirection="column" marginX={m.border} marginBottom={m.border}>
      {lines.map((line, at) => (
        <Box key={at} flexDirection="column">
          <Rect height={1} fill={rule} transition={{ fill: look.motion.theme }} />
          <Box flexDirection="row" height={m.segment}>
            {line.map((action, slot) => (
              <Segment key={action.key} label={action.label} hint={props.hints && action.index < 9 ? String(action.index + 1) : ""} rule={slot > 0 ? rule : null} onPress={() => props.onAction(action.key)} stop={props.stop} />
            ))}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function Segment(props: { label: string; hint: string; rule: string | null; onPress: () => void; stop: (event: StagePointerEvent) => void }) {
  const look = useLook();
  const { color } = look;
  const [hot, setHot] = useState(false);
  const down = useRef(false);
  return (
    <Box
      flexGrow={1}
      flexBasis={0}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      gap={look.space.md}
      paddingX={look.space.sm}
      fill={hot ? color.fillHover : alpha(color.text, 0)}
      transition={{ fill: tween(0.12, "linear") }}
      cursor="pointer"
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
      onPointerDown={(event) => {
        props.stop(event);
        down.current = (event.button ?? leftButton) === leftButton;
      }}
      onPointerUp={(event) => {
        props.stop(event);
        if (down.current) props.onPress();
        down.current = false;
      }}
    >
      {props.rule && <Rect position="absolute" x={0} y={0} width={1} height="100%" fill={props.rule} interactive={false} />}
      {props.hint && (
        <Text font={look.font} size={look.type.body} weight="bold" color={color.accent} maxLines={1}>
          {props.hint}
        </Text>
      )}
      <Text font={look.font} size={look.type.body} color={hot ? color.text : darker(color.text, 1.15)} maxLines={1} flexShrink={1} transition={{ color: look.motion.quick }}>
        {props.label}
      </Text>
    </Box>
  );
}
