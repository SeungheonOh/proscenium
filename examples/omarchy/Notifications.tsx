/**
 * Notifications, as Omarchy's shell draws them (plugins/notifications): cards
 * hung from the screen's top right at the edge margin every card keeps (under
 * the bar, from the screen's side), the newest on top, grouped into a deck per
 * application.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, Group, Screen, Shortcut, Text, translate, useKeyboardGrab, useRemote, type LayoutBox, type Motion, type StageKeyEvent } from "proscenium";
import { useMeta } from "../meta/MetaProvider.js";
import { useWorkspaces } from "./Desk.js";
import { useLocked } from "./Lock.js";
import { NoticeCard, notifyTravel } from "./notifications/Card.js";
import { cardFont, deckOf, layOut, useMeasures, widest, type Place, type Size } from "./notifications/layout.js";
import { flashMessage } from "./Osd.js";
import { useNotices, useSession, useSurfaceIs, type Notice } from "./session.js";
import { after, motionSeconds, useLook } from "./style.js";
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
import { Card, glyph } from "./ui.js";

const lift = 10;
const stagger = 0.025;
const staggerMost = 0.12;
const stackShare = 0.45;
const collapseGrace = 120;
const keyboardIdle = 10000;

interface Departure {
  notice: Notice;
  place: Place;
  toEdge: boolean;
  delay: number;
  until: number;
}

export function Notifications() {
  const session = useSession();
  const notices = useNotices();
  const { output, quiet, setQuiet } = session;
  const look = useLook();
  const m = useMeasures(output.width);
  const remote = useRemote();
  const meta = useMeta();
  const { fullscreen } = useWorkspaces();
  const locked = useLocked();
  const panels = usePanelBoxes();
  const centre = useSurfaceIs((surface) => surface?.kind === "center");

  useEffect(() => attachServer(), []);
  useLayoutEffect(() => setLinkColor(look.color.accent), [look.color.accent]);
  useLayoutEffect(() => setFullscreen(fullscreen), [fullscreen]);
  useEffect(() => {
    if (!centre) return;
    const taken = notices.filter((notice) => notice.urgency !== 2).map((notice) => notice.id);
    if (taken.length) absorb(taken);
  }, [centre, notices]);

  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(new Map());
  const [hover, setHover] = useState<{ card: number; deck: string } | null>(null);
  const [keyboard, setKeyboard] = useState<number | null>(null);
  const [button, setButton] = useState<number | null>(null);
  const grace = useRef<NodeJS.Timeout | null>(null);
  const idle = useRef<NodeJS.Timeout | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    return () => {
      if (grace.current) clearTimeout(grace.current);
      if (idle.current) clearTimeout(idle.current);
    };
  }, []);

  useEffect(() => {
    if (notices.length === 0) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(timer);
  }, [notices.length > 0]);

  const measured = (id: number, box: LayoutBox) => {
    const size = { width: Math.round(box.width), height: Math.round(box.height) };
    setSizes((all) => {
      const was = all.get(id);
      if (was && was.width === size.width && was.height === size.height) return all;
      const next = new Map(all);
      next.set(id, size);
      return next;
    });
  };
  useEffect(() => {
    if ([...sizes.keys()].some((id) => !notices.some((notice) => notice.id === id) && !departures.current.has(id)))
      setSizes((all) => new Map([...all].filter(([id]) => notices.some((notice) => notice.id === id) || departures.current.has(id))));
  }, [notices]);

  const selected = !centre && keyboard !== null && notices.some((notice) => notice.id === keyboard) ? keyboard : null;
  const openDeck = selected !== null ? deckOf(notices.find((notice) => notice.id === selected)!) : (hover?.deck ?? null);
  const reading = hover !== null || selected !== null;
  useEffect(() => hold(reading), [reading]);
  useEffect(() => () => hold(false), []);

  const sizeOf = (notice: Notice): Size => sizes.get(notice.id) ?? { width: m.width, height: look.px(68) };
  const right = output.width - m.edge;
  const barTop = look.barHeight + m.edge;
  const over = look.touch ? [] : panels.filter((panel) => panel.x < right && panel.x + panel.width > right - Math.max(widest(notices, sizes, m), m.width));
  const top = over.length ? Math.max(...over.map((panel) => Math.round(panel.y + panel.height))) + m.edge : barTop;
  const chip = look.px(22) + m.deckGap;
  const room = Math.max(0, Math.min(Math.round(stackShare * (output.height - look.barHeight)), output.height - top - m.edge - chip));
  const capped = layOut(notices, sizeOf, openDeck, m, room);
  const whole = capped.over === 1 ? layOut(notices, sizeOf, openDeck, m, Math.max(0, output.height - top - m.edge)) : null;
  const layout = whole && whole.over === 0 ? whole : capped;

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
    leaving.sort((a, b) => last.current.places.get(a.id)!.y - last.current.places.get(b.id)!.y);
    const step = leaving.length > 1 ? Math.min(stagger, staggerMost / (leaving.length - 1)) : 0;
    const out = motionSeconds(centre ? look.motion.contentOut : look.motion.notifyOut);
    leaving.forEach((notice, index) => {
      const delay = index * step;
      departures.current.set(notice.id, { notice, place: last.current.places.get(notice.id)!, toEdge: centre, delay, until: Date.now() + (delay + out) * 1000 });
    });
    const fresh = notices.some((notice) => !last.current.notices.some((each) => each.id === notice.id));
    clock.current = fresh ? look.motion.notifyIn : leaving.length ? look.motion.notifyOut : clock.current;
    last.current = { notices, places: layout.places, top };
  } else {
    if (last.current.top !== top) {
      const was = last.current.top > barTop;
      clock.current = !over.length ? after(look.motion.notifyIn, motionSeconds(look.motion.popupOut)) : was ? look.motion.resize : look.motion.popupIn;
    }
    last.current.places = layout.places;
    last.current.top = top;
  }

  const soonestDeparture = departures.current.size
    ? Math.min(...[...departures.current.values()].map((each) => each.until))
    : 0;
  useEffect(() => {
    if (soonestDeparture === 0) return;
    const timer = setTimeout(
      () => {
        for (const [id, each] of departures.current) if (each.until <= Date.now()) departures.current.delete(id);
        settle((n) => n + 1);
      },
      Math.max(0, soonestDeparture - Date.now()) + 20,
    );
    return () => clearTimeout(timer);
  }, [soonestDeparture]);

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
  useEffect(() => {
    if (centre) setHover(null);
  }, [centre]);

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
  const activate = (notice: Notice) => {
    if (notice.hasDefault) {
      invoke(notice.id, "default");
      return;
    }
    const win = windowOf(notice);
    if (win !== null) meta.reveal(win);
    dismiss(notice.id);
  };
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

  const base = look.touch ? output.height - remote.keyboardHeight - look.px(34) - m.edge - layout.height : top;
  const clipLeft = Math.max(0, right - m.maxWidth - look.px(64));
  const clipTop = look.touch ? 0 : look.barHeight;
  const motion = clock.current;
  const handOff = (toEdge: boolean) => (toEdge ? look.motion.contentOut : look.motion.notifyOut);

  const card = (notice: Notice, place: Place, departure: Departure | null) => {
    const gone = departure !== null;
    const hovered = hover?.card === notice.id;
    const open = place.deck === openDeck;
    const fresh = !arrived.current.has(notice.id);
    if (!gone) arrived.current.add(notice.id);
    const aside = gone ? departure.toEdge : centre;
    const away = gone || centre;
    const y = base - clipTop + place.y - (gone && !departure.toEdge ? lift : 0);
    const x = right - place.width - clipLeft + (aside ? notifyTravel : 0);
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
        initial={fresh && !away ? { opacity: 0, y: y - notifyTravel } : undefined}
        motion={gone ? after(handOff(departure.toEdge), departure.delay) : centre ? handOff(true) : motion}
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

function More({ count, right, y, motion }: { count: number; right: number; y: number; motion: Motion }) {
  const look = useLook();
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
      initial={{ opacity: 0, transform: translate(0, -look.px(6)) }}
      exit={{ opacity: 0, transform: translate(0, -look.px(6)), transition: look.motion.notifyOut }}
      transform={translate(0, 0)}
      transition={{ default: motion, opacity: look.motion.notifyIn, transform: look.motion.notifyIn }}
    >
      <Card variant="tooltip" alignItems="center" justifyContent="center" interactive={false}>
        <Text font={cardFont(look.font)} size={look.type.small} color={look.color.dim} maxLines={1}>
          {`+${count} more`}
        </Text>
      </Card>
    </Box>
  );
}
