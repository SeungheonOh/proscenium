/**
 * Notifications, as Omarchy's shell draws them (plugins/notifications): cards
 * hung from the screen's top right at the edge margin every card keeps (under
 * the bar, from the screen's side), the newest on top, grouped into a deck per
 * application. A collapsed deck shows its newest card with two more peeking
 * 10 px under it; the pointer opens the deck it is over, and holds every card's
 * time while it is there. A card drops in from 24 px above (notifyIn) and rises
 * a little as it fades away (notifyOut), however it goes: a click, its ✕, its
 * time, or all of them at once, top first; the cards around it glide on the
 * same clock. An update to a card (a sender's replaces_id, a progress bar)
 * changes it where it is.
 *
 * The stack keeps clear of what it would cover: below a bar panel that is open
 * over it, and away while the control centre is, whose history lists the cards
 * (they slide out toward the edge as it comes in, and what arrives meanwhile
 * goes straight to that list; a critical card waits and comes back). It never
 * takes more than 45% of the screen's height: what does not fit is counted on a
 * "+N more" tag under it, and comes up as the cards above it go.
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
  scale,
  translate,
  useKeyboardGrab,
  useRemote,
  type LayoutBox,
  type Motion,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { useWorkspaces } from "./Desk.js";
import { useLocked } from "./Lock.js";
import { flashMessage } from "./Osd.js";
import { useSession, useSurfaceIs, type Notice } from "./session.js";
import { alpha, faint, useLook, type Look } from "./style.js";
import {
  absorb,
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
import { usePanelBoxes } from "./system/panel.js";
import { Card, glyph, Icon, innerRadius } from "./ui.js";

/** How long MOTION takes from start to rest, in seconds: none for what is instant or springs. */
function secondsOf(motion: Motion): number {
  return motion.type === "tween" || motion.type === "curve" ? motion.duration + (motion.delay ?? 0) : 0;
}

/** MOTION, starting DELAY seconds later. */
function later(motion: Motion, delay: number): Motion {
  return delay <= 0 || motion.type === "instant" ? motion : { ...motion, delay: (motion.delay ?? 0) + delay };
}

/** How far a card drops in from; and how far it rises, or slides toward the edge, on its way out. */
const travel = 24;
const lift = 10;
/** Cards going together go top first, each this much after the one above, and the last no later than `staggerMost`. */
const stagger = 0.025;
const staggerMost = 0.12;
/** Of the work area's height, the most the stack takes before the rest wait under a "+N more". */
const stackShare = 0.45;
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

/** The card's measures, Omarchy's (Toast.qml), at the look's scale. */
function useMeasures() {
  const look = useLook();
  const { px } = look;
  return {
    edge: look.size.edgeMargin,
    border: 2,
    width: px(380),
    minWidth: px(160),
    maxWidth: px(560),
    // The card grid's inset, the border's two pixels included: words keep a panel's 14 from the card's edge.
    padX: look.size.popupPad - 2,
    padY: look.size.popupPad - 2,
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
type Measures = ReturnType<typeof useMeasures>;

/** Who a card is from, for its deck: an application's cards stack; the shell's own and notify-send's stand alone. */
function deckOf(notice: Notice): string {
  return notice.app && notice.app !== "notify-send" ? `app:${notice.app}` : `card:${notice.id}`;
}

// Made once: a formatter costs milliseconds to make, which toLocaleDateString pays on every call.
const weekdayFormat = new Intl.DateTimeFormat("en", { weekday: "short" });

/** "", then minutes, then the time, then "yesterday", then the day (Toast.qml ago()). */
function ago(at: number, now: number): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 300) return "";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  const then = new Date(at);
  if (new Date(now).toDateString() === then.toDateString())
    return `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  if (new Date(now - 86400000).toDateString() === then.toDateString()) return "yesterday";
  return weekdayFormat.format(then);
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

/** How wide the stack's widest card is, as measured, before it is laid out. */
function widest(notices: readonly Notice[], sizes: ReadonlyMap<number, Size>, m: Measures): number {
  return Math.max(0, ...notices.map((notice) => sizes.get(notice.id)?.width ?? m.width));
}

/** A card leaving: where it was, which way it goes, and when it starts and is gone. */
interface Departure {
  notice: Notice;
  place: Place;
  /** Up as it is dismissed or runs out; toward the edge as the control centre takes it. */
  toEdge: boolean;
  delay: number;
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
  const panels = usePanelBoxes();
  // The control centre lists the cards: the stack makes way for it, and what comes meanwhile goes to its list.
  const centre = useSurfaceIs((surface) => surface?.kind === "center");

  useEffect(() => attachServer(), []);
  useLayoutEffect(() => setLinkColor(look.color.accent), [look.color.accent]);
  useLayoutEffect(() => setFullscreen(fullscreen), [fullscreen]);
  // A critical card waits for the centre to go; the rest are in its list now.
  useEffect(() => {
    if (!centre) return;
    const taken = notices.filter((notice) => notice.urgency !== 2).map((notice) => notice.id);
    if (taken.length) absorb(taken);
  }, [centre, notices]);

  // What each card measured itself at, and which deck the pointer or the keyboard has open.
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(new Map());
  const [hover, setHover] = useState<{ card: number; deck: string } | null>(null);
  const [keyboard, setKeyboard] = useState<number | null>(null);
  // The keyboard's button on its card, by index; null for the card itself.
  const [button, setButton] = useState<number | null>(null);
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
    // Kept on whole pixels: a card's height reaches the compositor as it is measured.
    const size = { width: Math.round(box.width), height: Math.round(box.height) };
    setSizes((all) => {
      const was = all.get(id);
      if (was && was.width === size.width && was.height === size.height) return all;
      const next = new Map(all);
      next.set(id, size);
      return next;
    });
  };
  // Sizes of cards gone are let go.
  useEffect(() => {
    if ([...sizes.keys()].some((id) => !notices.some((notice) => notice.id === id) && !departures.current.has(id)))
      setSizes((all) => new Map([...all].filter(([id]) => notices.some((notice) => notice.id === id) || departures.current.has(id))));
  }, [notices]);

  const selected = !centre && keyboard !== null && notices.some((notice) => notice.id === keyboard) ? keyboard : null;
  const openDeck = selected !== null ? deckOf(notices.find((notice) => notice.id === selected)!) : (hover?.deck ?? null);
  // Nothing goes while the cards are read.
  const reading = hover !== null || selected !== null;
  useEffect(() => hold(reading), [reading]);
  useEffect(() => () => hold(false), []);

  const sizeOf = (notice: Notice): Size => {
    const size = sizes.get(notice.id);
    return size ?? { width: m.width, height: look.px(68) };
  };
  const right = output.width - m.edge;
  const barTop = look.barHeight + m.edge;
  // The stack's top: under the bar, or under a bar panel open over its column.
  const over = look.touch ? [] : panels.filter((panel) => panel.x < right && panel.x + panel.width > right - Math.max(widest(notices, sizes, m), m.width));
  const top = over.length ? Math.max(...over.map((panel) => Math.round(panel.y + panel.height))) + m.edge : barTop;
  const chip = look.px(22) + m.deckGap;
  const room = Math.max(0, Math.min(Math.round(stackShare * (output.height - look.barHeight)), output.height - top - m.edge - chip));
  const capped = layOut(notices, sizeOf, openDeck, m, room);
  // "+1 more" says less than the card it stands for, in nearly its room: one card waiting is shown instead, past the
  // stack's share where it must, wherever it fits on the screen.
  const whole = capped.over === 1 ? layOut(notices, sizeOf, openDeck, m, Math.max(0, output.height - top - m.edge)) : null;
  const layout = whole && whole.over === 0 ? whole : capped;

  // A card that went keeps its last place to leave from, under the ones closing in over it.
  const departures = useRef(new Map<number, Departure>());
  const last = useRef<{ notices: readonly Notice[]; places: Map<number, Place>; top: number }>({ notices: [], places: new Map(), top });
  const [, settle] = useState(0);
  const arrived = useRef(new Set<number>());
  const clock = useRef<Motion>(look.motion.notifyIn);
  if (last.current.notices !== notices) {
    const ids = new Set(notices.map((notice) => notice.id));
    const leaving: Notice[] = [];
    for (const notice of last.current.notices) {
      const place = last.current.places.get(notice.id);
      if (ids.has(notice.id) || !place || place.hidden || departures.current.has(notice.id)) continue;
      leaving.push(notice);
    }
    // Several going at once go top first, close behind each other, and all within a moment.
    leaving.sort((a, b) => last.current.places.get(a.id)!.y - last.current.places.get(b.id)!.y);
    const step = leaving.length > 1 ? Math.min(stagger, staggerMost / (leaving.length - 1)) : 0;
    const out = secondsOf(centre ? look.motion.contentOut : look.motion.notifyOut);
    leaving.forEach((notice, index) => {
      const delay = index * step;
      departures.current.set(notice.id, { notice, place: last.current.places.get(notice.id)!, toEdge: centre, delay, until: Date.now() + (delay + out) * 1000 });
    });
    const fresh = notices.some((notice) => !last.current.notices.some((each) => each.id === notice.id));
    // Whatever moves takes the clock of what made it move: an arrival's, or a departure's.
    clock.current = fresh ? look.motion.notifyIn : leaving.length ? look.motion.notifyOut : clock.current;
    last.current = { notices, places: layout.places, top };
  } else {
    // A panel opening over the stack, or going: the cards glide below it, and back. They come down on the panel's own
    // entrance, follow its height as it grows or shrinks on the one it glides on, and wait out its exit before they rise,
    // so they are never under what is still showing of it.
    if (last.current.top !== top) {
      const was = last.current.top > barTop;
      clock.current = !over.length ? later(look.motion.notifyIn, secondsOf(look.motion.popupOut)) : was ? look.motion.resize : look.motion.popupIn;
    }
    last.current.places = layout.places;
    last.current.top = top;
  }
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
    clock.current = look.motion.notifyIn;
    setHover({ card: notice.id, deck: deckOf(notice) });
  };
  const leave = () => {
    if (grace.current) clearTimeout(grace.current);
    grace.current = setTimeout(() => {
      grace.current = null;
      clock.current = look.motion.notifyOut;
      setHover(null);
    }, collapseGrace);
  };
  useEffect(() => {
    if (hover && !notices.some((notice) => notice.id === hover.card) && !grace.current) leave();
  }, [notices, hover]);
  // The centre coming in takes the pointer's place over the cards.
  useEffect(() => {
    if (centre) setHover(null);
  }, [centre]);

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

  // The keyboard: up and down move between cards, left and right between a card's buttons, a number presses one,
  // Return presses the one it is on or clicks the card, Delete dismisses.
  const order = layout.decks.flatMap((deck) => deck.cards.map((card) => card.id));
  const restartIdle = () => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setKeyboard(null), keyboardIdle);
  };
  const choose = (id: number | null) => {
    setKeyboard(id);
    setButton(null);
  };
  const startKeyboard = (id?: number) => {
    const first = id ?? order[0];
    if (first === undefined) return;
    choose(first);
    restartIdle();
  };
  const stopKeyboard = () => {
    if (idle.current) clearTimeout(idle.current);
    choose(null);
  };
  useEffect(() => {
    if (keyboard !== null && selected === null) {
      // The card it had went: the one in its place, or none.
      if (order.length && !centre) choose(order[0]!);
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
          const deeds = card.actions ?? [];
          const at = order.indexOf(selected);
          const move = (step: number) => {
            const next = order[at + step];
            if (next !== undefined) choose(next);
          };
          const across = (step: number) => {
            if (!deeds.length) return;
            const from = button ?? (step > 0 ? -1 : deeds.length);
            setButton(Math.max(0, Math.min(deeds.length - 1, from + step)));
          };
          if (event.key === "Escape") stopKeyboard();
          else if (["Down", "j", "Tab"].includes(event.key)) move(1);
          else if (["Up", "k", "ISO_Left_Tab"].includes(event.key)) move(-1);
          else if (["Right", "l"].includes(event.key)) across(1);
          else if (["Left", "h"].includes(event.key)) across(-1);
          else if (event.key === "Return" || event.key === "KP_Enter" || event.key === "space") {
            stopKeyboard();
            if (button !== null && deeds[button]) invoke(card.id, deeds[button]!.key);
            else activate(card);
          } else if (event.key === "Delete" || event.key === "BackSpace") {
            choose(order[at + 1] ?? order[at - 1] ?? null);
            dismiss(card.id);
          } else if (/^[1-9]$/.test(event.text) && Number(event.text) <= deeds.length) {
            stopKeyboard();
            invoke(card.id, deeds[Number(event.text) - 1]!.key);
          }
        },
  );

  // On a phone, the newest lowest, over the dock and the keyboard.
  const base = look.touch ? output.height - remote.keyboardHeight - look.px(34) - m.edge - layout.height : top;
  // The cards are clipped at the bar, so one dropping in comes from under it, and their shadows have room.
  const clipLeft = Math.max(0, right - m.maxWidth - look.px(64));
  const clipTop = look.touch ? 0 : look.barHeight;
  const motion = clock.current;
  // Going as the control centre comes in over them, the cards are gone before it has landed; otherwise on notifyOut.
  const handOff = (toEdge: boolean) => (toEdge ? look.motion.contentOut : look.motion.notifyOut);

  const card = (notice: Notice, place: Place, departure: Departure | null) => {
    const gone = departure !== null;
    const hovered = hover?.card === notice.id;
    const open = place.deck === openDeck;
    const fresh = !arrived.current.has(notice.id);
    if (!gone) arrived.current.add(notice.id);
    // Out of the way: a card leaving, or waiting while the centre is up, rises or slides toward the edge.
    const aside = gone ? departure.toEdge : centre;
    const away = gone || centre;
    const y = base - clipTop + place.y - (gone && !departure.toEdge ? lift : 0);
    const x = right - place.width - clipLeft + (aside ? travel : 0);
    return (
      <NoticeCard
        key={notice.id}
        notice={notice}
        x={x}
        y={y}
        place={place}
        measures={m}
        open={open}
        hovered={hovered && !away}
        selected={selected === notice.id}
        button={selected === notice.id ? button : null}
        now={now}
        initial={fresh && !away ? { opacity: 0, y: y - travel } : undefined}
        motion={gone ? later(handOff(departure.toEdge), departure.delay) : centre ? handOff(true) : motion}
        away={away}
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
  // One list, so a card that goes stays the node it was and plays its going. Leaving cards under the rest, so the one
  // taking a place covers it on the way up; then the decks from the top down, so a card's shadow falls on the gap
  // under it and is covered by the card below rather than darkening that card's edge; in a deck, its front card last.
  const drawn = [
    ...gone.map((each) => card(each.notice, each.place, each)),
    ...layout.decks.flatMap((deck) => [...deck.cards].reverse().map((notice) => card(notice, layout.places.get(notice.id)!, null))),
  ];
  return (
    <Screen>
      <Group x={clipLeft} y={clipTop} width={output.width - clipLeft} height={output.height - clipTop} clip>
        {drawn}
        {layout.over > 0 && !centre && (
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

/**
 * How many cards wait below for room, under the last that fits: a tag hung from the right edge. A card of the stack's
 * family: the 2-pixel edge of every card, its words in the cards' own face.
 */
function More({ count, right, y, motion }: { count: number; right: number; y: number; motion: Motion }) {
  const look = useLook();
  // The cards' face is not monospaced: the card takes its words' width, hung from the right edge of a room wide enough.
  const room = look.px(160);
  return (
    <Box
      position="absolute"
      x={right - room}
      y={y}
      width={room}
      flexDirection="row"
      justifyContent="flex-end"
      interactive={false}
      // It comes down under the last card as the cards above it do, and goes up into it.
      initial={{ opacity: 0, transform: translate(0, -look.px(6)) }}
      exit={{ opacity: 0, transform: translate(0, -look.px(6)), transition: look.motion.notifyOut }}
      transform={translate(0, 0)}
      transition={{ default: motion, opacity: look.motion.notifyIn, transform: look.motion.notifyIn }}
    >
      <Card
        variant="popup"
        height={look.px(22)}
        paddingX={look.size.tooltipPadX}
        paddingY={0}
        alignItems="center"
        justifyContent="center"
        interactive={false}
      >
        <Text font={cardFont(look)} size={look.type.small} color={look.color.dim} maxLines={1}>
          {`+${count} more`}
        </Text>
      </Card>
    </Box>
  );
}

interface NoticeCardProps {
  notice: Notice;
  x: number;
  y: number;
  place: Place;
  measures: Measures;
  /** Its deck is open. */
  open: boolean;
  hovered: boolean;
  /** The keyboard's card. */
  selected: boolean;
  /** The keyboard's button on it, by index. */
  button: number | null;
  now: number;
  initial?: { opacity: number; y: number };
  motion: Motion;
  /** Leaving, or out of the way of the control centre: unseen and untouchable. */
  away: boolean;
  onMeasure: (box: LayoutBox) => void;
  onEnter: () => void;
  onLeave: () => void;
  onActivate: () => void;
  onDismiss: () => void;
  onAction: (key: string) => void;
}

const leftButton = 272;
/** The longest a card waits for its picture before it comes in without it. */
const pictureWait = 200;

function NoticeCard(props: NoticeCardProps) {
  const { notice, x, y, place, measures: m, open, hovered, selected, now, initial, motion, away } = props;
  const look = useLook();
  const { color } = look;
  const pressed = useRef<number | null>(null);
  const dim = faint(look, 1.4);
  // Critical reads so at a glance: its edge in the urgent color and a mark before its title. Low says less.
  const urgent = notice.urgency === 2;
  const low = notice.urgency === 0;
  const text = low ? faint(look, 1.15) : color.text;
  const tint = urgent ? color.urgent : low ? dim : color.accent;
  const body = notice.markup ?? notice.body;
  const hasBody = !!body;
  const actions = notice.actions ?? [];
  // A one-liner with nothing to press hugs its words; the rest keep the standard column.
  const hug = !hasBody && actions.length === 0 && notice.progress === undefined;
  // Behind the front of a shut deck a card is a shape: its words would read through the one in front.
  const content = open || place.front;
  const actionsShown = actions.length > 0 && (open ? hovered || selected : place.front);
  const age = ago(notice.at, now);
  const font = cardFont(look);
  // A card with a picture comes in once the picture is ready, so its first frame is its first, picture and all,
  // rather than one already most of the way in; never later than `pictureWait`.
  const pictured = !!(notice.image || notice.appIcon);
  const [ready, setReady] = useState(!pictured || !initial);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), pictureWait);
    return () => clearTimeout(timer);
  }, [ready]);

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
        preload
        onLoad={() => setReady(true)}
        onError={() => setReady(true)}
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
  const fade = look.motion.dim;
  // The critical mark before the title, and the room it takes.
  const alertSize = 12;
  const alertRoom = urgent ? Math.round(look.px(alertSize) * 1.25) + look.space.sm : 0;
  // A one-liner is as wide as its words would be unwrapped, measured apart so the width never feeds back into them.
  const [natural, setNatural] = useState({ title: 0, mark: 0 });
  const markRoom = mark ? (compact ? natural.mark : m.slot) + (compact ? m.compactGap : m.gap) : 0;
  const hugged = 2 * (m.border + m.padX) + markRoom + alertRoom + Math.ceil(natural.title) + 1 + m.stampGap + slotWidth;
  const width = hug ? Math.min(m.maxWidth, Math.max(m.minWidth, hugged)) : m.width;
  const inset = m.border + m.padY;

  const stop = (event: StagePointerEvent) => event.stopPropagation();
  return (
    <Card
      variant="popup"
      x={x}
      y={ready ? y : y - travel}
      width={place.width}
      height={place.height}
      padding={0}
      opacity={place.hidden || away || !ready ? 0 : place.opacity}
      transform={[scale(place.scale)]}
      originX={0.5}
      originY={0}
      clip
      interactive={!away && !place.hidden}
      initial={initial}
      {...(urgent ? { border: { width: m.border, color: color.urgent } } : null)}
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
      onPointerEnter={away ? undefined : props.onEnter}
      onPointerLeave={away ? undefined : props.onLeave}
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
      {/* The keyboard's card wears the hover wash every selected row of the shell wears. */}
      <Rect
        position="absolute"
        x={0}
        y={0}
        width="100%"
        height="100%"
        fill={selected ? color.fillHover : alpha(color.text, 0)}
        transition={{ fill: look.motion.control }}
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
        transition={{ opacity: content ? look.motion.dim : look.motion.notifyOut }}
      >
        <Box
          flexDirection="row"
          alignItems="flex-start"
          gap={compact ? m.compactGap : m.gap}
          paddingX={m.border + m.padX}
          paddingTop={inset}
          paddingBottom={actionsShown ? look.space.xl : inset}
        >
          {mark}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} gap={m.lineGap} minHeight={mark && !compact ? m.slot : undefined} justifyContent="center">
            <Box flexDirection="row" alignItems="center" gap={m.stampGap}>
              {urgent && <Icon icon="alert" size={alertSize} color={color.urgent} flexShrink={0} marginRight={look.space.sm - m.stampGap} />}
              {/* Two lines of title and three of body, always: nothing in a card moves under the pointer on its way to a click,
                  and what is longer is whole in the control centre. */}
              <Text
                font={font}
                size={m.titleSize}
                weight="bold"
                color={text}
                maxLines={2}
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
                color={low ? dim : faint(look, 1.15)}
                markup={notice.markup !== undefined}
                maxLines={3}
                transition={{ color: look.motion.theme }}
              >
                {body}
              </Text>
            )}
            {notice.progress !== undefined && <Progress value={notice.progress} />}
          </Box>
        </Box>
        {actionsShown && (
          <Actions actions={actions} measures={m} hints={selected} focused={props.button} onAction={props.onAction} stop={stop} />
        )}
      </Box>
    </Card>
  );
}

/** The ✕ that dismisses a card, there while the pointer is over it. */
function Close(props: { hovered: boolean; size: number; width: number; dim: string; fade: Motion; onPress: () => void; stop: (event: StagePointerEvent) => void }) {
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
        transition={{ color: look.motion.control }}
        interactive={false}
      >
        ✕
      </Text>
    </Box>
  );
}

/** The sender's "value" hint as a bar in the text's ink, its fill gliding to each new value. */
function Progress({ value }: { value: number }) {
  const look = useLook();
  const [width, setWidth] = useState(0);
  const height = look.px(4);
  return (
    <Box height={height} marginTop={look.space.sm} onLayout={(box) => setWidth(Math.round(box.width))}>
      <Rect position="absolute" x={0} y={0} width="100%" height={height} radius={height / 2} fill={look.color.fillSelected} transition={{ fill: look.motion.theme }} />
      <Rect
        position="absolute"
        x={0}
        y={0}
        width={Math.round((width * value) / 100)}
        height={height}
        radius={height / 2}
        fill={look.color.value}
        transition={{ width: look.motion.slider, fill: look.motion.theme }}
      />
    </Box>
  );
}

/**
 * The buttons, in a row under the words, three to a line and sharing it
 * evenly: the shell's buttons (a wash, a hairline, a lighter one and more wash
 * under the pointer, a give when held), in the card's own type.
 */
function Actions(props: {
  actions: readonly { key: string; label: string }[];
  measures: Measures;
  hints: boolean;
  focused: number | null;
  onAction: (key: string) => void;
  stop: (event: StagePointerEvent) => void;
}) {
  const { actions, measures: m } = props;
  const lines: { key: string; label: string; index: number }[][] = [];
  actions.forEach((action, index) => {
    if (index % 3 === 0) lines.push([]);
    lines.at(-1)!.push({ ...action, index });
  });
  return (
    <Box flexDirection="column" gap={m.buttonGap} paddingX={m.border + m.padX} paddingBottom={m.border + m.padY}>
      {lines.map((line, at) => (
        <Box key={at} flexDirection="row" gap={m.buttonGap} height={m.button}>
          {line.map((action) => (
            <Deed
              key={action.key}
              label={action.label}
              hint={props.hints && action.index < 9 ? String(action.index + 1) : ""}
              focused={props.focused === action.index}
              onPress={() => props.onAction(action.key)}
              stop={props.stop}
            />
          ))}
        </Box>
      ))}
    </Box>
  );
}

function Deed(props: { label: string; hint: string; focused: boolean; onPress: () => void; stop: (event: StagePointerEvent) => void }) {
  const look = useLook();
  const { color } = look;
  const [hot, setHot] = useState(false);
  const [held, setHeld] = useState(false);
  const lit = hot || props.focused;
  return (
    <Box
      flexGrow={1}
      flexBasis={0}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      gap={look.space.md}
      paddingX={look.size.controlPadX}
      radius={innerRadius(look)}
      fill={held ? color.fillPressed : lit ? color.fillHover : color.fill}
      // The keyboard's button is ringed in the accent, as focus is everywhere.
      border={{ width: 1, color: props.focused ? color.accent : hot ? color.lineHover : color.line }}
      transform={scale(held ? 0.97 : 1)}
      transition={{ default: look.motion.control, transform: look.motion.press }}
      cursor="pointer"
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => {
        setHot(false);
        setHeld(false);
      }}
      onPointerDown={(event) => {
        props.stop(event);
        setHeld((event.button ?? leftButton) === leftButton);
      }}
      onPointerUp={(event) => {
        props.stop(event);
        if (held) props.onPress();
        setHeld(false);
      }}
    >
      {props.hint && (
        <Text font={look.font} size={look.type.body} weight="bold" color={color.accent} maxLines={1} interactive={false}>
          {props.hint}
        </Text>
      )}
      <Text font={cardFont(look)} size={look.type.body} color={color.text} maxLines={1} flexShrink={1} interactive={false} transition={{ color: look.motion.theme }}>
        {props.label}
      </Text>
    </Box>
  );
}
