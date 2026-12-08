import { launch } from "proscenium";
import { quit } from "../../lib/system/session.js";
import type { Backdrop } from "../Bar.js";
import { captureQr, captureText, pickColor, recordWithAudio, stopRecording } from "../Capture.js";
import { pickBackground } from "../backgrounds.js";
import type { Confirm } from "../Confirm.js";
import { idleWorks, setStayAwake, stayingAwake } from "../Idle.js";
import { hasAbout, showAbout, takeScreenshot } from "../launcher/actions.js";
import type { DeskActions } from "../launcher/desk.js";
import { answer, hasCommand, holds, omarchyPath, openWebApp, run, runInTerminal } from "../launcher/omarchy.js";
import type { Application } from "../Launcher.js";
import { layoutInfo, type Layout } from "../layouts.js";
import { lockSession } from "../Lock.js";
import type { SessionValue } from "../session.js";
import type { Look } from "../style.js";
import { openVoice } from "../system/voice.js";
import { glyph } from "../ui.js";

/** What an entry's actions and conditions are given. */
export interface MenuContext {
  session: SessionValue;
  look: Look;
  desk: DeskActions;
  confirm: Confirm;
  /** The bar's backdrop (Bar.tsx), as Menu Bar > Bar Background sets it. */
  backdrop: Backdrop;
  setBackdrop: (backdrop: Backdrop) => void;
  recording: boolean;
}

export interface Entry {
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
  run?: (context: MenuContext) => void;
  /** Whether it shows. */
  when?: (context: MenuContext) => boolean;
  /** Whether it is the one of its menu in effect: a " ✓" after its label. */
  checked?: (context: MenuContext) => boolean;
  /** What shows in its place while Alt is held. */
  alt?: Entry;
  /** The menu's card is 520 wide, for its long labels. */
  wide?: boolean;
  /** An installed application, found by a search from the top. */
  application?: Application;
}

const markFont = "omarchy";

/** Shell conditions queried lazily when the menu opens. */
export const conditions = new Set<string>();

function shell(command: string, guess = false): () => boolean {
  conditions.add(command);
  return () => holds(command, guess);
}

function says(command: string, text: string): () => boolean {
  conditions.add(command);
  return () => answer(command) === text;
}

const withOmarchy = () => omarchyPath !== null;

const then =
  (action: (context: MenuContext) => void) =>
  (context: MenuContext): void => {
    context.session.close();
    action(context);
  };

const asking =
  (message: string, confirm: string, action: (context: MenuContext) => void) =>
  (context: MenuContext): void =>
    context.confirm.ask({ message, confirm, run: () => then(action)(context) });

const terminal =
  (command: string, title: string) =>
  ({ session }: MenuContext): void =>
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

/** Static menu tree mirroring Omarchy 4.0's menu entries applicable to Proscenium. */
export const root: Entry = {
  id: "root",
  label: "Go",
  icon: "",
  children: [
    {
      id: "apps",
      label: "Apps",
      icon: glyph.apps,
      aliases: ["app", "applications"],
      run: (context) => context.session.open({ kind: "launcher", mode: "apps" }),
    },
    {
      id: "voice",
      label: "Voice Assistant",
      icon: glyph.microphone,
      aliases: ["voice", "gemini", "assistant", "ai", "speak", "talk"],
      description: "Live voice assistant with reactive shader and computer control",
      run: then(() => openVoice()),
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: glyph.palette,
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
          id: "appearance.displays",
          label: "Displays",
          icon: glyph.monitor,
          aliases: ["display", "displays", "monitor", "monitors", "screen", "resolution", "hdmi", "external", "mirror", "extend", "layout"],
          description: "Arrange displays, resolution, refresh rate, scale, rotation, and mirror mode",
          run: (context) => context.session.open({ kind: "displays" }),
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
          children: (["dwindle", "master", "floating", "scroll"] as const).map((id) =>
            layoutEntry(id, id === "scroll" ? "scrolling" : id, layoutInfo[id].menuLabel, layoutInfo[id].glyph),
          ),
        },
      ],
    },
    {
      id: "trigger",
      label: "Trigger",
      icon: glyph.rocket,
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
              icon: glyph.bellOff,
              when: ({ session }) => session.quiet,
              run: ({ session }) => session.setQuiet(false),
            },
            {
              id: "trigger.toggle.notifications-off",
              label: "Silence Notifications",
              icon: glyph.bellOff,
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
            { id: "trigger.capture.text", label: "Text", icon: glyph.textScan, run: ({ session }) => captureText(session) },
            { id: "trigger.capture.qr", label: "QR Code", icon: glyph.qrcode, run: ({ session }) => captureQr(session) },
            { id: "trigger.capture.color", label: "Color", icon: glyph.eyedropper, run: ({ session }) => pickColor(session) },
          ],
        },
        {
          id: "trigger.draw",
          label: "Draw on the Canvas",
          icon: glyph.pencil,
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
            { id: "setup.network.hostname", label: "Hostname", icon: glyph.laptop, run: terminal("omarchy-setup-hostname", "Hostname") },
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
        { id: "update.omarchy", label: "Omarchy", icon: glyph.omarchy, iconFont: markFont, run: terminal("omarchy-update", "Update") },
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
            restartEntry("bluetooth", "Bluetooth", glyph.bluetooth),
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
          icon: glyph.logout,
          run: asking("Log out? Open applications will close.", "Logout", () => quit()),
        },
        {
          id: "system.reboot",
          label: "Reboot",
          icon: glyph.restart,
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
          icon: glyph.power,
          run: asking("Shut down the computer?", "Shutdown", () => launch(["systemctl", "poweroff"])),
        },
      ],
    },
  ],
};

/** Every entry by id, with its parent, depth under the top, and sibling order. */
export interface Placed {
  entry: Entry;
  parent: string;
  depth: number;
  order: number;
}

export const placed = new Map<string, Placed>();
(function place(entry: Entry, depth: number) {
  (entry.children ?? []).forEach((child, order) => {
    placed.set(child.id, { entry: child, parent: entry.id, depth, order });
    if (child.alt) placed.set(child.alt.id, { entry: child.alt, parent: entry.id, depth, order });
    place(child, depth + 1);
  });
})(root, 0);

/** Every submenu entry keyed by id. */
export const menus = new Map<string, Entry>([
  ["root", root],
  ...[...placed].filter(([, at]) => at.entry.children).map(([id, at]) => [id, at.entry] as const),
]);

/** The submenus from the top down to ID, for opening the menu at a route. */
export function routeTo(id: string): string[] {
  const way: string[] = [];
  for (let at = placed.get(id); at && menus.has(at.entry.id); at = placed.get(at.parent)) way.unshift(at.entry.id);
  return way;
}
