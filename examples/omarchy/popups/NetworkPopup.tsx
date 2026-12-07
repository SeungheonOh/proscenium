/**
 * The network, after Omarchy's network panel: what the machine is on in the
 * header (its name with the band or the wire's speed, a status that wanders
 * through phrases while connected, the Wi-Fi switch); how it is doing (ping,
 * loss, traffic) and its IP address and gateway, either of which a press
 * copies; then the networks in reach, the KNOWN ones first and the OTHER ones
 * after, in a list that scrolls. A press joins a network, or leaves the one in
 * use; a secured one not yet known asks for its password in place; the ✕ at
 * a known one's end, Delete or `x` forgets it; `w` turns Wi-Fi on or off.
 */

import { useContext, useEffect, useState } from "react";
import { Box, launch, useClipboard } from "proscenium";
import { Pressable, TextField } from "proscenium/ui";
import { Expand } from "../Reveal.js";
import { useEscape } from "../launcher/Overlay.js";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import { useRotatingPhrase } from "../system/store.js";
import {
  connectWifi,
  disconnectWifi,
  forgetWifi,
  setDnsProvider,
  setWifiBand,
  setWifiEnabled,
  signalLevel,
  useDnsProvider,
  useNetwork,
  useTraffic,
  useWifiBand,
  useWifiList,
  type AccessPoint,
  type Traffic,
  type WifiList,
} from "../system/network.js";
import { controlPaint, Divider, Icon, innerRadius, Label, type GlyphName } from "../ui.js";
import {
  ActionButton,
  Caps,
  faint,
  InfoPair,
  Note,
  PanelHeader,
  PanelList,
  PanelLive,
  PanelRow,
  PanelSwitch,
  SectionHeader,
  usePanelCursor,
  type CursorTarget,
  type PanelCursor,
} from "./parts.js";

const phrases = ["Wiring bits", "Handling packets", "Sorting frames", "Hauling bytes", "Routing crumbs", "Counting collisions", "Bending light"];
const phraseSeconds = 2.8;

const wifiIcons: readonly GlyphName[] = ["wifi0", "wifi1", "wifi2", "wifi3", "wifi4"];

/** Where the browser is sent to sign in to a captive portal: plain HTTP, so the portal can redirect it (Omarchy's). */
const portalCheck = "http://ping.omacom.io/nm-check.txt";

function bytes(value: number | null): string {
  if (value === null) return "--";
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
}

const rate = (value: number | null) => (value === null ? "--" : `${bytes(value)}/s`);

/** The line under a network's name: what is under way for it, or that it is the one in use. */
function statusOf(point: AccessPoint, list: WifiList, portal: boolean): string | undefined {
  if (list.busy?.ssid === point.ssid) return { connect: "Connecting…", disconnect: "Disconnecting…", forget: "Forgetting…" }[list.busy.doing];
  if (list.failed?.ssid === point.ssid) return list.failed.reason;
  if (point.active) return portal ? "Sign-in required" : "Connected";
  return undefined;
}

/** A dot for each character typed: what a password shows as unless it is revealed. */
const mask = "•";

/**
 * The password after an edit to its masked text: what was typed is whatever in
 * SHOWN is not a dot, put between the dots that remain before and after it.
 */
function unmasked(password: string, shown: string): string {
  let before = 0;
  while (before < shown.length && before < password.length && shown[before] === mask) before++;
  let after = 0;
  while (after < shown.length - before && after < password.length - before && shown[shown.length - 1 - after] === mask) after++;
  return password.slice(0, before) + shown.slice(before, shown.length - after) + password.slice(password.length - after);
}

/** How tall the password's line is under its row, with the room above and below it. */
const promptHeight = (look: ReturnType<typeof useLook>) => look.size.control + look.size.rowGap + look.space.sm;

/** The password of a network joined for the first time, under its row: Return or ✓ joins, ✕ puts it away. */
function Password({ wrong: refused, onJoin, onCancel }: { wrong: boolean; onJoin: (password: string) => void; onCancel: () => void }) {
  const look = useLook();
  const { color } = look;
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  // Asked again after a password was refused: the field says so until something is typed.
  const [wrong, setWrong] = useState(refused);
  // Escape puts the prompt away and keeps the panel, as Omarchy's field does.
  useEscape(() => {
    onCancel();
    return true;
  });
  // WPA passwords are 8 characters at least.
  const valid = password.length >= 8;
  return (
    <Box
      height={promptHeight(look)}
      flexDirection="row"
      alignItems="center"
      flexShrink={0}
      gap={look.space.xxs}
      paddingX={look.space.xl}
      paddingTop={look.space.sm}
      paddingBottom={look.size.rowGap}
    >
      <Box flexGrow={1} flexShrink={1} flexBasis={0} marginRight={look.space.md}>
        <TextField
          value={revealed ? password : mask.repeat(password.length)}
          onChangeText={(text) => {
            setWrong(false);
            setPassword(revealed ? text : unmasked(password, text));
          }}
          onSubmit={() => valid && onJoin(password)}
          placeholder={wrong ? "Wrong password, try again" : "Passphrase"}
          autoFocus
          width="100%"
          style={({ focused }) => ({
            height: look.size.control,
            paddingX: look.size.controlGap,
            paddingY: Math.floor((look.size.control - Math.round(look.type.body * 1.5)) / 2),
            radius: innerRadius(look),
            fill: color.fill,
            border: { width: 1, color: wrong ? color.urgent : focused ? color.lineHover : color.line },
          })}
          textStyle={{ color: color.text }}
          // Clear of the caret, which stands on the first letter's place (as the search line's placeholder).
          placeholderStyle={{ color: wrong ? color.urgent : faint(look, 1.5), marginLeft: 2 + look.space.sm }}
        />
      </Box>
      <ActionButton icon={revealed ? "eyeOff" : "eye"} onPress={() => setRevealed(!revealed)} />
      <ActionButton icon="check" disabled={!valid} onPress={() => onJoin(password)} />
      <ActionButton icon="close" iconSize={11} onPress={onCancel} />
    </Box>
  );
}

interface NetworkRowProps {
  point: AccessPoint;
  list: WifiList;
  portal: boolean;
  cursor: PanelCursor;
  asking: boolean;
  onPress: () => void;
  onForget: () => void;
  onJoin: (password: string) => void;
  onCancel: () => void;
}

function NetworkRow({ point, list, portal, cursor, asking, onPress, onForget, onJoin, onCancel }: NetworkRowProps) {
  const look = useLook();
  const { color } = look;
  const [overForget, setOverForget] = useState(false);
  const lit = cursor.at === point.ssid;
  const busy = list.busy?.ssid === point.ssid;
  const failed = list.failed?.ssid === point.ssid;
  const status = asking ? undefined : statusOf(point, list, portal);
  const ink = failed || (point.active && portal) ? color.red : point.active || busy ? color.text : faint(look, 1.5);
  const forgettable = point.known && list.busy === null;
  // A lock says the network wants a password; on a known one the pointer turns it into Forget.
  const showForget = forgettable && (lit || overForget);
  const end: GlyphName | null = showForget ? "closeCircle" : point.secured ? "lock" : null;
  return (
    // The password's line opens and closes in step with the rows below making room or closing up, cut at its edge, so a
    // prompt on its way out is covered rather than overlapped.
    <Box flexDirection="column" flexShrink={0} clip transition={{ height: look.motion.resize }}>
      <PanelRow
        icon={point.active && portal ? "wifiLimited" : wifiIcons[signalLevel(point.signal)]!}
        iconColor={ink}
        label={point.ssid || "Hidden"}
        status={status}
        statusColor={ink}
        pending={busy}
        height={rowHeight(look)}
        padX={look.space.xl}
        gap={look.space.xl}
        cursor={lit && !overForget}
        current={point.active}
        disabled={list.busy !== null && !busy}
        onHover={() => cursor.set(point.ssid)}
        onPress={asking || busy ? undefined : onPress}
        trailing={
          end && (
            <Box width={look.px(23)} alignItems="center" flexShrink={0}>
              {showForget ? (
                <ActionButton
                  icon="closeCircle"
                  danger
                  iconSize={13}
                  color={color.red}
                  cursor={overForget}
                  onHover={(hovered) => {
                    setOverForget(hovered);
                    if (hovered) cursor.set(point.ssid);
                  }}
                  onPress={onForget}
                />
              ) : (
                <Icon icon="lock" size={12} color={faint(look, 1.4)} />
              )}
            </Box>
          )
        }
      />
      <Expand open={asking} axis="y" size={promptHeight(look)} motion={look.motion.resize}>
        <Password wrong={list.failed?.ssid === point.ssid && list.failed.reason === "Wrong password"} onJoin={onJoin} onCancel={onCancel} />
      </Expand>
    </Box>
  );
}

/** Crisp equal-width choice pill for Wi-Fi band and DNS provider rows. */
function PillButton({
  label,
  active,
  selected = false,
  cursor,
  disabled = false,
  onHover,
  onPress,
}: {
  label: string;
  active: boolean;
  selected?: boolean;
  cursor: boolean;
  disabled?: boolean;
  onHover: () => void;
  onPress: () => void;
}) {
  const look = useLook();
  const live = useContext(PanelLive);
  return (
    <Pressable
      onPress={live && !disabled ? onPress : undefined}
      onHoverChange={(hovered) => hovered && live && onHover()}
      disabled={!live || disabled}
      focusable={false}
      style={({ hovered, pressed }) => {
        const paint = controlPaint(look, { hovered: hovered || cursor, pressed, active });
        return {
          flexGrow: 1,
          flexBasis: 0,
          minWidth: 0,
          height: look.size.control,
          alignItems: "center",
          justifyContent: "center",
          paddingX: look.space.sm,
          radius: innerRadius(look),
          fill: paint.fill,
          border: { width: 1, color: paint.border },
          opacity: disabled ? 0.55 : 1,
          cursor: disabled ? "default" : "pointer",
          transition: { default: look.motion.control },
        };
      }}
    >
      <Label role="small" weight={active || selected ? 700 : 400} color={active ? look.color.accent : look.color.text}>
        {label}
      </Label>
    </Pressable>
  );
}

const rowHeight = (look: ReturnType<typeof useLook>) => look.px(40);

/** Ping, loss, traffic, address and gateway, two pairs a line (Omarchy's details grid). */
function Details({ traffic, address, gateway }: { traffic: Traffic; address: string | null; gateway: string | null }) {
  const look = useLook();
  const { copy } = useClipboard();
  const { notify } = useSession();
  const lossy = traffic.loss !== null && traffic.loss > 0;
  const copyable = (label: string, value: string | null) => (value ? () => {
    copy(value);
    notify({ icon: "copy", title: `${label} copied`, body: value });
  } : undefined);
  const lines: [string, string, string?, (() => void)?][][] = [
    [
      ["Ping", traffic.ping === null ? (traffic.loss === null ? "--" : "Timeout") : `${traffic.ping} ms`, lossy ? look.color.red : undefined],
      ["Packet Loss", traffic.loss === null ? "--" : `${Math.round(traffic.loss * 100)}%`, lossy ? look.color.red : undefined],
    ],
    [
      ["Receiving", rate(traffic.receiving)],
      ["Sending", rate(traffic.sending)],
    ],
    [
      ["Downloaded", bytes(traffic.received)],
      ["Uploaded", bytes(traffic.sent)],
    ],
    [
      ["IP Address", address ?? "--", undefined, copyable("IP address", address)],
      ["Gateway", gateway ?? "--", undefined, copyable("Gateway", gateway)],
    ],
  ];
  return (
    <Box flexDirection="column" flexShrink={0} gap={look.size.labelGap}>
      {lines.map((line) => (
        <Box key={line[0]![0]} flexDirection="row" gap={look.px(20)} flexShrink={0}>
          {line.map(([label, value, tone, onPress]) => (
            <InfoPair key={label} label={label} value={value} valueColor={tone} onPress={onPress} half />
          ))}
        </Box>
      ))}
    </Box>
  );
}

export function NetworkPopup() {
  const look = useLook();
  const { color } = look;
  const { open, notify, close, output } = useSession();
  const live = useContext(PanelLive);
  const network = useNetwork();
  const adapter = network.wifi;
  const link = network.links[0] ?? null;
  const portal = network.connectivity === "portal";
  const restricted = link !== null && (portal || network.connectivity === "limited");
  // Kept, hidden, after it closes: it pings and scans only while open.
  const traffic = useTraffic(live ? (link?.device ?? null) : null);
  const activePhrase = useRotatingPhrase(phrases, Boolean(link) && live, phraseSeconds * 1000);
  // The network whose password is being asked for, by name.
  const [asking, setAsking] = useState<string | null>(null);
  // A password half typed is put away when the panel closes.
  useEffect(() => {
    if (!live) setAsking(null);
  }, [live]);

  async function wifi(on: boolean) {
    const outcome = await setWifiEnabled(on);
    if (!outcome.ok) notify({ icon: "wifiOff", title: `Could not turn Wi-Fi ${on ? "on" : "off"}`, body: outcome.error });
  }

  const listed = Boolean(adapter?.enabled);
  const list = useWifiListWhile(listed, live);
  const networks = listed ? list.networks : [];

  const band = useWifiBand(live, link?.kind === "wifi");
  const dns = useDnsProvider(live);

  const activeAp = networks.find((point) => point.active) ?? null;
  const canShareQr = link?.kind === "wifi" && !activeAp?.enterprise;
  const canSpeedTest = link !== null;
  const showBand = (link?.kind === "wifi" || band.busy) && (band.available.length > 1 || band.selected !== "auto");
  const bandPinned = band.selected !== "auto";

  function openQr() {
    if (!canShareQr || !link) return;
    open({ kind: "wifiqr", iface: link.device, ssid: link.name });
  }

  function openSpeedTest() {
    if (!canSpeedTest || !link) return;
    open({ kind: "speedtest", connection: link.kind === "wifi" ? (link.name || "Wi-Fi") : "Ethernet" });
  }

  function toggleBandAuto() {
    if (band.busy) return;
    if (bandPinned) void setWifiBand("auto");
    else if (band.band) void setWifiBand(band.band);
    else if (band.available[0]) void setWifiBand(band.available[0]);
  }

  async function join(point: AccessPoint, password?: string) {
    setAsking(null);
    const outcome = await connectWifi(point, password);
    if (!outcome.ok) {
      notify({ icon: "wifiOff", title: `Could not join ${point.ssid}`, body: outcome.error });
      // A wrong password asks again, as Omarchy's prompt reopens.
      if (point.secured && !point.known) setAsking(point.ssid);
    }
  }
  function press(point: AccessPoint) {
    if (point.active) void disconnectWifi(point);
    else if (point.known || !point.secured) void join(point);
    // A network that wants a login the shell cannot ask for (802.1X) is left to the system's tools.
    else if (point.enterprise) notify({ icon: "wifiOff", title: `${point.ssid} needs a sign-in`, body: "Join enterprise networks with nmtui." });
    else setAsking(asking === point.ssid ? null : point.ssid);
  }

  const targets: CursorTarget[] = [
    ...(canShareQr ? [{ key: "header:qr", row: "header", activate: openQr }] : []),
    ...(canSpeedTest ? [{ key: "header:speed", row: "header", activate: openSpeedTest }] : []),
    ...(adapter ? [{ key: "header", row: "header", activate: () => void wifi(!adapter.enabled) }] : []),
    ...(portal ? [{ key: "portal", activate: () => signIn() }] : []),
    ...(showBand ? [{ key: "band:auto", activate: toggleBandAuto }] : []),
    ...(showBand && bandPinned
      ? band.available.map((choice) => ({
          key: `band:${choice}`,
          row: "band",
          activate: () => void setWifiBand(choice),
        }))
      : []),
    ...(network.managed
      ? dns.providers.map((provider) => ({
          key: `dns:${provider}`,
          row: "dns",
          activate: () => {
            void setDnsProvider(provider);
            if (provider === "Custom") close();
          },
        }))
      : []),
    ...networks.map((point) => ({
      key: point.ssid,
      activate: () => list.busy === null && asking !== point.ssid && press(point),
      remove: point.known ? () => list.busy === null && void forgetWifi(point) : undefined,
    })),
  ];
  const cursor = usePanelCursor(targets, (event) => {
    if (event.key === "q" && canShareQr) {
      openQr();
      return true;
    }
    if (event.key !== "w" || !adapter) return false;
    void wifi(!adapter.enabled);
    return true;
  });

  function signIn() {
    launch(["omarchy-network-captive-portal", portalCheck]);
    close();
  }

  const name = link ? (link.kind === "ethernet" ? "Ethernet" : link.name || "Wi-Fi") : network.managed ? "Disconnected" : "No connection";
  const title = link?.detail ? `${name} (${link.detail})` : name;
  const status = !network.ready
    ? ""
    : !network.managed
      ? "NetworkManager is not running"
      : list.busy?.doing === "connect"
        ? "Connecting…"
        : restricted
          ? portal
            ? ""
            : "Limited internet access"
          : link
            ? activePhrase
            : "Not connected";
  const icon: GlyphName = link
    ? link.kind === "ethernet"
      ? restricted
        ? "ethernetLimited"
        : "ethernet"
      : restricted
        ? "wifiLimited"
        : wifiIcons[adapter?.level ?? 0]!
    : "wifiDisconnected";

  // Known networks, then the others, each under its title, in one list that scrolls.
  const items: { key: string; height: number; node: React.ReactNode }[] = [];
  const titleHeight = Math.round(look.type.caption * 1.3) + Math.ceil(look.type.caption * 0.15);
  for (const [known, title] of [
    [true, "Known networks"],
    [false, "Other networks"],
  ] as const) {
    const group = networks.filter((point) => point.known === known);
    if (group.length === 0) continue;
    const top = items.length > 0 ? look.space.lg : 0;
    items.push({
      key: `title-${known}`,
      height: titleHeight + top,
      node: (
        <Box key={`title-${known}`} paddingTop={top}>
          <SectionHeader title={title} />
        </Box>
      ),
    });
    for (const point of group) {
      const openPrompt = asking === point.ssid;
      items.push({
        key: point.ssid,
        height: rowHeight(look) + (openPrompt ? promptHeight(look) : 0),
        node: (
          <NetworkRow
            key={point.ssid}
            point={point}
            list={list}
            portal={portal}
            cursor={cursor}
            asking={openPrompt && live}
            onPress={() => press(point)}
            onForget={() => void forgetWifi(point)}
            onJoin={(password) => void join(point, password)}
            onCancel={() => setAsking(null)}
          />
        ),
      });
    }
  }

  const bandTitle = !bandPinned && band.band ? `Wi-Fi band (${band.band} GHz)` : "Wi-Fi band";
  const listMaxHeight = Math.min(look.px(210), Math.max(look.px(110), output.height - look.px(440)));

  return (
    <Box flexDirection="column" gap={look.space.xl}>
      <PanelHeader
        icon={icon}
        iconOff={!network.managed}
        iconTone={restricted ? color.red : undefined}
        title={title}
        status={status}
        statusTone={restricted ? color.red : undefined}
        statusKey={link && !restricted ? activePhrase : status}
        trailing={
          canShareQr || canSpeedTest || adapter ? (
            <>
              {canShareQr && (
                <ActionButton
                  icon="qrcode"
                  iconSize={16}
                  cursor={cursor.at === "header:qr"}
                  onHover={(hovered) => hovered && cursor.set("header:qr")}
                  onPress={openQr}
                />
              )}
              {canSpeedTest && (
                <ActionButton
                  icon="speedometer"
                  iconSize={16}
                  cursor={cursor.at === "header:speed"}
                  onHover={(hovered) => hovered && cursor.set("header:speed")}
                  onPress={openSpeedTest}
                />
              )}
              {adapter && (
                <PanelSwitch value={adapter.enabled} onChange={(on) => void wifi(on)} cursor={cursor.keyboard && cursor.at === "header"} onHover={() => cursor.set("header")} />
              )}
            </>
          ) : undefined
        }
      />
      {portal && <PortalButton cursor={cursor.at === "portal"} onHover={() => cursor.set("portal")} onPress={signIn} />}
      {link && <Details traffic={traffic} address={link.address} gateway={link.gateway} />}
      {showBand && (
        <>
          <Divider margin={look.space.xs} />
          <Box flexDirection="column" flexShrink={0}>
            <Box flexDirection="row" alignItems="center" justifyContent="space-between" flexShrink={0}>
              <SectionHeader title={bandTitle} />
              <Box flexDirection="row" alignItems="center" gap={look.space.md} flexShrink={0}>
                <Caps>Automatic</Caps>
                <PanelSwitch
                  value={!bandPinned}
                  onChange={toggleBandAuto}
                  cursor={cursor.keyboard && cursor.at === "band:auto"}
                  onHover={() => cursor.set("band:auto")}
                />
              </Box>
            </Box>
            <Expand open={bandPinned} axis="y" size={look.size.control + look.space.md} motion={look.motion.resize}>
              <Box width="100%" flexDirection="row" gap={look.space.md} paddingTop={look.space.md}>
                {band.available.map((choice) => (
                  <PillButton
                    key={choice}
                    label={`${choice} GHz`}
                    active={band.band === choice}
                    selected={band.selected === choice}
                    cursor={cursor.at === `band:${choice}`}
                    disabled={band.busy}
                    onHover={() => cursor.set(`band:${choice}`)}
                    onPress={() => void setWifiBand(choice)}
                  />
                ))}
              </Box>
            </Expand>
          </Box>
        </>
      )}
      {network.managed && (
        <>
          <Divider margin={look.space.xs} />
          <Box flexDirection="column" flexShrink={0} gap={look.space.md}>
            <SectionHeader title="DNS provider" />
            <Box flexDirection="row" gap={look.space.md} flexShrink={0}>
              {dns.providers.map((provider) => (
                <PillButton
                  key={provider}
                  label={provider}
                  active={dns.provider === provider}
                  cursor={cursor.at === `dns:${provider}`}
                  disabled={dns.busy}
                  onHover={() => cursor.set(`dns:${provider}`)}
                  onPress={() => {
                    void setDnsProvider(provider);
                    if (provider === "Custom") close();
                  }}
                />
              ))}
            </Box>
          </Box>
        </>
      )}
      {adapter && <Divider margin={look.space.xs} />}
      {adapter && !adapter.enabled && <Note>Wi-Fi is off.</Note>}
      {listed && list.scanning && <SectionHeader title="Scanning Wi-Fi…" />}
      {listed && items.length > 0 && (
        <PanelList items={items} gap={look.space.sm} maxHeight={listMaxHeight} cursor={cursor.at} keys={cursor.keyboard}>
          {items.map((item) => item.node)}
        </PanelList>
      )}
      {listed && list.ready && !list.scanning && items.length === 0 && <Note>No networks in reach.</Note>}
      {!adapter && network.managed && !link && <Note>Plug in a network cable to connect.</Note>}
    </Box>
  );
}

/** The Wi-Fi networks in reach, read only while Wi-Fi is on: a list read with it off would only say so. */
function useWifiListWhile(on: boolean, active: boolean): WifiList {
  const list = useWifiList(active);
  return on ? list : { ...list, scanning: false };
}

/** The way to sign in to a captive portal: a full-width red button (Omarchy's "Sign into network"). */
function PortalButton({ cursor, onHover, onPress }: { cursor: boolean; onHover: () => void; onPress: () => void }) {
  const look = useLook();
  const { color } = look;
  return (
    <PanelRow
      icon="web"
      iconColor={color.red}
      label="Sign into network"
      height={look.size.control + 2 * look.space.xl - look.space.lg}
      padX={look.size.controlPadX}
      gap={look.space.md}
      cursor={cursor}
      current
      onHover={onHover}
      onPress={onPress}
    />
  );
}
