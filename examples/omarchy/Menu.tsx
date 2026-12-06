/**
 * The Omarchy menu (Super+Alt+Space, or the mark in the bar): Omarchy's menu
 * of menus, with the entries that do something on this desktop. Return goes
 * into a submenu or runs an entry, Right only goes into a submenu, Left or
 * Backspace goes back up, and typing searches everything under the menu that
 * is open. A row ends with the way into its submenu, or with the keys that do
 * the same without the menu. An entry that cannot be taken back asks first.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Group, instant, type StageKeyEvent } from "proscenium";
import { quit } from "../lib/system/session.js";
import { bound, hasAbout, nextTheme, openPopup, showAbout, takeScreenshot } from "./launcher/actions.js";
import { useDeskActions, type DeskActions } from "./launcher/desk.js";
import { score } from "./launcher/fuzzy.js";
import {
  cardChrome,
  Field,
  fieldGap,
  fieldHeight,
  isModifier,
  listKey,
  movedBy,
  Overlay,
  OverlayLayer,
  rowHeight,
  useInkMotion,
  useOverlayFrame,
} from "./launcher/Overlay.js";
import { useInks } from "./launcher/ink.js";
import { PickList } from "./launcher/PickList.js";
import { layoutGlyphs, layoutNames, layouts } from "./layouts.js";
import { lockSession } from "./Lock.js";
import { useSession, type SessionValue } from "./session.js";
import { useLook, type Look } from "./style.js";
import { inkWidth } from "./system/glyphs.js";
import { glyph, Icon, Keys, Label, type GlyphName } from "./ui.js";

interface Entry {
  id: string;
  label: string;
  icon: GlyphName;
  /** Other words a search finds it by. */
  keywords?: readonly string[];
  /** A submenu's entries. */
  children?: readonly Entry[];
  /** What an entry that is not a submenu does. */
  run?: (session: SessionValue, look: Look, desk: DeskActions) => void;
  /** The keys that do the same, shown beside it. */
  keys?: string;
  /** Whether it is the one of its menu in effect, which a check marks. */
  checked?: (desk: DeskActions) => boolean;
  /** Whether there is something for it to act on; always, unless given. */
  when?: (desk: DeskActions) => boolean;
  /** It cannot be taken back: the first Return asks, a second one runs it. */
  confirm?: boolean;
}

/**
 * Omarchy's menu (default/omarchy/omarchy-menu.jsonc), in its order and by its
 * names, less what has nothing to act on here: Install, Remove and Update
 * manage Arch packages, and most of Setup edits Hyprland's files.
 */
const root: Entry = {
  id: "root",
  label: "Menu",
  icon: "omarchy",
  children: [
    {
      id: "apps",
      label: "Apps",
      icon: "apps",
      keywords: ["applications", "launcher"],
      keys: bound("Super+Space"),
      run: (session) => session.open({ kind: "launcher", mode: "apps" }),
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: "palette",
      keywords: ["style"],
      children: [
        {
          id: "appearance.theme",
          label: "Theme",
          icon: "palette",
          keywords: ["themes", "colors"],
          keys: bound("Super+Ctrl+Shift+Space"),
          run: (session) => session.open({ kind: "launcher", mode: "themes" }),
        },
        {
          id: "appearance.next-theme",
          label: "Next Theme",
          icon: "next",
          keys: bound("Super+Ctrl+Space"),
          run: (session) => {
            session.close();
            nextTheme(session);
          },
        },
        {
          id: "appearance.workspace-layout",
          label: "Workspace Layout",
          icon: "grid",
          keywords: ["tiling", "windows"],
          when: (desk) => desk.layout !== null,
          children: layouts.map((layout) => ({
            id: `appearance.workspace-layout.${layout}`,
            label: layoutNames[layout],
            icon: layoutGlyphs[layout],
            checked: (desk) => desk.layout === layout,
            run: (session, _look, desk) => {
              session.close();
              desk.setLayout(layout);
            },
          })),
        },
      ],
    },
    {
      id: "trigger",
      label: "Trigger",
      icon: "rocket",
      children: [
        {
          id: "trigger.clipboard-history",
          label: "Clipboard History",
          icon: "clipboard",
          keywords: ["paste", "copied"],
          keys: bound("Super+Ctrl+V"),
          run: (session) => session.open({ kind: "launcher", mode: "clipboard" }),
        },
        {
          id: "trigger.screenshot",
          label: "Screenshot",
          icon: "camera",
          keywords: ["capture", "picture"],
          keys: bound("Print"),
          run: takeScreenshot,
        },
        {
          id: "trigger.draw",
          label: "Draw on the Canvas",
          icon: "pencil",
          keywords: ["paper", "sketch", "pen", "whiteboard", "annotate"],
          keys: bound("Super+P"),
          run: (_session, _look, desk) => desk.togglePaper(),
        },
      ],
    },
    {
      id: "setup",
      label: "Setup",
      icon: "cog",
      keywords: ["settings"],
      children: [
        {
          id: "setup.audio",
          label: "Audio",
          icon: "volumeHigh",
          keywords: ["sound", "volume"],
          run: (session, look) => openPopup(session, look, "audio"),
        },
        {
          id: "setup.wifi",
          label: "Wifi",
          icon: "wifi4",
          keywords: ["network", "internet"],
          run: (session, look) => openPopup(session, look, "network"),
        },
        {
          id: "setup.bluetooth",
          label: "Bluetooth",
          icon: "bluetooth",
          keywords: ["devices"],
          run: (session, look) => openPopup(session, look, "bluetooth"),
        },
      ],
    },
    {
      id: "learn",
      label: "Learn",
      icon: "book",
      children: [
        {
          id: "learn.keybindings",
          label: "Keybindings",
          icon: "keyboard",
          keywords: ["hotkeys", "keys", "shortcuts"],
          keys: bound("Super+K"),
          run: (session) => session.open({ kind: "hotkeys" }),
        },
      ],
    },
    {
      id: "system",
      label: "System",
      icon: "power",
      keywords: ["power"],
      children: [
        ...(hasAbout
          ? [{ id: "system.about", label: "About", icon: "info", keywords: ["fastfetch"], run: showAbout } satisfies Entry]
          : []),
        { id: "system.lock", label: "Lock", icon: "lock", keywords: ["screen", "password"], keys: bound("Super+Ctrl+L"), run: lockSession },
        {
          id: "system.logout",
          label: "Logout",
          icon: "logout",
          keywords: ["exit", "quit"],
          confirm: true,
          run: (session) => {
            session.close();
            quit();
          },
        },
      ],
    },
  ],
};

/** A row of the menu: an entry, and when it was searched for, the menus it is under. */
interface MenuRow {
  entry: Entry;
  under: string;
}

/** The entries of ENTRY that have something to act on. */
const entriesOf = (entry: Entry, desk: DeskActions): readonly Entry[] =>
  (entry.children ?? []).filter((child) => child.when?.(desk) ?? true);

const childrenOf = (entry: Entry, desk: DeskActions): MenuRow[] =>
  entriesOf(entry, desk).map((child) => ({ entry: child, under: "" }));

/** Everything under ENTRY that matches QUERY, best first; submenus too, so a search can step into one. */
function search(entry: Entry, query: string, desk: DeskActions): MenuRow[] {
  const found: { row: MenuRow; score: number }[] = [];
  const visit = (parent: Entry, trail: readonly string[]) => {
    for (const child of entriesOf(parent, desk)) {
      const points = score(query, child.label, child.keywords);
      if (points > 0) found.push({ row: { entry: child, under: trail.join(" › ") }, score: points });
      visit(child, [...trail, child.label]);
    }
  };
  visit(entry, []);
  return found.sort((a, b) => b.score - a.score).map((each) => each.row);
}

const rowKey = (row: MenuRow) => row.entry.id;

/** The card's width, at font size 12: the longest entry and its keys, with room between them. */
const menuWidth = 340;

/** How long a level that is left takes to fade before the next one starts to show, in seconds. */
const handOver = 0.08;

/** How long an entry waits for its second Return before it stands down. */
const armedFor = 4000;

/** An icon that ends a row, the right of its ink where a row's keys end. */
function EndIcon({ icon, color }: { icon: GlyphName; color: string }) {
  const look = useLook();
  const size = look.px(14);
  const blank = Math.floor((Math.round(size * 1.25) - inkWidth(glyph[icon]) * size) / 2);
  return <Icon icon={icon} color={color} marginRight={-blank} flexShrink={0} />;
}

interface MenuRowProps {
  row: MenuRow;
  selected: boolean;
  /** It was asked for and waits for a second Return. */
  armed: boolean;
  /** It is the one of its menu in effect. */
  checked: boolean;
}

/**
 * A row: what it is, and at its end what Return does with it. A submenu shows
 * the way in, an entry the keys that do the same without the menu; an entry
 * found by a search shows the menus it is under instead.
 */
function MenuRowView({ row, selected, armed, checked }: MenuRowProps) {
  const look = useLook();
  const inks = useInks();
  const ink = useInkMotion();
  const { entry } = row;
  const tone = armed ? "red" : selected ? "accent" : "text";
  const keys = armed ? "Return" : row.under === "" ? entry.keys : undefined;
  return (
    <>
      <Icon icon={entry.icon} tone={tone} flexShrink={0} transition={{ color: ink }} />
      <Label tone={tone} flexShrink={0} transition={{ color: ink }}>
        {armed ? `${entry.label}?` : entry.label}
      </Label>
      {row.under !== "" && !armed && (
        <Label role="small" color={inks.note} flexShrink={1}>
          {row.under}
        </Label>
      )}
      <Box flexGrow={1} />
      {checked && <EndIcon icon="check" color={inks.hint} />}
      {keys !== undefined && !look.touch && <Keys keys={keys} color={inks.note} />}
      {entry.children && <EndIcon icon="chevronRight" color={inks.hint} />}
    </>
  );
}

export function Menu() {
  const { surface } = useSession();
  return <OverlayLayer>{surface?.kind === "menu" && <MenuCard />}</OverlayLayer>;
}

function MenuCard() {
  const session = useSession();
  const look = useLook();
  const inks = useInks();
  const desk = useDeskActions();
  // The submenus stepped into, and how many of them deep the open one is: going
  // back leaves the deeper ones where they are, off to the side, so they slide
  // back out as they slid in.
  const [trail, setTrail] = useState<readonly Entry[]>([]);
  const [depth, setDepth] = useState(0);
  // The selected row of each level, by depth; the search has its own.
  const [selections, setSelections] = useState<readonly number[]>([0]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(0);
  // The entry that asked before running, by id, while it waits for its answer.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (armed === null) return;
    const timer = setTimeout(() => setArmed(null), armedFor);
    return () => clearTimeout(timer);
  }, [armed]);
  const renderRow = useCallback(
    (row: MenuRow, selected: boolean) => (
      <MenuRowView
        row={row}
        selected={selected}
        armed={row.entry.id === armed}
        checked={row.entry.checked?.(desk) ?? false}
      />
    ),
    [armed, desk.layout],
  );

  const levels = [root, ...trail];
  const open = levels[depth]!;
  const searching = query.trim() !== "";
  const rows = searching ? search(open, query, desk) : childrenOf(open, desk);
  const selected = Math.min(searching ? found : (selections[depth] ?? 0), rows.length - 1);

  const row = rowHeight(look);
  const above = cardChrome(look) + fieldHeight(look) + fieldGap(look);
  const frame = useOverlayFrame(menuWidth);
  const fit = Math.max(1, Math.floor((frame.maxHeight - above) / row));
  const inner = frame.width - 2 * look.size.popupPad;
  // Levels lie one over the other, each a short step to the side of the open
  // one: going in or back, one steps aside as it goes and the other arrives
  // once it has all but gone, so two levels are never read at once and nothing
  // travels far enough to be cut at the card's edge.
  const step = look.px(16);
  const arrive = { ...look.motion.popup, delay: handOver };

  const select = (index: number) => {
    setArmed(null);
    if (searching) setFound(index);
    else setSelections((all) => all.map((each, at) => (at === depth ? index : each)));
  };

  const activate = (index: number) => {
    const entry = rows[index]?.entry;
    if (!entry) return;
    if (!entry.children) {
      if (entry.confirm && armed !== entry.id) setArmed(entry.id);
      else entry.run?.(session, look, desk);
      return;
    }
    setArmed(null);
    // Into a submenu: from a search, by the way that leads to it.
    const way = searching ? wayTo(open, entry, desk) : [entry];
    setTrail([...trail.slice(0, depth), ...way]);
    setSelections([...selections.slice(0, depth + 1), ...way.map(() => 0)]);
    setDepth(depth + way.length);
    setQuery("");
    setFound(0);
  };

  const back = () => {
    setArmed(null);
    if (depth > 0) setDepth(depth - 1);
  };

  const key = (event: StageKeyEvent) => {
    const meaning = listKey(event);
    // Anything but Return is a no to the entry that asked; a modifier going down is not an answer yet.
    if (meaning?.kind !== "activate" && !isModifier(event.key)) setArmed(null);
    if (!searching) {
      if (event.key === "Left" || event.key === "BackSpace") {
        back();
        return true;
      }
      if (event.key === "Right") {
        // Right goes into a submenu and no further: it never runs an entry.
        if (rows[selected]?.entry.children) activate(selected);
        return true;
      }
    }
    if (!meaning) return false;
    const next = movedBy(meaning, selected, rows.length, fit);
    if (next === null) activate(selected);
    else if (next !== selected && rows.length > 0) select(next);
    return true;
  };

  const shown = Math.max(1, Math.min(fit, rows.length));
  // Rows a search removed are gone at once, and the card is shorter at once;
  // between levels the height eases while one level fades into the other.
  const before = useRef({ shown, depth });
  const shrank = shown < before.current.shown && depth === before.current.depth;
  useEffect(() => {
    before.current = { shown, depth };
  });
  const title = levels
    .slice(1, depth + 1)
    .map((entry) => entry.label)
    .join(" › ");

  return (
    <Overlay frame={frame} onClose={session.close} onSecondaryPress={back} snap={shrank}>
      <Field
        icon={depth > 0 ? "arrowLeft" : "omarchy"}
        onIconPress={depth > 0 ? back : undefined}
        value={query}
        onChange={(text) => {
          setQuery(text);
          setFound(0);
          setArmed(null);
        }}
        placeholder={depth > 0 ? `${title}…` : "Menu…"}
        onKey={key}
        onTab={(by) => {
          const next = movedBy({ kind: "move", by, wrap: true }, selected, rows.length, fit);
          if (next !== null && next !== selected && rows.length > 0) select(next);
        }}
      />
      <Box height={fieldGap(look)} flexShrink={0} />
      <Box
        width={inner}
        height={shown * row}
        flexShrink={0}
        clip
        transition={shrank ? instant : { default: look.motion.layout }}
      >
        {levels.map((level, at) => {
          const active = at === depth;
          const list = active ? rows : childrenOf(level, desk);
          return (
            <Group
              key={level.id}
              position="absolute"
              x={Math.sign(at - depth) * step}
              y={0}
              opacity={active ? 1 : 0}
              // A submenu first shown arrives like one come back to; the top level comes with the card.
              initial={at > 0 ? { opacity: 0, x: step } : undefined}
              transition={{ default: look.motion.layout, opacity: active ? arrive : look.motion.quick }}
            >
              {list.length > 0 ? (
                <PickList
                  items={list}
                  keyOf={rowKey}
                  renderRow={renderRow}
                  selected={active ? selected : Math.min(selections[at] ?? 0, list.length - 1)}
                  onSelect={select}
                  onActivate={activate}
                  onSecondaryPress={back}
                  width={inner}
                  rows={fit}
                  resetKey={active ? query : ""}
                  inert={!active}
                />
              ) : (
                <Box x={0} y={0} width={inner} height={row} flexDirection="row" alignItems="center" paddingX={look.size.rowPadX}>
                  <Label color={inks.note} flexShrink={1}>{`Nothing here matches “${query.trim()}”`}</Label>
                </Box>
              )}
            </Group>
          );
        })}
      </Box>
    </Overlay>
  );
}

/** The submenus from FROM down to and including TARGET. */
function wayTo(from: Entry, target: Entry, desk: DeskActions): Entry[] {
  for (const child of entriesOf(from, desk)) {
    if (child === target) return [child];
    const deeper = wayTo(child, target, desk);
    if (deeper.length > 0) return [child, ...deeper];
  }
  return [];
}
