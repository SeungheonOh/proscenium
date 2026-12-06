/**
 * The launcher (Super+Space): type to find an application or one of the
 * shell's own commands, or type arithmetic for its result. In its other two
 * modes the same card lists what was copied this session (Super+Ctrl+V) and the
 * themes, each previewed on the whole desktop as the selection passes it
 * (Super+Ctrl+Shift+Space).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Image, Rect, useClipboard, usePersistentState, type StageKeyEvent } from "proscenium";
import { Pressable } from "proscenium/ui";
import { iconFile, launchApplication, useApplications, type ApplicationInfo } from "../lib/system/applications.js";
import { bound, hasAbout, installed as installedProgram, nextTheme, openPopup, showAbout, surfaceGone, takeScreenshot } from "./launcher/actions.js";
import { calculate, plainNumber, shownNumber } from "./launcher/calc.js";
import { useDeskActions, type DeskActions } from "./launcher/desk.js";
import { fold, score } from "./launcher/fuzzy.js";
import {
  fieldHeight,
  iconCell,
  isModifier,
  listWidth,
  OverlayLayer,
  useInkMotion,
  useOverlayFrame,
} from "./launcher/Overlay.js";
import { useInks } from "./launcher/ink.js";
import { Picker } from "./launcher/Picker.js";
import { config } from "./config.js";
import { useSession, type SessionValue } from "./session.js";
import { alpha, useLook, type Look } from "./style.js";
import { openTerminal } from "./terminal.js";
import { themes, type Palette } from "./themes.js";
import { Icon, innerRadius, Keys, Label, type GlyphName } from "./ui.js";

export function Launcher() {
  const { surface } = useSession();
  const mode = surface?.kind === "launcher" ? surface.mode : null;
  return (
    <OverlayLayer>
      <Warmup />
      {mode === "apps" && <Applications />}
      {mode === "clipboard" && <ClipboardHistory />}
      {mode === "themes" && <Themes />}
    </OverlayLayer>
  );
}

// ---------------------------------------------------------------- applications

interface Application extends ApplicationInfo {
  /** Its icon's file, or null to draw a glyph. */
  image: string | null;
}

/** Installed applications with their icons found, while something reads them. */
function useInstalled(): readonly Application[] {
  const applications = useApplications();
  return useMemo(() => applications.map((each) => ({ ...each, image: iconFile(each.icon) })), [applications]);
}

/**
 * Reads the applications and finds their icons once when the shell starts, then
 * lets go: the first launcher opens with its list ready, and nothing is watched
 * while no launcher is open.
 */
function Warmup() {
  const [warm, setWarm] = useState(false);
  return warm ? null : <Warming onDone={() => setWarm(true)} />;
}

function Warming({ onDone }: { onDone: () => void }) {
  const installed = useInstalled();
  useEffect(() => {
    if (installed.length > 0) onDone();
  }, [installed]);
  return null;
}

/** Something of the shell's own the launcher reaches by name. */
interface Command {
  id: string;
  label: string;
  icon: GlyphName;
  /** Other words that find it. */
  keywords: readonly string[];
  /** The keys that do the same, shown beside it. */
  keys?: string;
  run: (session: SessionValue, look: Look, desk: DeskActions) => void;
}

const commands: readonly Command[] = [
  {
    id: "terminal",
    label: "Terminal",
    icon: "terminal",
    keywords: ["shell", "console", "foot"],
    keys: bound("Super+Return"),
    run: (session) => {
      session.close();
      openTerminal(session.theme);
    },
  },
  {
    id: "themes",
    label: "Themes",
    icon: "palette",
    keywords: ["style", "colors", "appearance"],
    keys: bound("Super+Ctrl+Shift+Space"),
    run: (session) => session.open({ kind: "launcher", mode: "themes" }),
  },
  {
    id: "next-theme",
    label: "Next Theme",
    icon: "next",
    keywords: ["style", "colors"],
    keys: bound("Super+Ctrl+Space"),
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
    keys: bound("Super+Ctrl+V"),
    run: (session) => session.open({ kind: "launcher", mode: "clipboard" }),
  },
  {
    id: "menu",
    label: "Omarchy Menu",
    icon: "omarchy",
    keywords: ["go"],
    keys: bound("Super+Alt+Space"),
    run: (session) => session.open({ kind: "menu" }),
  },
  {
    id: "hotkeys",
    label: "Keybindings",
    icon: "keyboard",
    keywords: ["hotkeys", "keys", "shortcuts", "help"],
    keys: bound("Super+K"),
    run: (session) => session.open({ kind: "hotkeys" }),
  },
  {
    id: "screenshot",
    label: "Screenshot",
    icon: "camera",
    keywords: ["capture", "picture"],
    keys: bound("Print"),
    run: takeScreenshot,
  },
  {
    id: "paper",
    label: "Draw on the Canvas",
    icon: "pencil",
    keywords: ["paper", "sketch", "pen", "whiteboard", "annotate"],
    keys: bound("Super+P"),
    run: (_session, _look, desk) => desk.togglePaper(),
  },
  {
    id: "layout",
    label: "Next Layout",
    icon: "layoutDwindle",
    keywords: ["dwindle", "master", "scroll", "tiling", "workspace"],
    keys: bound("Super+J"),
    run: (session, _look, desk) => {
      session.close();
      desk.cycleLayout();
    },
  },
  {
    id: "audio",
    label: "Audio",
    icon: "volumeHigh",
    keywords: ["sound", "volume", "speakers", "microphone"],
    run: (session, look) => openPopup(session, look, "audio"),
  },
  {
    id: "network",
    label: "Wi-Fi",
    icon: "wifi4",
    keywords: ["wifi", "network", "internet", "ethernet"],
    run: (session, look) => openPopup(session, look, "network"),
  },
  {
    id: "bluetooth",
    label: "Bluetooth",
    icon: "bluetooth",
    keywords: ["devices", "headphones"],
    run: (session, look) => openPopup(session, look, "bluetooth"),
  },
  {
    id: "calendar",
    label: "Calendar",
    icon: "calendar",
    keywords: ["date", "clock", "month", "week"],
    run: (session, look) => openPopup(session, look, "clock"),
  },
  {
    id: "remote",
    label: "Remote",
    icon: "remote",
    keywords: ["devices", "viewers", "phone", "attach", "address"],
    run: (session, look) => openPopup(session, look, "remote"),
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

/** How many applications are remembered as recently launched. */
const remembered = 24;

const terminal = commands[0]!;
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
function entriesFor(query: string, installed: readonly Application[], recent: readonly string[]): Entry[] {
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
  for (const command of commands) {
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

function Applications() {
  const session = useSession();
  const look = useLook();
  const desk = useDeskActions();
  const { copy } = useClipboard();
  const installed = useInstalled();
  const [recent, setRecent] = usePersistentState<string[]>("omarchy.launcher.recent", []);
  // The order the list opened with: launching does not reshuffle it under the pointer.
  const opened = useRef(recent);
  const itemsFor = useCallback((query: string) => entriesFor(query, installed, opened.current), [installed]);

  const activate = (entry: Entry) => {
    if (entry.kind === "command") {
      entry.command.run(session, look, desk);
    } else if (entry.kind === "application") {
      const { id } = entry.application;
      setRecent([id, ...recent.filter((each) => each !== id)].slice(0, remembered));
      launchApplication(id);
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
      icon="search"
      placeholder="Launch…"
      width={listWidth}
      rows={10}
      itemsFor={itemsFor}
      keyOf={entryKey}
      renderRow={renderEntry}
      imageOf={entryImage}
      onActivate={activate}
      empty={(query) => (installed.length === 0 ? "Looking for applications…" : `Nothing matches “${query.trim()}”`)}
    />
  );
}

/** A glyph's size beside application icons, at font size 12: its ink then fills the cell as theirs does. */
const glyphSize = 18;

const entryKey = (entry: Entry) => entry.key;
const entryImage = (entry: Entry) => (entry.kind === "application" ? entry.application.image : null);
const renderEntry = (entry: Entry, selected: boolean) => <EntryRow entry={entry} selected={selected} />;

function EntryRow({ entry, selected }: { entry: Entry; selected: boolean }) {
  const look = useLook();
  const inks = useInks();
  const ink = useInkMotion();
  const cell = iconCell(look);
  const tone = selected ? "accent" : "text";
  if (entry.kind === "application") {
    const { application } = entry;
    return (
      <>
        {application.image ? (
          <Image src={application.image} width={cell} height={cell} fit="contain" flexShrink={0} />
        ) : (
          <Icon icon="apps" size={glyphSize} width={cell} color={inks.hint} flexShrink={0} />
        )}
        <Label tone={tone} flexShrink={1} transition={{ color: ink }}>
          {application.name}
        </Label>
      </>
    );
  }
  if (entry.kind === "command") {
    const { command } = entry;
    return (
      <>
        <Icon icon={command.icon} size={glyphSize} width={cell} tone={tone} flexShrink={0} transition={{ color: ink }} />
        <Label tone={tone} flexShrink={1} transition={{ color: ink }}>
          {command.label}
        </Label>
        <Box flexGrow={1} />
        {command.keys && !look.touch && <Keys keys={command.keys} color={inks.note} />}
      </>
    );
  }
  return (
    <>
      <Icon icon="calculator" size={glyphSize} width={cell} tone={tone} flexShrink={0} transition={{ color: ink }} />
      <Label tone={selected ? "accent" : "bright"} flexShrink={1} transition={{ color: ink }}>
        {shownNumber(entry.value)}
      </Label>
      <Box flexGrow={1} />
      <Label role="small" color={inks.note} flexShrink={0}>
        Copy
      </Label>
    </>
  );
}

// ---------------------------------------------------------------- clipboard

interface Clip {
  /** Its place in the history, newest first. */
  index: number;
  text: string;
  /** Its first line with something on it, on one line. */
  preview: string;
  /** What kind of thing it looks like, for its icon. */
  kind: "color" | "link" | "path" | "text";
  /** Its size, where the preview cannot show it: lines of a longer text, characters of a long line. */
  size: string;
}

const colorText = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const linkText = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
const pathText = /^(?:~|\.{1,2})?\/\S*$/;
/** A single line longer than this says how long it is. */
const longLine = 60;

function clipOf(text: string, index: number): Clip {
  const lines = text.split("\n");
  const filled = lines.filter((line) => line.trim() !== "");
  const preview = (filled[0] ?? "").trim().replace(/\s+/g, " ");
  const whole = text.trim();
  const kind = colorText.test(whole) ? "color" : linkText.test(whole) ? "link" : pathText.test(whole) ? "path" : "text";
  const size =
    filled.length > 1 ? `${filled.length} lines` : preview.length > longLine ? `${preview.length} characters` : "";
  return { index, text, preview: preview === "" ? "(blank)" : preview, kind, size };
}

/** How long the clear button waits armed before it stands down. */
const armedFor = 4000;

function ClipboardHistory() {
  const session = useSession();
  const { history, copy, clear } = useClipboard();
  const clips = useMemo(() => history.map(clipOf), [history]);
  const itemsFor = useCallback(
    (query: string) => {
      const wanted = fold(query.trim());
      return wanted === "" ? clips : clips.filter((clip) => fold(clip.text).includes(wanted));
    },
    [clips],
  );

  // Clearing takes two steps: the first arms the button, the second (or Return) clears.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), armedFor);
    return () => clearTimeout(timer);
  }, [armed]);
  const clearAll = () => {
    clear();
    setArmed(false);
    session.notify({ icon: "clipboard", title: "Clipboard history cleared" });
  };
  const key = (event: StageKeyEvent) => {
    const enter = event.key === "Return" || event.key === "KP_Enter";
    if (event.key === "Delete" && event.modifiers.includes("shift") && history.length > 0) {
      if (armed) clearAll();
      else setArmed(true);
      return true;
    }
    // Shift going down for a second Shift+Delete is not yet a key that answers.
    if (!armed || isModifier(event.key)) return false;
    if (enter) clearAll();
    else setArmed(false);
    // Any other key stands the button down and then does what it always does.
    return enter;
  };

  return (
    <Picker
      icon="clipboard"
      placeholder="Clipboard…"
      width={listWidth}
      rows={10}
      itemsFor={itemsFor}
      keyOf={clipKey}
      renderRow={renderClip}
      onActivate={(clip) => {
        copy(clip.text);
        session.notify({ icon: "clipboard", title: "Copied", body: clip.preview });
        session.close();
      }}
      empty={(query) =>
        history.length === 0 ? "Nothing copied yet" : `Nothing matches “${query.trim()}”`
      }
      trailing={
        history.length > 0 && (
          <ClearButton armed={armed} count={history.length} onPress={() => (armed ? clearAll() : setArmed(true))} />
        )
      }
      onKey={key}
    />
  );
}

const clipKey = (clip: Clip) => clip.text;
const renderClip = (clip: Clip, selected: boolean) => <ClipRow clip={clip} selected={selected} />;

const clipIcons = { link: "link", path: "folder", text: "text" } as const;

function ClipRow({ clip, selected }: { clip: Clip; selected: boolean }) {
  const look = useLook();
  const inks = useInks();
  const ink = useInkMotion();
  const cell = iconCell(look);
  const swatch = look.px(12);
  return (
    <>
      {clip.kind === "color" ? (
        <Box width={cell} height={cell} alignItems="center" justifyContent="center" flexShrink={0}>
          <Rect
            width={swatch}
            height={swatch}
            radius={innerRadius(look)}
            fill={clip.text.trim()}
            border={{ width: 1, color: look.color.lineHover }}
          />
        </Box>
      ) : (
        <Icon
          icon={clipIcons[clip.kind]}
          color={selected ? look.color.accent : inks.hint}
          flexShrink={0}
          transition={{ color: ink }}
        />
      )}
      <Label tone={selected ? "accent" : "text"} flexShrink={1} transition={{ color: ink }}>
        {clip.preview}
      </Label>
      <Box flexGrow={1} />
      {clip.size !== "" && (
        <Label role="small" color={inks.note} flexShrink={0}>
          {clip.size}
        </Label>
      )}
    </>
  );
}

/**
 * Clears the history in two presses: the first turns it red and asks, the
 * second clears. Shift+Delete presses it from the keyboard, and Return answers.
 */
function ClearButton({ armed, count, onPress }: { armed: boolean; count: number; onPress: () => void }) {
  const look = useLook();
  const inks = useInks();
  const { color, space } = look;
  return (
    <Pressable
      onPress={onPress}
      style={({ hovered, pressed }) => ({
        height: fieldHeight(look),
        minWidth: fieldHeight(look),
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space.md,
        paddingX: armed ? look.size.controlPadX : 0,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : armed ? alpha(color.red, 0.12) : hovered ? color.fillHover : alpha(color.text, 0),
        border: { width: 1, color: armed ? alpha(color.red, 0.6) : hovered ? color.lineHover : alpha(color.text, 0) },
        transition: { default: look.motion.quick },
      })}
    >
      {({ hovered }) => (
        <>
          <Icon icon="trash" color={armed ? color.red : hovered ? color.bright : inks.hint} />
          {armed && (
            <Label tone="red">
              {count === 1 ? "Clear 1 entry?" : `Clear all ${count} entries?`}
            </Label>
          )}
          {armed && !look.touch && <Keys keys="Return" color={inks.note} />}
        </>
      )}
    </Pressable>
  );
}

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
  const { space } = look;
  // The font is monospaced: a letter advances six tenths of its size.
  const name = Math.ceil(longestThemeName * look.type.body * 0.6);
  const glyph = iconCell(look);
  const taken = 2 * look.size.rowPadX + glyph + space.lg + name + space.lg + glyph + space.lg + 2;
  const colors = stripOf(themes[0]!).length;
  return Math.max(look.px(3), Math.min(look.px(12), Math.floor((inner - taken) / colors)));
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
  const look = useLook();
  const chip = chipWidth(look, useOverlayFrame(listWidth).width - 2 * look.size.popupPad);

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
      icon="palette"
      placeholder="Theme…"
      width={listWidth}
      rows={14}
      itemsFor={itemsFor}
      keyOf={themeKey}
      renderRow={renderRow}
      initial={Math.max(0, themes.findIndex((theme) => theme.id === chosen.current))}
      onSelect={(theme) => previewTheme(theme && theme.id !== chosen.current ? theme.id : null)}
      onActivate={(theme) => {
        chosen.current = theme.id;
        session.setTheme(theme.id);
        session.close();
      }}
      empty={(query) => `No theme matches “${query.trim()}”`}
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
 * A theme's row. Its mark and name are drawn in both inks, one over the other,
 * and the selection fades between them: moving the selection changes the theme
 * too, and each ink follows the theme at the theme's pace while the selection
 * keeps its own.
 */
function ThemeRow({ theme, selected, chosen, chip }: ThemeRowProps) {
  const look = useLook();
  const inks = useInks();
  const swatch = look.px(12);
  const colors = stripOf(theme);
  const fade = { opacity: look.motion.quick };
  const inked = (mark: string, name: "text" | "accent") => (
    <>
      <Icon icon={theme.mode === "light" ? "sun" : "moon"} color={mark} flexShrink={0} />
      <Label tone={name} flexShrink={1}>
        {theme.name}
      </Label>
    </>
  );
  return (
    <>
      <Box flexShrink={1}>
        <Box flexDirection="row" alignItems="center" gap={look.space.lg} opacity={selected ? 0 : 1} transition={fade}>
          {inked(inks.hint, "text")}
        </Box>
        <Box
          position="absolute"
          x={0}
          y={0}
          width="100%"
          flexDirection="row"
          alignItems="center"
          gap={look.space.lg}
          opacity={selected ? 1 : 0}
          transition={fade}
        >
          {inked(look.color.accent, "accent")}
        </Box>
      </Box>
      <Box flexGrow={1} />
      {chosen && <Icon icon="check" color={inks.hint} flexShrink={0} />}
      <Box
        width={colors.length * chip + 2}
        height={swatch + 2}
        padding={1}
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
    </>
  );
}
