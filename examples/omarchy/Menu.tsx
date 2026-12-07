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
import { Box, Group, launch, tween, useModifiers, usePersistentState, type StageKeyEvent } from "proscenium";
import { launchApplication } from "../lib/system/applications.js";
import { quit } from "../lib/system/session.js";
import { backdropKey, type Backdrop } from "./Bar.js";
import { captureQr, captureText, pickColor, recordWithAudio, stopRecording, useCapture } from "./Capture.js";
import { pickBackground } from "./backgrounds.js";
import { useConfirm, type Confirm } from "./Confirm.js";
import { idleWorks, setStayAwake, stayingAwake } from "./Idle.js";
import { hasAbout, showAbout, takeScreenshot } from "./launcher/actions.js";
import { useDeskActions, type DeskActions } from "./launcher/desk.js";
import { hasCommand, holds, omarchyPath, onAnswers, answer, openWebApp, refresh, run, runInTerminal } from "./launcher/omarchy.js";
import {
  cardChrome,
  easeOut,
  EmptyState,
  emptyHeight,
  Field,
  listKey,
  metrics,
  movedBy,
  Overlay,
  OverlayLayer,
  overlayMotion,
  Presence,
  useListFrame,
} from "./launcher/Overlay.js";
import { foldHeight, layoutRows, PickList } from "./launcher/PickList.js";
import { Held } from "./launcher/Picker.js";
import { ListRow } from "./launcher/Row.js";
import { useInstalled, useRememberLaunch, type Application } from "./Launcher.js";
import { config } from "./config.js";
import { type Layout } from "./layouts.js";
import { lockSession } from "./Lock.js";
import { useSession, useSurfaceIs, type SessionValue } from "./session.js";
import { useLook, type Look } from "./style.js";
import { glyph } from "./ui.js";

/** What an entry's actions and conditions are given. */
interface Context {
  session: SessionValue;
  look: Look;
  desk: DeskActions;
  confirm: Confirm;
  /** The bar's backdrop (Bar.tsx), as Menu Bar › Bar Background sets it. */
  backdrop: Backdrop;
  setBackdrop: (backdrop: Backdrop) => void;
  recording: boolean;
}

interface Entry {
  /** Omarchy's id: its last part is searched as a name too. */
  id: string;
  label: string;
  icon: string;
  /** The font of ICON when it is not the shell's: Omarchy's mark. */
  iconFont?: string;
  /** The search line's title while the submenu is open, if not its label. */
  title?: string;
  /** Other names a search finds it by. */
  aliases?: readonly string[];
  /** Words a search finds it by, whole. */
  description?: string;
  children?: readonly Entry[];
  run?: (context: Context) => void;
  /** Whether it shows. */
  when?: (context: Context) => boolean;
  /** Whether it is the one of its menu in effect: a " ✓" after its label. */
  checked?: (context: Context) => boolean;
  /** What shows in its place while Alt is held. */
  alt?: Entry;
  /** The menu's card is 520 wide, for its long labels. */
  wide?: boolean;
  /** An installed application, found by a search from the top. */
  application?: Application;
}

/** Omarchy's mark font, for the glyphs of its own things. */
const markFont = "omarchy";

/** A shell condition, asked in the background whenever the menu opens. */
const conditions = new Set<string>();
function shell(command: string, guess = false): () => boolean {
  conditions.add(command);
  return () => holds(command, guess);
}
/** Whether the shell COMMAND printed TEXT. */
function says(command: string, text: string): () => boolean {
  conditions.add(command);
  return () => answer(command) === text;
}

const withOmarchy = () => omarchyPath !== null;

/** Closes the menu, then runs ACTION. */
const then =
  (action: (context: Context) => void) =>
  (context: Context): void => {
    context.session.close();
    action(context);
  };

/** An entry that asks before it runs, in Omarchy's ConfirmDialog. */
const asking =
  (message: string, confirm: string, action: (context: Context) => void) =>
  (context: Context): void =>
    context.confirm.ask({ message, confirm, run: () => then(action)(context) });

/** Runs a command of Omarchy's in a floating terminal that waits at its end. */
const terminal =
  (command: string, title: string) =>
  ({ session }: Context): void =>
    runInTerminal(session, command, title);

const layoutEntry = (layout: Layout, id: string, label: string, icon: string): Entry => ({
  id: `appearance.workspace-layout.${id}`,
  label,
  icon,
  checked: ({ desk }) => desk.layout === layout,
  run: then(({ desk }) => desk.setLayout(layout)),
});

const backdropEntry = (backdrop: Backdrop, id: string, label: string, icon: string): Entry => ({
  id: `appearance.top-bar.background.${id}`,
  label,
  icon,
  checked: (context) => context.backdrop === backdrop,
  run: (context) => context.setBackdrop(backdrop),
});

const dnsEntry = (name: string, icon: string, when?: () => boolean): Entry => ({
  id: `setup.network.dns.${name.toLowerCase()}`,
  label: name,
  icon,
  when,
  checked: says("omarchy-dns", name),
  run: name === "Custom" ? terminal("omarchy-dns Custom", "DNS") : then(() => run(`omarchy-dns ${name}`)),
});

const channelEntry = (id: string, label: string, icon: string): Entry => ({
  id: `update.channel.${id}`,
  label,
  icon,
  checked: says("omarchy-channel-current", id),
  run: terminal(`omarchy-channel-set ${id}`, "Channel"),
});

const securityEntry = (id: string, label: string, icon: string, command: string, when?: () => boolean): Entry => ({
  id: `setup.security.${id}`,
  label,
  icon,
  when: when ?? withOmarchy,
  run: terminal(command, label),
});

const restartEntry = (id: string, label: string, icon: string): Entry => ({
  id: `update.hardware.${id}`,
  label,
  icon,
  run: terminal(`omarchy-restart-${id}`, `Restart ${label}`),
});

/**
 * Omarchy's menu, less what has nothing to act on here. Install and Remove
 * manage packages by the hundred and are left to Omarchy's own menu; Font,
 * Icons, the Dock, Windows, Branding, Animations, Transcode, Share, Hardware,
 * Speed Test, Screensaver and Snapshots all drive Hyprland or Quickshell. Draw on the Canvas is the canvas's own.
 */
const root: Entry = {
  id: "root",
  label: "Go",
  icon: "",
  children: [
    {
      id: "apps",
      label: "Apps",
      icon: "\u{f003b}",
      aliases: ["app", "applications"],
      run: (context) => context.session.open({ kind: "launcher", mode: "apps" }),
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: "\u{f03d8}",
      aliases: ["style"],
      children: [
        {
          id: "appearance.theme",
          label: "Theme",
          icon: "\u{f0e0c}",
          aliases: ["theme", "themes"],
          run: (context) => context.session.open({ kind: "launcher", mode: "themes" }),
        },
        {
          id: "appearance.background",
          label: "Background",
          icon: "\u{f03e}",
          aliases: ["background", "wallpaper"],
          run: ({ session }) => pickBackground(session),
        },
        {
          id: "appearance.top-bar",
          label: "Menu Bar",
          icon: "\u{f035c}",
          children: [
            {
              id: "appearance.top-bar.background",
              label: "Bar Background",
              icon: "\u{f00b5}",
              children: [
                backdropEntry("solid", "opaque", "Opaque Bar", "\u{f0764}"),
                backdropEntry("glass", "glassy", "Glassy Bar", "\u{f00b5}"),
                backdropEntry("clear", "clear", "Clear Bar", "\u{f0763}"),
              ],
            },
          ],
        },
        {
          id: "appearance.workspace-layout",
          label: "Workspace Layout",
          icon: "\u{f10ac}",
          when: ({ desk }) => desk.layout !== null,
          children: [
            layoutEntry("dwindle", "dwindle", "Tiling", "\u{f14fb}"),
            layoutEntry("master", "master", "Master", "\u{f0574}"),
            layoutEntry("floating", "floating", "Floating", "\u{f0536}"),
            layoutEntry("scroll", "scrolling", "Scrolling", "\u{f0765}"),
          ],
        },
      ],
    },
    {
      id: "trigger",
      label: "Trigger",
      icon: "\u{f14de}",
      children: [
        {
          id: "trigger.toggle",
          label: "Toggle",
          icon: "\u{f050e}",
          aliases: ["toggle", "toggles"],
          children: [
            {
              id: "trigger.toggle.idle-lock-on",
              label: "Stay Awake",
              icon: "\u{ef59}",
              when: () => idleWorks() && !stayingAwake(),
              run: () => setStayAwake(true),
            },
            {
              id: "trigger.toggle.idle-lock-off",
              label: "Allow Sleep",
              icon: "\u{ef59}",
              when: () => idleWorks() && stayingAwake(),
              run: () => setStayAwake(false),
            },
            {
              id: "trigger.toggle.notifications-on",
              label: "Notifications On",
              icon: "\u{f009b}",
              when: ({ session }) => session.quiet,
              run: ({ session }) => session.setQuiet(false),
            },
            {
              id: "trigger.toggle.notifications-off",
              label: "Silence Notifications",
              icon: "\u{f009b}",
              when: ({ session }) => !session.quiet,
              run: ({ session }) => session.setQuiet(true),
            },
            {
              id: "trigger.toggle.nightlight-on",
              label: "Nightlight On",
              icon: "\u{f050e}",
              when: ({ session }) => !session.night.on,
              run: ({ session }) => session.setNight({ ...session.night, on: true }),
            },
            {
              id: "trigger.toggle.nightlight-off",
              label: "Nightlight Off",
              icon: "\u{f050e}",
              when: ({ session }) => session.night.on,
              run: ({ session }) => session.setNight({ ...session.night, on: false }),
            },
          ],
        },
        {
          id: "trigger.emoji",
          label: "Emoji",
          icon: "\u{f118}",
          aliases: ["emoji", "emojis"],
          run: (context) => context.session.open({ kind: "emoji" }),
        },
        {
          id: "trigger.clipboard-history",
          label: "Clipboard History",
          icon: "\u{f0147}",
          run: (context) => context.session.open({ kind: "launcher", mode: "clipboard" }),
        },
        {
          id: "trigger.capture",
          label: "Capture",
          icon: "\u{f030}",
          aliases: ["capture", "screenshot", "screenrecord", "screen-record", "screenrecording"],
          children: [
            { id: "trigger.capture.screenshot", label: "Screenshot", icon: "\u{f030}", run: ({ session }) => takeScreenshot(session) },
            {
              id: "trigger.capture.screenrecord.stop",
              label: "Stop Screenrecording",
              icon: "\u{f03d}",
              when: ({ recording }) => recording,
              run: then(({ session }) => void stopRecording(session)),
            },
            {
              id: "trigger.capture.screenrecord",
              label: "Screenrecord",
              icon: "\u{f03d}",
              when: ({ recording }) => !recording,
              children: [
                { id: "trigger.capture.screenrecord.no-audio", label: "With no audio", icon: "\u{f03d}", run: ({ session }) => recordWithAudio(session, "none") },
                {
                  id: "trigger.capture.screenrecord.desktop-audio",
                  label: "With desktop audio",
                  icon: "\u{f03d}",
                  run: ({ session }) => recordWithAudio(session, "desktop"),
                },
                {
                  id: "trigger.capture.screenrecord.microphone",
                  label: "With desktop + microphone audio",
                  icon: "\u{f03d}",
                  run: ({ session }) => recordWithAudio(session, "microphone"),
                },
              ],
            },
            { id: "trigger.capture.text", label: "Text", icon: "\u{f0d11}", run: ({ session }) => captureText(session) },
            { id: "trigger.capture.qr", label: "QR Code", icon: "\u{f0432}", run: ({ session }) => captureQr(session) },
            { id: "trigger.capture.color", label: "Color", icon: "\u{f00c9}", run: ({ session }) => pickColor(session) },
          ],
        },
        {
          id: "trigger.draw",
          label: "Draw on the Canvas",
          icon: "\u{f03eb}",
          aliases: ["paper", "sketch", "pen", "whiteboard", "annotate"],
          run: ({ desk }) => desk.togglePaper(),
        },
      ],
    },
    {
      id: "setup",
      label: "Setup",
      icon: "\u{e615}",
      aliases: ["settings"],
      when: withOmarchy,
      children: [
        {
          id: "setup.security",
          label: "Security",
          icon: "\u{eb11}",
          children: [
            securityEntry("fingerprint", "Fingerprint", "\u{f0237}", "omarchy-setup-security-fingerprint", shell("omarchy-hw-fingerprint")),
            securityEntry("fido2", "Fido2", "\u{eb11}", "omarchy-setup-security-fido2"),
            securityEntry("sshd", "SSHD", "\u{f08c0}", "omarchy-setup-security-sshd"),
            securityEntry(
              "ssh-agent",
              "SSH Agent",
              "\u{f08c0}",
              "omarchy-setup-security-ssh-agent",
              shell("! systemctl --user -q is-enabled gcr-ssh-agent.socket"),
            ),
            securityEntry("passwordless-sudo", "Passwordless Sudo", "\u{f07f5}", "omarchy-sudo-passwordless"),
            securityEntry("passwordless-login", "Passwordless Login", "\u{f09c}", "omarchy-setup-security-passwordless-login"),
          ],
        },
        { id: "setup.git", label: "Git", icon: "\u{f09b}", run: terminal("omarchy-setup-git", "Git") },
        {
          id: "setup.network",
          label: "Network",
          icon: "\u{f06f3}",
          aliases: ["network"],
          children: [
            {
              id: "setup.network.dns",
              label: "DNS",
              icon: "\u{f01d6}",
              aliases: ["dns"],
              children: [
                dnsEntry("DHCP", "\u{f0a5f}"),
                dnsEntry("Cloudflare", "\u{f015f}", shell("omarchy-region-global", true)),
                dnsEntry("Google", "\u{f02ad}", shell("omarchy-region-global", true)),
                dnsEntry("Custom", "\u{f040}"),
              ],
            },
            { id: "setup.network.hostname", label: "Hostname", icon: "\u{f0322}", run: terminal("omarchy-setup-hostname", "Hostname") },
          ],
        },
      ],
    },
    {
      id: "update",
      label: "Update",
      icon: "\u{f021}",
      aliases: ["restart", "refresh"],
      when: withOmarchy,
      children: [
        { id: "update.omarchy", label: "Omarchy", icon: "\u{e900}", iconFont: markFont, run: terminal("omarchy-update", "Update") },
        {
          id: "update.channel",
          label: "Channel",
          icon: "\u{f052b}",
          children: [
            channelEntry("stable", "Stable", "\u{1f7e2}"),
            channelEntry("rc", "RC", "\u{1f7e1}"),
            channelEntry("edge", "Edge", "\u{1f7e0}"),
            channelEntry("dev", "Dev", "\u{1f534}"),
          ],
        },
        {
          id: "update.hardware",
          label: "Hardware",
          icon: "\u{f01c5}",
          title: "Restart",
          children: [
            restartEntry("audio", "Audio", "\u{e638}"),
            restartEntry("wifi", "Wi-Fi", "\u{f16be}"),
            restartEntry("bluetooth", "Bluetooth", "\u{f00af}"),
          ],
        },
        { id: "update.firmware", label: "Firmware", icon: "\u{ea78}", run: terminal("omarchy-update-firmware", "Firmware") },
        { id: "update.password", label: "Password", icon: "\u{eb11}", run: terminal("omarchy-drive-password --login", "Password") },
        { id: "update.time", label: "Time", icon: "\u{e383}", run: terminal("omarchy-update-time", "Time") },
      ],
    },
    {
      id: "learn",
      label: "Learn",
      icon: "\u{f09d1}",
      children: [
        {
          id: "learn.keybindings",
          label: "Keybindings",
          icon: "\u{f11c}",
          run: (context) => context.session.open({ kind: "hotkeys" }),
        },
        {
          id: "learn.omarchy",
          label: "Omarchy",
          icon: "\u{f405}",
          when: () => hasCommand("omarchy-launch-manual"),
          run: then(() => run("omarchy-launch-manual")),
        },
        {
          id: "learn.hyprland",
          label: "Hyprland",
          icon: "\u{f359}",
          run: ({ session }) => openWebApp(session, "https://wiki.hypr.land/"),
        },
        {
          id: "learn.community",
          label: "Community",
          icon: "\u{f066f}",
          when: shell("omarchy-region-global && command -v omarchy-launch-discord-community"),
          run: then(() => run("omarchy-launch-discord-community")),
        },
      ],
    },
    {
      id: "system",
      label: "System",
      icon: "\u{f011}",
      aliases: ["power-menu"],
      children: [
        ...(hasAbout
          ? [{ id: "system.about", label: "About", icon: "\u{ea74}", aliases: ["about"], run: ({ session }) => showAbout(session) } satisfies Entry]
          : []),
        { id: "system.lock", label: "Lock", icon: "\u{f023}", run: then(() => lockSession()) },
        {
          id: "system.suspend",
          label: "Suspend",
          icon: "\u{f04b2}",
          when: shell("! omarchy-toggle-enabled suspend-off && ! omarchy-sleep-disabled", true),
          // As Omarchy's idle daemon does before the machine sleeps, the screen locks first.
          run: then(() => {
            lockSession();
            launch(["systemctl", "suspend"]);
          }),
        },
        {
          id: "system.hibernate",
          label: "Hibernate",
          icon: "\u{f0901}",
          when: shell("omarchy-hibernation-available && ! omarchy-sleep-disabled"),
          run: then(() => {
            lockSession();
            launch(["systemctl", "hibernate"]);
          }),
        },
        {
          id: "system.logout",
          label: "Logout",
          icon: "\u{f0343}",
          run: asking("Log out? Open applications will close.", "Logout", () => quit()),
        },
        {
          id: "system.reboot",
          label: "Reboot",
          icon: "\u{f0709}",
          run: asking("Reboot the computer?", "Reboot", () => launch(["systemctl", "reboot"])),
          alt: {
            id: "system.firmware",
            label: "Reboot to BIOS",
            icon: "\u{f061a}",
            description: "Restart into the UEFI firmware setup",
            when: shell("[[ -d /sys/firmware/efi ]]"),
            run: asking("Reboot into the firmware setup?", "Reboot", () => launch(["systemctl", "reboot", "--firmware-setup"])),
          },
        },
        {
          id: "system.shutdown",
          label: "Shutdown",
          icon: "\u{f0425}",
          run: asking("Shut down the computer?", "Shutdown", () => launch(["systemctl", "poweroff"])),
        },
      ],
    },
  ],
};

/** Every entry by id, with its parent, depth under the top and place among its siblings. */
interface Placed {
  entry: Entry;
  parent: string;
  depth: number;
  order: number;
}

const placed = new Map<string, Placed>();
(function place(entry: Entry, depth: number) {
  (entry.children ?? []).forEach((child, order) => {
    placed.set(child.id, { entry: child, parent: entry.id, depth, order });
    if (child.alt) placed.set(child.alt.id, { entry: child.alt, parent: entry.id, depth, order });
    place(child, depth + 1);
  });
})(root, 0);

/** The menus an entry opens, by id; each a submenu someone can step into. */
const menus = new Map<string, Entry>([["root", root], ...[...placed].filter(([, at]) => at.entry.children).map(([id, at]) => [id, at.entry] as const)]);

/** The submenus from the top down to ID, for opening the menu at a route (Super+Escape: "system"). */
function routeTo(id: string): string[] {
  const way: string[] = [];
  for (let at = placed.get(id); at && menus.has(at.entry.id); at = placed.get(at.parent)) way.unshift(at.entry.id);
  return way;
}

/** Menus that open at a route of their own, as Omarchy's keys open them. */
export const menuRoutes = ["system", "trigger.capture", "trigger.toggle", "learn"] as const;

/** Opens the menu, at ROUTE if given: a submenu's id, e.g. "system". */
export function openMenu(session: SessionValue, route?: string): void {
  session.toggle(route ? { kind: "menu", route } : { kind: "menu" });
}

// ---------------------------------------------------------------- search

const token = (value: string) => value.replace(/[._-]+/g, " ");
const leafOf = (id: string) => id.split(".").pop() ?? id;

/** What a search reads as an entry's names: its label, the last part of its id, its other names. */
function nameText(entry: Entry): string {
  return [entry.label, token(leafOf(entry.id)), ...(entry.aliases ?? []).map(token)].join(" ").toLowerCase();
}

const words = (text: string) => text.toLowerCase().split(/\s+/);

/** Whether every word of QUERY is in the entry's names, or is a whole word of its description. */
function matches(entry: Entry, query: string): boolean {
  const names = nameText(entry);
  const described = words(entry.description ?? "");
  return words(query.trim()).every((term) => !term || names.includes(term) || described.includes(term));
}

/**
 * Omarchy's search score (MenuModel.js searchScore), lower first: the exact
 * label (2 at the top level), an application's whole word, a label's prefix,
 * an application's word prefix, the label containing it, a name containing
 * it, the description; applications 5 better within their tier. Ties go to
 * the shallower entry, then a submenu before an action, then menu order.
 */
function scoreOf(entry: Entry, at: Placed, query: string): number {
  const needle = query.trim().toLowerCase();
  const label = entry.label.toLowerCase();
  const app = entry.application !== undefined;
  let score = 80;
  if (label === needle) score = at.parent === "root" ? 2 : 0;
  else if (app && label.split(/\s+/).includes(needle)) score = 0;
  else if (label.startsWith(needle)) score = 10;
  else if (app && label.split(/\s+/).some((word) => word.startsWith(needle))) score = 12;
  else if (label.includes(needle)) score = 30;
  else if (nameText(entry).includes(needle)) score = 40;
  else if (words(needle).every((term) => words(entry.description ?? "").includes(term))) score = 60;
  if (app) score -= 5;
  return score * 10_000_000 + at.depth * 100_000 + (entry.children ? 0 : 50_000) + at.order;
}

/** The labels of the menus above ID, " › " between them: the line under a row a search found. */
function pathOf(id: string): string {
  const labels: string[] = [];
  for (let at = placed.get(placed.get(id)?.parent ?? ""); at; at = placed.get(at.parent)) labels.unshift(at.entry.label);
  return labels.join(" › ");
}

/** A row of the menu: an entry, the line under it, and whether it was found deeper than the menu open. */
interface MenuRow {
  entry: Entry;
  detail: string;
  deeper: boolean;
}

// ---------------------------------------------------------------- the card

export function Menu() {
  const surface = useSurfaceIs((surface) => (surface?.kind === "menu" ? surface : null));
  const open = surface !== null;
  // The route it opened at, kept while it leaves: another route is another card.
  const route = useRef<string | undefined>(undefined);
  if (open) route.current = surface.route;
  return (
    <OverlayLayer>
      <Presence open={open}>
        <MenuCard key={`menu:${route.current ?? ""}`} route={route.current} />
      </Presence>
    </OverlayLayer>
  );
}

/** When the shell conditions are asked again: after the world starts, once startup's own motion is over, and after the menu closes. */
const startAskMilliseconds = 2500;
const closedAskMilliseconds = 1500;
/** At most this often after a close: the conditions seldom change, and a shell started as the menu opens again costs it a frame. */
const askEveryMilliseconds = 20_000;
let asked: ReturnType<typeof setTimeout> | undefined;
let askedAt = -Infinity;
/** Asks the menu's shell conditions in MILLISECONDS, in the background, so the menu opens on answers it already has. */
function askAhead(milliseconds: number): void {
  if (Date.now() + milliseconds - askedAt < askEveryMilliseconds) return;
  clearTimeout(asked);
  asked = setTimeout(() => {
    askedAt = Date.now();
    refresh(conditions);
  }, milliseconds);
  asked.unref?.();
}
askAhead(startAskMilliseconds);

/** How long a menu that is left takes to fade before the next one starts to show, in seconds. */
const handOver = 0.06;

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
  const context: Context = {
    session,
    look,
    desk,
    confirm,
    backdrop,
    setBackdrop,
    recording: capture.recording !== null,
  };

  // The shell's answers come in the background; each one that changed draws the menu again. They are asked
  // ahead (askAhead), never as the menu opens: starting the shells costs the opening frame some 20 ms.
  const [answers, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stop = onAnswers(redraw);
    return () => {
      stop();
      askAhead(closedAskMilliseconds);
    };
  }, []);

  // The submenus stepped into, and how many of them deep the open one is: going
  // back leaves the deeper ones where they are, off to the side, so they slide
  // back out as they slid in.
  const [trail, setTrail] = useState<readonly string[]>(() => (route ? routeTo(route) : []));
  const [depth, setDepth] = useState(trail.length);
  // The selected row of each level, by depth; the search has its own.
  const [selections, setSelections] = useState<readonly number[]>(() => trail.map(() => 0).concat(0));
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(0);
  const alt = modifiers.includes("alt");

  const visible = (entry: Entry) => entry.when?.(context) ?? true;
  /** The rows of menu ID as it stands, Alt's stand-ins in place. */
  const childrenOf = (id: string): MenuRow[] =>
    (menus.get(id)?.children ?? [])
      .map((entry) => (alt && entry.alt && visible(entry.alt) ? entry.alt : entry))
      .filter(visible)
      .map((entry) => ({ entry, detail: "", deeper: false }));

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

  /** Everything under menu ID that matches QUERY: this menu's matches first, then the deeper ones. */
  const search = (id: string): MenuRow[] => {
    const current: { row: MenuRow; score: number }[] = [];
    const deeper: { row: MenuRow; score: number }[] = [];
    const visit = (menu: Entry) => {
      for (const child of menu.children ?? []) {
        if (!visible(child)) continue;
        const at = placed.get(child.id)!;
        if (matches(child, query)) {
          const row = { entry: child, detail: pathOf(child.id), deeper: menu.id !== id };
          (menu.id === id ? current : deeper).push({ row, score: scoreOf(child, at, query) });
        }
        if (child.alt && visible(child.alt) && matches(child.alt, query)) {
          const row = { entry: child.alt, detail: pathOf(child.alt.id), deeper: menu.id !== id };
          (menu.id === id ? current : deeper).push({ row, score: scoreOf(child.alt, placed.get(child.alt.id)!, query) });
        }
        if (child.children) visit(child);
      }
      // The applications are under Apps, at the top.
      if (menu.id === "root") {
        const at: Placed = { entry: menu, parent: "apps", depth: 1, order: 0 };
        for (const app of apps) {
          if (!matches(app, query)) continue;
          const row = { entry: app, detail: "Apps", deeper: id === "root" };
          (id === "root" ? deeper : current).push({ row, score: scoreOf(app, at, query) });
        }
      }
    };
    visit(menus.get(id)!);
    const order = (a: { row: MenuRow; score: number }, b: { row: MenuRow; score: number }) =>
      a.score - b.score || a.row.detail.localeCompare(b.row.detail);
    const here = current.sort(order).map((each) => ({ ...each.row, deeper: false }));
    const below = deeper.sort(order).map((each) => each.row);
    return [...here, ...below];
  };

  const appImages = useMemo(() => installed.flatMap((application) => application.image ?? []), [installed]);
  const levels = ["root", ...trail];
  const open = levels[depth]!;
  const searching = query.trim() !== "";
  const rows = searching ? search(open) : childrenOf(open);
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
  const inner = frame.width - 2 * m.pad;
  // Levels lie one over the other, each a short step to the side of the open
  // one: going in or back, one steps aside as it goes and the other arrives
  // once it has all but gone, so two levels are never read at once and nothing
  // travels far enough to be cut at the card's edge.
  const step = look.px(16);
  const arrive = tween(0.16, easeOut, { delay: handOver });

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
    // Into a submenu: from a search, by the way that leads to it.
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
    [backdrop, desk.layout, look, answers],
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
      <Box width={inner} height={list} flexShrink={0} clip transition={{ default: overlayMotion.resize }}>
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
              // A submenu first shown arrives like one come back to; the top level comes with the card.
              initial={at > 0 ? { opacity: 0, x: step } : undefined}
              // The level left is all but gone (look.motion.contentOut, 80 ms) by the time the next starts to show.
              transition={{ default: overlayMotion.resize, opacity: active ? arrive : look.motion.contentOut }}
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
