/**
 * The Omarchy menu (Super+Space, or the mark in the bar): Omarchy 4.0's menu
 * of menus (default/omarchy/omarchy-menu.jsonc), by its names, glyphs and
 * order, each entry doing on this desktop what it does under Hyprland, and
 * none that would do nothing here. Typing searches everything under the menu
 * that is open, and at the top the installed applications too, so the menu is
 * also the launcher. Return or Right runs an entry or goes into a submenu;
 * Left, or Backspace with nothing typed, goes back; Escape clears what was
 * typed, then closes. Holding Alt shows Reboot to BIOS in place of Reboot. An
 * entry that cannot be taken back asks first.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Box, Group, useModifiers, usePersistentState, type StageKeyEvent } from "proscenium";
import { launchApplication } from "../lib/system/applications.js";
import { backdropKey, type Backdrop } from "./Bar.js";
import { useCapture } from "./Capture.js";
import { useConfirm } from "./Confirm.js";
import { useDeskActions } from "./launcher/desk.js";
import { onAnswers, refresh } from "./launcher/omarchy.js";
import {
  cardChrome,
  EmptyState,
  emptyHeight,
  Field,
  listKey,
  metrics,
  movedBy,
  Overlay,
  OverlayLayer,
  Presence,
  useListFrame,
} from "./launcher/Overlay.js";
import { foldHeight, layoutRows, PickList } from "./launcher/PickList.js";
import { Held } from "./launcher/Picker.js";
import { ListRow } from "./launcher/Row.js";
import { useInstalled, useRememberLaunch } from "./Launcher.js";
import { config } from "./config.js";
import { conditions, menus, routeTo, type Entry, type MenuContext } from "./menu/catalog.js";
import { searchMenu, type MenuRow } from "./menu/search.js";
import { useSession, useSurfaceIs } from "./session.js";
import { revealAfter, useLook } from "./style.js";
import { cardInnerSize, glyph } from "./ui.js";

/** Delay before probing shell conditions in the background at startup or after menu close. */
const startAskMilliseconds = 2500;
const closedAskMilliseconds = 1500;
const askEveryMilliseconds = 20_000;

let asked: ReturnType<typeof setTimeout> | undefined;
let askedAt = -Infinity;

/** Schedules background probing of menu shell conditions so opening stays instantaneous. */
function askAhead(milliseconds: number): void {
  if (Date.now() + milliseconds - askedAt < askEveryMilliseconds) return;
  clearTimeout(asked);
  asked = setTimeout(() => {
    askedAt = Date.now();
    refresh(conditions);
  }, milliseconds);
  asked.unref?.();
}

export function Menu() {
  const surface = useSurfaceIs((surface) => (surface?.kind === "menu" ? surface : null));
  const open = surface !== null;
  const route = useRef<string | undefined>(undefined);
  if (open) route.current = surface.route;

  useEffect(() => {
    askAhead(startAskMilliseconds);
    return () => {
      clearTimeout(asked);
      asked = undefined;
    };
  }, []);

  return (
    <OverlayLayer>
      <Presence open={open}>
        <MenuCard key={`menu:${route.current ?? ""}`} route={route.current} />
      </Presence>
    </OverlayLayer>
  );
}

function MenuCard({ route }: { route?: string }) {
  const session = useSession();
  const look = useLook();
  const desk = useDeskActions();
  const confirm = useConfirm();
  const modifiers = useModifiers();
  const installed = useInstalled();
  const capture = useCapture();
  const rememberLaunch = useRememberLaunch();
  const [backdrop, setBackdrop] = usePersistentState<Backdrop>(backdropKey, config.barBackground);
  const m = metrics(look);
  const context = useMemo<MenuContext>(
    () => ({
      session,
      look,
      desk,
      confirm,
      backdrop,
      setBackdrop,
      recording: capture.recording !== null,
    }),
    [session, look, desk, confirm, backdrop, setBackdrop, capture.recording],
  );

  const [answers, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stop = onAnswers(redraw);
    return () => {
      stop();
      askAhead(closedAskMilliseconds);
    };
  }, []);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);

  const [trail, setTrail] = useState<readonly string[]>(() => (route ? routeTo(route) : []));
  const [depth, setDepth] = useState(trail.length);
  const [selections, setSelections] = useState<readonly number[]>(() => trail.map(() => 0).concat(0));
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(0);
  const alt = modifiers.includes("alt");

  const visible = useCallback((entry: Entry) => entry.when?.(context) ?? true, [context, answers]);

  const childrenOf = useCallback(
    (id: string): MenuRow[] =>
      (menus.get(id)?.children ?? [])
        .map((entry) => (alt && entry.alt && visible(entry.alt) ? entry.alt : entry))
        .filter(visible)
        .map((entry) => ({ entry, detail: "", deeper: false })),
    [alt, visible],
  );

  const apps = useMemo<Entry[]>(
    () =>
      installed.map((application) => ({
        id: `apps.${application.id}`,
        label: application.name,
        icon: "",
        description: application.detail,
        aliases: application.detail ? [application.detail] : [],
        application,
      })),
    [installed],
  );

  const appImages = useMemo(() => installed.flatMap((application) => application.image ?? []), [installed]);
  const levels = ["root", ...trail];
  const open = levels[depth]!;
  const searching = query.trim() !== "";
  const rows = searching ? searchMenu(open, query, visible, apps) : childrenOf(open);
  const selected = rows.length === 0 ? -1 : Math.min(searching ? found : (selections[depth] ?? 0), rows.length - 1);

  const layoutOf = (list: readonly MenuRow[]) => {
    const divider = list.findIndex((row) => row.deeper);
    return layoutRows(
      list.map((row) => (row.detail !== "" ? m.detailRow : m.row)),
      divider > 0 ? divider : -1,
      m,
    );
  };
  const layout = layoutOf(rows);
  const wide = menus.get(open)?.wide ?? false;
  const { frame, list, freeze } = useListFrame(wide ? 520 : 300, cardChrome(look), (available) =>
    rows.length === 0 ? emptyHeight(look) : foldHeight(layout, available, m),
  );
  const { width: inner } = cardInnerSize(look, "menu", frame.width, frame.height, m.pad);
  const step = look.px(16);
  const arrive = revealAfter(look, look.motion.resize, 0.42);

  const select = (index: number) => {
    if (searching) setFound(index);
    else setSelections((all) => all.map((each, at) => (at === depth ? index : each)));
  };

  const enter = (way: readonly string[]) => {
    freeze();
    setTrail([...trail.slice(0, depth), ...way]);
    setSelections([...selections.slice(0, depth + 1), ...way.map(() => 0)]);
    setDepth(depth + way.length);
    setQuery("");
    setFound(0);
  };

  const activate = (index: number) => {
    const row = rows[index];
    if (!row) return;
    const { entry } = row;
    if (entry.application) {
      rememberLaunch(entry.application.id);
      launchApplication(entry.application.id);
      session.close();
      return;
    }
    if (!entry.children) {
      entry.run?.(context);
      return;
    }
    enter(searching ? routeTo(entry.id).slice(depth) : [entry.id]);
  };

  const back = () => {
    if (depth === 0) return;
    freeze();
    setDepth(depth - 1);
    setQuery("");
    setFound(0);
  };

  const key = (event: StageKeyEvent) => {
    if (confirm.key(event)) return true;
    const reading = event.modifiers.includes("control") || event.modifiers.includes("alt") || event.modifiers.includes("logo");
    if (!reading && query === "" && (event.key === "Left" || event.key === "KP_Left" || event.key === "BackSpace")) {
      back();
      return true;
    }
    if (!reading && (event.key === "Right" || event.key === "KP_Right")) {
      activate(selected);
      return true;
    }
    const meaning = listKey(event);
    if (!meaning) return false;
    const next = movedBy(meaning, Math.max(0, selected), rows.length);
    if (next === null) activate(selected);
    else if (rows.length > 0) select(next);
    return true;
  };

  const renderRow = useCallback(
    (row: MenuRow, isSelected: boolean) => {
      const { entry } = row;
      const checked = entry.checked?.(context) ?? false;
      return (
        <ListRow
          icon={entry.application ? (entry.application.image ? undefined : glyph.apps) : entry.icon}
          iconFont={entry.iconFont}
          image={entry.application ? entry.application.image : undefined}
          label={checked ? `${entry.label} ✓` : entry.label}
          detail={row.detail}
          selected={isSelected}
          submenu={entry.children !== undefined}
        />
      );
    },
    [context, answers],
  );

  const title = menus.get(open);
  return (
    <Overlay frame={frame} onClose={session.close} onSecondaryPress={back} over={confirm.view(frame)}>
      <Field
        value={query}
        onChange={(text) => {
          freeze();
          setQuery(text);
          setFound(0);
        }}
        placeholder={`${depth === 0 ? "Go" : (title?.title ?? title?.label ?? "")}…`}
        onKey={key}
        onClose={session.close}
        onBack={depth > 0 ? back : undefined}
        onTab={(by) => {
          if (confirm.tab()) return;
          if (rows.length > 0) select(movedBy({ kind: "move", by }, Math.max(0, selected), rows.length)!);
        }}
      />
      <Box height={m.headerGap} flexShrink={0} />
      <Box width={inner} height={list} flexShrink={0} clip transition={{ default: look.motion.resize }}>
        {levels.map((level, at) => {
          const active = at === depth;
          const shown = active ? rows : childrenOf(level);
          const pick = active ? selected : Math.min(selections[at] ?? 0, shown.length - 1);
          return (
            <Group
              key={level}
              position="absolute"
              x={Math.sign(at - depth) * step}
              y={0}
              opacity={active ? 1 : 0}
              interactive={active}
              initial={mounted.current ? { opacity: 0, x: step } : undefined}
              transition={{ default: look.motion.resize, opacity: active ? arrive : look.motion.contentOut }}
            >
              {shown.length > 0 ? (
                <PickList
                  items={shown}
                  keyOf={rowKey}
                  renderRow={renderRow}
                  layout={active ? layout : layoutOf(shown)}
                  selected={pick}
                  onSelect={select}
                  onActivate={activate}
                  onSecondaryPress={back}
                  width={inner}
                  height={active ? list : Math.min(list, layoutOf(shown).total)}
                  resetKey={active ? query : ""}
                  inert={!active}
                />
              ) : (
                <EmptyState
                  text={searching ? `No matches for “${query.trim()}”` : "Nothing here yet"}
                  width={inner}
                  height={active ? list : emptyHeight(look)}
                  initial={mounted.current ? { opacity: 0 } : undefined}
                  transition={{ opacity: arrive }}
                />
              )}
            </Group>
          );
        })}
      </Box>
      {/* The applications' icons, read as the menu opens, so that a search shows them at once. */}
      <Held sources={appImages} size={look.type.iconLarge} />
    </Overlay>
  );
}

const rowKey = (row: MenuRow) => row.entry.id;
