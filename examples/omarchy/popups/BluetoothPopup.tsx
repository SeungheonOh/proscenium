/**
 * Bluetooth, after Omarchy's Bluetooth panel: the radio's switch beside a
 * status that wanders through phrases while it is on; the CONNECTED devices,
 * then, in a list that scrolls, the PAIRED ones and those AVAILABLE nearby,
 * which it scans for for as long as it is open. A press connects, disconnects
 * or pairs; the ✕ at a remembered device's end, a right click, Delete or `x`
 * forgets it; `b` turns the radio on or off.
 */

import { useContext, useEffect, useState } from "react";
import { Box } from "proscenium";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import {
  connectDevice,
  disconnectDevice,
  forgetDevice,
  keepScanning,
  setBluetoothPower,
  useBluetooth,
  type BluetoothDevice,
} from "../system/bluetooth.js";
import type { Outcome } from "../system/exec.js";
import {
  ActionButton,
  faint,
  Note,
  PanelHeader,
  PanelList,
  PanelLive,
  PanelRow,
  PanelSwitch,
  SectionHeader,
  Separator,
  usePanelCursor,
  type CursorTarget,
  type PanelCursor,
} from "./parts.js";

const phrases = [
  "Untangling wires",
  "Streaming vikings",
  "Pairing mysteries",
  "Herding headsets",
  "Taming radios",
  "Summoning speakers",
  "Wrangling codecs",
  "Polishing packets",
];
/** How long each phrase stays. */
const phraseSeconds = 2.8;

const doing = { connecting: "Connecting…", pairing: "Connecting…", disconnecting: "Disconnecting…", forgetting: "Forgetting…" } as const;

type Section = "connected" | "paired" | "available";

/** A device's second line: what is under way, its battery, or that it is connected (Omarchy's statusText). */
function statusOf(device: BluetoothDevice, section: Section): string | undefined {
  if (device.busy) return doing[device.busy];
  if (device.failed) return device.failed;
  if (device.connected) return device.battery !== null ? `${device.battery}%` : section === "connected" ? undefined : "Connected";
  return undefined;
}

interface DeviceRowProps {
  device: BluetoothDevice;
  section: Section;
  cursor: PanelCursor;
  act: (device: BluetoothDevice, action: "toggle" | "forget") => void;
}

function DeviceRow({ device, section, cursor, act }: DeviceRowProps) {
  const look = useLook();
  const { color } = look;
  const [overForget, setOverForget] = useState(false);
  const lit = cursor.at === device.path;
  const forgettable = section !== "available" && device.busy === null;
  const status = statusOf(device, section);
  // Connected and busy devices are drawn in the text color; the rest a step dimmer.
  const ink = device.failed ? color.red : device.connected || device.busy ? color.text : faint(look, 1.5);
  return (
    <PanelRow
      icon={device.connected ? "bluetoothConnected" : "bluetooth"}
      iconSize={16}
      iconColor={ink}
      label={device.name}
      status={status}
      statusColor={ink}
      pending={device.busy !== null}
      height={rowHeight(look)}
      padX={look.space.xl}
      gap={look.space.xl}
      cursor={lit && !overForget}
      current={device.connected}
      disabled={device.busy !== null}
      onHover={() => cursor.set(device.path)}
      onPress={() => act(device, "toggle")}
      onSecondaryPress={() => (device.connected ? act(device, "toggle") : section === "paired" && act(device, "forget"))}
      trailing={
        forgettable && (lit || overForget) ? (
          <ActionButton
            icon="closeCircle"
            danger
            color={faint(look, 1.4)}
            cursor={overForget}
            onHover={(hovered) => {
              setOverForget(hovered);
              if (hovered) cursor.set(device.path);
            }}
            onPress={() => act(device, "forget")}
          />
        ) : undefined
      }
    />
  );
}

/** A device row's height: room for its name and a status under it, so a status coming never moves the rows. */
const rowHeight = (look: ReturnType<typeof useLook>) => look.px(40);

export function BluetoothPopup() {
  const look = useLook();
  const { notify } = useSession();
  // Kept, hidden, after it closes and before it first opens: it follows BlueZ and scans only while open.
  const live = useContext(PanelLive);
  const bluetooth = useBluetooth(live);
  const on = bluetooth.status === "on";
  const present = on || bluetooth.status === "off";
  const [phrase, setPhrase] = useState(0);

  // Scans for as long as it is open and the radio is on, as Omarchy's does.
  useEffect(() => {
    keepScanning(on && live);
    return () => keepScanning(false);
  }, [on, live]);
  useEffect(() => {
    if (!on || !live) return;
    const timer = setInterval(() => setPhrase((index) => index + 1), phraseSeconds * 1000);
    return () => clearInterval(timer);
  }, [on, live]);

  async function power(next: boolean) {
    const outcome = await setBluetoothPower(next);
    if (!outcome.ok) notify({ icon: "bluetooth", title: `Could not turn Bluetooth ${next ? "on" : "off"}`, body: outcome.error });
  }

  async function act(device: BluetoothDevice, action: "toggle" | "forget") {
    let outcome: Outcome;
    if (action === "forget") outcome = await forgetDevice(device);
    else outcome = await (device.connected ? disconnectDevice(device) : connectDevice(device));
    if (outcome.ok) return;
    const what = action === "forget" ? "forget" : device.connected ? "disconnect" : device.paired ? "connect to" : "pair with";
    notify({ icon: "bluetooth", title: `Could not ${what} ${device.name}`, body: outcome.error });
  }

  const connected = on ? bluetooth.devices.filter((device) => device.connected) : [];
  const paired = on ? bluetooth.devices.filter((device) => !device.connected) : [];
  const available = on ? bluetooth.nearby : [];
  const rows: [BluetoothDevice, Section][] = [
    ...connected.map((device): [BluetoothDevice, Section] => [device, "connected"]),
    ...paired.map((device): [BluetoothDevice, Section] => [device, "paired"]),
    ...available.map((device): [BluetoothDevice, Section] => [device, "available"]),
  ];

  const targets: CursorTarget[] = [
    ...(present ? [{ key: "header", activate: () => void power(!on) }] : []),
    ...rows.map(([device, section]) => ({
      key: device.path,
      activate: () => device.busy === null && void act(device, "toggle"),
      remove: section === "available" ? undefined : () => device.busy === null && void act(device, "forget"),
    })),
  ];
  const cursor = usePanelCursor(targets, (event) => {
    if (event.key !== "b" || !present) return false;
    void power(!on);
    return true;
  });

  // Paired and available devices share one list that scrolls, each section under its title.
  const height = rowHeight(look);
  const titleHeight = Math.round(look.type.caption * 1.3) + Math.ceil(look.type.caption * 0.15);
  const listed: { key: string; height: number; node: React.ReactNode }[] = [];
  for (const [section, devices, title] of [
    ["paired", paired, "Paired"],
    ["available", available, "Available"],
  ] as const) {
    if (devices.length === 0) continue;
    if (listed.length > 0) listed.push({ key: `rule-${section}`, height: 1 + look.space.md, node: <Box key={`rule-${section}`} paddingTop={look.space.md}><Separator /></Box> });
    listed.push({ key: `title-${section}`, height: titleHeight, node: <SectionHeader key={`title-${section}`} title={title} /> });
    for (const device of devices) {
      listed.push({ key: device.path, height, node: <DeviceRow key={device.path} device={device} section={section} cursor={cursor} act={act} /> });
    }
  }

  const status = !present ? "No adapter" : !on ? "Turned off" : phrases[phrase % phrases.length]!;
  const empty =
    bluetooth.status === "unavailable"
      ? "The Bluetooth service is not running."
      : bluetooth.status === "absent"
        ? "No Bluetooth adapter"
        : !on
          ? "Turn Bluetooth on to scan"
          : "Scanning for devices…";
  return (
    <Box flexDirection="column" gap={look.space.xxxl}>
      <PanelHeader
        icon={!on ? "bluetoothOff" : connected.length > 0 ? "bluetoothConnected" : "bluetooth"}
        iconOff={!on}
        title="Bluetooth"
        status={bluetooth.ready ? status : ""}
        statusKey={on ? phrase : status}
        trailing={
          present ? (
            <PanelSwitch value={on} onChange={(next) => void power(next)} cursor={cursor.keyboard && cursor.at === "header"} onHover={() => cursor.set("header")} />
          ) : undefined
        }
      />
      <Separator />
      {connected.length > 0 && (
        <Box flexDirection="column" flexShrink={0} gap={look.space.sm}>
          <Box paddingBottom={look.space.md}>
            <SectionHeader title="Connected" />
          </Box>
          {connected.map((device) => (
            <DeviceRow key={device.path} device={device} section="connected" cursor={cursor} act={act} />
          ))}
        </Box>
      )}
      {connected.length > 0 && listed.length > 0 && <Separator />}
      {listed.length > 0 && (
        <PanelList items={listed} gap={look.space.sm} maxHeight={look.px(400)} cursor={cursor.at} keys={cursor.keyboard}>
          {listed.map((item) => item.node)}
        </PanelList>
      )}
      {connected.length === 0 && listed.length === 0 && bluetooth.ready && <Note>{empty}</Note>}
    </Box>
  );
}
