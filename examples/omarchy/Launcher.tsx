/**
 * The launcher: type to find an application or one of the shell's own
 * commands, or type arithmetic for its result, in a list drawn as Omarchy's
 * menu draws its rows. In its other mode the same card lists the themes, each
 * previewed on the whole desktop as the selection passes it
 * (Super+Ctrl+Shift+Space). The clipboard's history is Clipboard.tsx.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { Box, Preload, Rect, Text, useClipboard, usePersistentState } from "proscenium";
import { iconFile, launchApplication, useApplications, type ApplicationInfo } from "../lib/system/applications.js";
import {
  hasAbout,
  installed as installedProgram,
  nextTheme,
  previewRest,
  showAbout,
  surfaceGone,
  takeScreenshot,
} from "./launcher/actions.js";
import { openPanel } from "./popups/Popups.js";
import { calculate, plainNumber, shownNumber } from "./launcher/calc.js";
import { useDeskActions, type DeskActions } from "./launcher/desk.js";
import { fold, score } from "./launcher/fuzzy.js";
import { metrics, OverlayLayer, Presence } from "./launcher/Overlay.js";
import { Picker } from "./launcher/Picker.js";
import { ListRow, SlotGlyph } from "./launcher/Row.js";
import { backgroundsOf } from "./backgrounds.js";
import { config } from "./config.js";
import { useSession, useSurfaceIs, type SessionValue } from "./session.js";
import { useLook, type Look } from "./style.js";
import { measureMonospace } from "./style.js";
import { openTerminal } from "./terminal.js";
import { themes, type Palette } from "./themes.js";
import { glyph, innerRadius, type GlyphName } from "./ui.js";

/** Worlds without Omarchy's workspace manager can use just the app picker. */
export function Launcher({ appsOnly = false }: { appsOnly?: boolean } = {}) {
  const mode = useSurfaceIs((surface) => (surface?.kind === "launcher" ? surface.mode : null));
  return (
    <OverlayLayer>
      <ListIcons />
      <Presence open={mode === "apps"}>
        {appsOnly ? <Applications key="apps" /> : <DesktopApplications key="apps" />}
      </Presence>
      <Presence open={mode === "themes"}>
        <Themes key="themes" />
      </Presence>
      <Presence open={mode === "backgrounds"}>
        <Backgrounds key="backgrounds" />
      </Presence>
    </OverlayLayer>
  );
}

// ---------------------------------------------------------------- applications

export interface Application extends ApplicationInfo {
  /** Its icon's file, or null to draw a glyph. */
  image: string | null;
}

/** Installed applications with their icons found, while something reads them. */
export function useInstalled(): readonly Application[] {
  const applications = useApplications();
  return useMemo(() => applications.map((each) => ({ ...each, image: iconFile(each.icon) })), [applications]);
}

/** How many applications are remembered as recently launched. */
const remembered = 24;

/** The applications launched most recently, by id, newest first, and a way to note one more. */
function useRecent(): [readonly string[], (id: string) => void] {
  const [recent, setRecent] = usePersistentState<string[]>("omarchy.launcher.recent", []);
  return [recent, (id) => setRecent((all) => [id, ...all.filter((each) => each !== id)].slice(0, remembered))];
}

/** Notes an application as launched, for the launcher's order: the menu launches them too. */
export function useRememberLaunch(): (id: string) => void {
  return useRecent()[1];
}

/**
 * The icons the launcher's and the menu's rows draw, decoded and on the GPU from
 * the start (the compositor drops a picture nothing drew for 30 seconds), so the
 * first list to open has every icon in its first frame. A row's icon is 18 pixels:
 * a few hundred apps cost about a megabyte (4 bytes x side^2 each).
 */
function ListIcons() {
  const look = useLook();
  const installed = useInstalled();
  const sources = useMemo(() => installed.flatMap((application) => application.image ?? []), [installed]);
  return <Preload sources={sources} size={look.type.iconLarge} />;
}

/** Something of the shell's own the launcher reaches by name. */
interface Command {
  id: string;
  label: string;
  icon: GlyphName;
  /** Other words that find it. */
  keywords: readonly string[];
  run: (session: SessionValue, look: Look, desk: DeskActions) => void;
}

const terminal = {
  id: "terminal",
  label: "Terminal",
  icon: "terminal",
  keywords: ["shell", "console", "foot"],
  run: (session) => {
    session.close();
    openTerminal(session.theme);
  },
} satisfies Command;

const commands: readonly Command[] = [
  terminal,
  {
    id: "themes",
    label: "Themes",
    icon: "palette",
    keywords: ["style", "colors", "appearance"],
    run: (session) => session.open({ kind: "launcher", mode: "themes" }),
  },
  {
    id: "next-theme",
    label: "Next Theme",
    icon: "next",
    keywords: ["style", "colors"],
    run: (session) => {
      session.close();
      nextTheme(session);
    },
  },
  {
    id: "clipboard",
    label: "Clipboard History",
    icon: "clipboard",
    keywords: ["paste", "copied"],
    run: (session) => session.open({ kind: "launcher", mode: "clipboard" }),
  },
  {
    id: "menu",
    label: "Omarchy Menu",
    icon: "omarchy",
    keywords: ["go"],
    run: (session) => session.open({ kind: "menu" }),
  },
  {
    id: "hotkeys",
    label: "Keybindings",
    icon: "keyboard",
    keywords: ["hotkeys", "keys", "shortcuts", "help"],
    run: (session) => session.open({ kind: "hotkeys" }),
  },
  {
    id: "screenshot",
    label: "Screenshot",
    icon: "camera",
    keywords: ["capture", "picture"],
    run: takeScreenshot,
  },
  {
    id: "paper",
    label: "Draw on the Canvas",
    icon: "pencil",
    keywords: ["paper", "sketch", "pen", "whiteboard", "annotate"],
    run: (_session, _look, desk) => desk.togglePaper(),
  },
  {
    id: "layout",
    label: "Next Layout",
    icon: "layoutDwindle",
    keywords: ["dwindle", "master", "scroll", "tiling", "workspace"],
    run: (session, _look, desk) => {
      session.close();
      desk.cycleLayout();
    },
  },
  {
    id: "agents",
    label: "Agents",
    icon: "agents",
    keywords: ["ai", "claude", "codex", "gemini", "harness", "usage"],
    run: (session) => openPanel(session, "agents"),
  },
  {
    id: "audio",
    label: "Audio",
    icon: "volumeHigh",
    keywords: ["sound", "volume", "speakers", "microphone"],
    run: (session) => openPanel(session, "audio"),
  },
  {
    id: "network",
    label: "Wi-Fi",
    icon: "wifi4",
    keywords: ["wifi", "network", "internet", "ethernet"],
    run: (session) => openPanel(session, "network"),
  },
  {
    id: "bluetooth",
    label: "Bluetooth",
    icon: "bluetooth",
    keywords: ["devices", "headphones"],
    run: (session) => openPanel(session, "bluetooth"),
  },
  {
    id: "calendar",
    label: "Calendar",
    icon: "calendar",
    keywords: ["date", "clock", "month", "week"],
    run: (session) => openPanel(session, "clock"),
  },
  {
    id: "elsewhen",
    label: "World Clock",
    icon: "globe",
    keywords: ["world", "clock", "timezone", "time", "cities", "elsewhen"],
    run: (session) => openPanel(session, "elsewhen"),
  },
  {
    id: "weather",
    label: "Weather",
    icon: "mapPin",
    keywords: ["forecast", "temperature", "rain", "sun", "climate"],
    run: (session) => openPanel(session, "weather"),
  },
  {
    id: "remote",
    label: "Remote",
    icon: "remote",
    keywords: ["devices", "viewers", "phone", "attach", "address"],
    run: (session) => openPanel(session, "remote"),
  },
  ...(hasAbout
    ? [
        {
          id: "about",
          label: "About",
          icon: "info",
          keywords: ["system", "fastfetch", "omarchy", "version"],
          run: showAbout,
        } satisfies Command,
      ]
    : []),
];

type Entry =
  | { kind: "application"; key: string; application: Application }
  | { kind: "command"; key: string; command: Command }
  | { kind: "result"; key: string; value: number };

const commandEntry = (command: Command): Entry => ({ kind: "command", key: `command:${command.id}`, command });
const applicationEntry = (application: Application): Entry => ({
  kind: "application",
  key: `application:${application.id}`,
  application,
});

/**
 * The installed application that PROGRAM is: the one whose desktop file is
 * named for it ("nautilus" is org.gnome.Nautilus, "chromium" chromium-browser).
 */
function applicationOf(program: string, installed: readonly Application[]): Application | undefined {
  const wanted = fold(program);
  const named = installed.filter((application) => {
    const last = fold(application.id).split(".").pop() ?? "";
    return last === wanted || last.startsWith(`${wanted}-`) || last.startsWith(`${wanted}_`);
  });
  return named.sort((a, b) => a.id.length - b.id.length)[0];
}

/**
 * What the launcher lists for QUERY. Nothing typed: the applications launched
 * most recently, then the shell's own (its terminal, browser and files, as
 * config.ts names them), then the rest by name. Otherwise the applications and
 * commands that match, best first; one launched recently comes before others
 * that match as well, never before one that matches better. Arithmetic puts
 * its result on top.
 */
function entriesFor(query: string, installed: readonly Application[], recent: readonly string[], available: readonly Command[]): Entry[] {
  // The shell's Terminal is the terminal here: an application of that very
  // name would be a second row that reads the same and opens something else.
  const listed = installed.filter((application) => fold(application.name) !== fold(terminal.label));
  const order = new Map(recent.map((id, index) => [id, index]));
  const byRecency = [...listed].sort(
    (a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || a.name.localeCompare(b.name),
  );
  if (query.trim() === "") {
    const own = [config.browser, config.files]
      .map((programs) => applicationOf(installedProgram(programs), listed))
      .filter((application) => application !== undefined && !order.has(application.id));
    return [
      ...byRecency.filter((application) => order.has(application.id)).map(applicationEntry),
      commandEntry(terminal),
      ...own.map((application) => applicationEntry(application!)),
      ...byRecency.filter((application) => !order.has(application.id) && !own.includes(application)).map(applicationEntry),
    ];
  }
  const applications = byRecency.map(applicationEntry);

  const scored: { entry: Entry; score: number }[] = [];
  for (const command of available) {
    const found = score(query, command.label, command.keywords);
    if (found > 0) scored.push({ entry: commandEntry(command), score: found });
  }
  for (const entry of applications) {
    if (entry.kind !== "application") continue;
    const { application } = entry;
    const found = score(query, application.name, [application.detail, application.id]);
    if (found === 0) continue;
    const rank = order.get(application.id);
    scored.push({ entry, score: found + (rank === undefined ? 0 : Math.max(10, 50 - 4 * rank)) });
  }
  // The sort is stable: equal matches stay in the order above, commands before applications.
  const matched = scored.sort((a, b) => b.score - a.score).map((each) => each.entry);

  const value = calculate(query);
  return value === null ? matched : [{ kind: "result", key: "result", value }, ...matched];
}

function DesktopApplications() {
  const desk = useDeskActions();
  return <Applications desk={desk} />;
}

function Applications({ desk }: { desk?: DeskActions }) {
  const session = useSession();
  const look = useLook();
  const { copy } = useClipboard();
  const installed = useInstalled();
  const [recent, remember] = useRecent();
  // The order the list opened with: launching does not reshuffle it under the pointer.
  const opened = useRef(recent);
  const withDesk = !!desk;
  const itemsFor = useCallback(
    (query: string) => entriesFor(query, installed, opened.current, withDesk ? commands : [terminal]),
    [installed, withDesk],
  );

  const activate = (entry: Entry) => {
    if (entry.kind === "command") {
      if (desk) entry.command.run(session, look, desk);
      else if (entry.command === terminal) terminal.run(session);
    } else if (entry.kind === "application") {
      remember(entry.application.id);
      launchApplication(entry.application.id);
      session.close();
    } else {
      // What is pasted is the bare number, and the notice says what was copied, as the clipboard will list it.
      const copied = plainNumber(entry.value);
      copy(copied);
      session.notify({ icon: "calculator", title: "Copied", body: copied });
      session.close();
    }
  };

  return (
    <Picker
      placeholder="Search apps…"
      width={listWidth}
      itemsFor={itemsFor}
      keyOf={entryKey}
      renderRow={renderEntry}
      imageOf={entryImage}
      onActivate={activate}
      empty={(query) => (installed.length === 0 ? "Looking for applications…" : `No apps match “${query.trim()}”`)}
    />
  );
}

/** The launcher's width at font size 12: room for a long application name and a result. */
export const listWidth = 460;

const entryKey = (entry: Entry) => entry.key;
const entryImage = (entry: Entry) => (entry.kind === "application" ? entry.application.image : null);
const renderEntry = (entry: Entry, selected: boolean) => {
  if (entry.kind === "application") {
    const { application } = entry;
    return application.image ? (
      <ListRow image={application.image} label={application.name} selected={selected} />
    ) : (
      <ListRow icon={glyph.apps} label={application.name} selected={selected} />
    );
  }
  if (entry.kind === "command") return <ListRow icon={glyph[entry.command.icon]} label={entry.command.label} selected={selected} />;
  return <ListRow icon={glyph.calculator} label={shownNumber(entry.value)} selected={selected} trailing="Copy" />;
};

// ---------------------------------------------------------------- themes

const themeKey = (theme: Palette) => theme.id;

/**
 * The preview's way back, pending while a closed theme list leaves the screen,
 * with the theme that is in effect under the preview.
 */
let reverting: { timer: ReturnType<typeof setTimeout>; chosen: string } | null = null;
const longestThemeName = Math.max(...themes.map((theme) => theme.name.length));

/** The colors of a theme that tell it from the others, in the order its strip shows them. */
function stripOf(theme: Palette): string[] {
  return [theme.background, theme.accent, theme.red, theme.yellow, theme.green, theme.cyan, theme.blue, theme.magenta];
}

/**
 * How wide one color of a row's strip is in a list INNER wide: 12 where the
 * card has its width, and on a narrower screen what the longest name leaves,
 * so that the strips line up and no name is cut short.
 */
function chipWidth(look: Look, inner: number): number {
  const m = metrics(look);
  const name = measureMonospace("W".repeat(longestThemeName + 2), look.type.heading);
  const taken = m.iconInset + m.iconSlot + m.labelGap + name + m.labelGap + m.trailInset + 2;
  const colors = stripOf(themes[0]!).length;
  return Math.max(look.px(3), Math.min(look.px(12), Math.floor((inner - taken) / colors)));
}

/**
 * PREVIEW, called once the selection has rested on a row (previewRest): the selection moves on its own frame, a run
 * of keys previews only the row it stops on, and no stale preview is left queued. The returned `cancel` drops one
 * still waiting, as choosing or closing does.
 */
function useRested<T>(preview: (item: T) => void): { rest: (item: T) => void; cancel: () => void } {
  const latest = useRef(preview);
  latest.current = preview;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handle = useMemo(() => {
    const cancel = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
    const rest = (item: T) => {
      cancel();
      timer.current = setTimeout(() => {
        timer.current = null;
        latest.current(item);
      }, previewRest);
    };
    return { rest, cancel };
  }, []);
  useEffect(() => handle.cancel, [handle]);
  return handle;
}

function Themes() {
  const session = useSession();
  // The theme in effect as the list opens: the one a preview is compared with, and gone back to.
  const chosen = useRef(reverting?.chosen ?? session.theme.id);
  const { previewTheme } = session;
  // Closing takes the preview back once the card has left: the card goes in
  // the colors it showed, and the desktop turns back under no trace of it.
  useEffect(() => {
    // Opened again before the last one was gone: its preview goes now.
    if (reverting) {
      clearTimeout(reverting.timer);
      reverting = null;
      previewTheme(null);
    }
    return () => {
      const timer = setTimeout(() => {
        reverting = null;
        previewTheme(null);
      }, surfaceGone);
      reverting = { timer, chosen: chosen.current };
    };
  }, [previewTheme]);
  const rested = useRested((theme: Palette | null) => previewTheme(theme && theme.id !== chosen.current ? theme.id : null));
  const look = useLook();
  const m = metrics(look);
  const chip = chipWidth(look, Math.min(look.px(listWidth), session.output.width) - 2 * m.pad);

  const itemsFor = useCallback((query: string) => {
    if (query.trim() === "") return themes;
    return themes
      .map((theme, order) => ({ theme, order, score: score(query, theme.name, [theme.mode]) }))
      .filter((each) => each.score > 0)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .map((each) => each.theme);
  }, []);
  const renderRow = useCallback(
    (theme: Palette, selected: boolean) => (
      <ThemeRow theme={theme} selected={selected} chosen={theme.id === chosen.current} chip={chip} />
    ),
    [chip],
  );

  return (
    <Picker
      placeholder="Theme…"
      width={listWidth}
      itemsFor={itemsFor}
      keyOf={themeKey}
      renderRow={renderRow}
      initial={Math.max(0, themes.findIndex((theme) => theme.id === chosen.current))}
      onSelect={(theme) => rested.rest(theme)}
      onActivate={(theme) => {
        rested.cancel();
        chosen.current = theme.id;
        session.setTheme(theme.id);
        session.close();
      }}
      empty={(query) => `No matches for “${query.trim()}”`}
    />
  );
}

// ---------------------------------------------------------------- backgrounds

/** "2-coffee-beans.webp" as "Coffee beans": Omarchy's pictures are numbered for their order, which the list keeps. */
function backgroundName(path: string): string {
  const name = (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "").replace(/^\d+[-_ ]*/, "").replace(/[-_]+/g, " ").trim();
  return name === "" ? "Background" : name[0]!.toUpperCase() + name.slice(1);
}

/**
 * The theme's backgrounds (Super+Ctrl+Space, a double click on the desktop, or
 * Appearance › Background): Omarchy's background picker, as a list. Moving the
 * selection shows the picture, wiped in as any change of it is; Return keeps
 * it, and Escape takes back the one there was. The rows draw a glyph and not
 * the picture: the pictures are screen-sized, and the desktop behind the card
 * is already the preview, at full size.
 */
function Backgrounds() {
  const session = useSession();
  const list = backgroundsOf(session.theme.id);
  // The background as the list opens, gone back to if none is chosen.
  const chosen = useRef(session.background);
  const kept = useRef(false);
  const setBackground = useRef(session.setBackground);
  setBackground.current = session.setBackground;
  useEffect(
    () => () => {
      if (!kept.current) setBackground.current(chosen.current);
    },
    [],
  );
  const rested = useRested((path: string | null) => setBackground.current(path ?? chosen.current));
  const itemsFor = useCallback(
    (query: string) => {
      if (query.trim() === "") return list;
      return list
        .map((path, order) => ({ path, order, score: score(query, backgroundName(path), []) }))
        .filter((each) => each.score > 0)
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .map((each) => each.path);
    },
    [list],
  );
  const renderRow = useCallback(
    (path: string, selected: boolean) => <ListRow icon={glyph.image} label={`${backgroundName(path)}${path === chosen.current ? " ✓" : ""}`} selected={selected} />,
    [],
  );
  return (
    <Picker
      placeholder="Background…"
      width={listWidth}
      itemsFor={itemsFor}
      keyOf={(path) => path}
      renderRow={renderRow}
      initial={Math.max(0, list.indexOf(chosen.current ?? ""))}
      onSelect={(path) => rested.rest(path)}
      onActivate={(path) => {
        rested.cancel();
        kept.current = true;
        session.setBackground(path);
        session.close();
      }}
      empty={(query) => (query.trim() === "" ? "No backgrounds for this theme" : `No matches for “${query.trim()}”`)}
    />
  );
}

interface ThemeRowProps {
  theme: Palette;
  selected: boolean;
  /** The theme in effect. */
  chosen: boolean;
  /** The width of one color of the strip. */
  chip: number;
}

/**
 * A theme's row: its mode's glyph, its name (with Omarchy's " ✓" on the one in
 * effect) and a strip of its colors. The mark and the name are drawn in both
 * inks, one over the other, and the selection fades between them: moving the
 * selection changes the theme too, and each ink follows the theme at the
 * theme's pace while the selection keeps its own.
 */
function ThemeRow({ theme, selected, chosen, chip }: ThemeRowProps) {
  const look = useLook();
  const m = metrics(look);
  const swatch = look.px(12);
  const colors = stripOf(theme);
  const fade = { opacity: look.motion.quick };
  const name = chosen ? `${theme.name} ✓` : theme.name;
  const inked = (ink: string) => (
    <>
      <SlotGlyph glyph={glyph[theme.mode === "light" ? "sun" : "moon"]} size={look.type.iconLarge} slot={m.iconSlot} color={ink} />
      <Box width={m.labelGap} flexShrink={0} />
      <Text font={look.font} size={look.type.heading} weight={500} color={ink} maxLines={1} flexShrink={1}>
        {name}
      </Text>
    </>
  );
  return (
    <>
      <Box width={m.iconInset} flexShrink={0} />
      <Box flexShrink={1} flexGrow={1}>
        <Box flexDirection="row" alignItems="center" opacity={selected ? 0 : 1} transition={fade}>
          {inked(look.color.text)}
        </Box>
        <Box
          position="absolute"
          x={0}
          y={0}
          width="100%"
          flexDirection="row"
          alignItems="center"
          opacity={selected ? 1 : 0}
          transition={fade}
        >
          {inked(look.color.accent)}
        </Box>
      </Box>
      <Box
        width={colors.length * chip + 2}
        height={swatch + 2}
        padding={1}
        marginLeft={m.labelGap}
        flexDirection="row"
        flexShrink={0}
        radius={innerRadius(look)}
        // The colors end where the strip's corners do.
        clip
        border={{ width: 1, color: look.color.lineHover }}
        transition={{ border: look.motion.theme }}
      >
        {colors.map((each, index) => (
          <Rect key={index} width={chip} height={swatch} fill={each} />
        ))}
      </Box>
      <Box width={m.trailInset} flexShrink={0} />
    </>
  );
}
