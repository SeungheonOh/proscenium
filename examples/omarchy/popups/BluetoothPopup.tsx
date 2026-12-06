/**
 * Bluetooth: the radio's switch, the paired devices (a press connects or
 * disconnects), and a scan for new ones (a press pairs, trusts and connects).
 */

import { useEffect } from "react";
import { Box } from "proscenium";
import { ScrollView } from "proscenium/ui";
import { useSession } from "../session.js";
import { useLook } from "../style.js";
import {
  connectDevice,
  disconnectDevice,
  setBluetoothPower,
  setBluetoothScan,
  useBluetooth,
  type BluetoothDevice,
  type DeviceKind,
} from "../system/bluetooth.js";
import { Button, Divider, SectionLabel, Toggle, type GlyphName } from "../ui.js";
import { Note, PopupCard, PopupRow, PopupTitle, usePopupKeys } from "./parts.js";

const kindIcons: Record<DeviceKind, GlyphName> = {
  headphones: "headphones",
  speaker: "speaker",
  keyboard: "keyboard",
  mouse: "mouse",
  gamepad: "gamepad",
  phone: "cellphone",
  tablet: "tablet",
  computer: "laptop",
  display: "monitor",
  other: "bluetooth",
};

const doing = { connecting: "Connecting…", disconnecting: "Disconnecting…", pairing: "Pairing…" } as const;

/** Rows a list shows before it scrolls. */
const listRows = 6;

function DeviceRow({ device }: { device: BluetoothDevice }) {
  const { notify } = useSession();
  async function press() {
    const outcome = await (device.connected ? disconnectDevice(device) : connectDevice(device));
    if (!outcome.ok) {
      const what = device.connected ? "disconnect" : device.paired ? "connect to" : "pair with";
      notify({ icon: "bluetooth", title: `Could not ${what} ${device.name}`, body: outcome.error });
    }
  }
  const state = device.connected ? (device.battery === null ? "Connected" : `Connected · ${device.battery}%`) : undefined;
  return (
    <PopupRow
      icon={kindIcons[device.kind]}
      label={device.name}
      detail={state}
      pending={device.busy ? doing[device.busy] : undefined}
      selected={device.connected}
      disabled={device.busy !== null}
      onPress={press}
    />
  );
}

function DeviceList({ devices }: { devices: BluetoothDevice[] }) {
  const look = useLook();
  return (
    <ScrollView height={Math.min(devices.length, listRows) * look.size.row} flexShrink={0}>
      {devices.map((device) => (
        <DeviceRow key={device.path} device={device} />
      ))}
    </ScrollView>
  );
}

export function BluetoothPopup({ anchor }: { anchor: number }) {
  const look = useLook();
  const { notify } = useSession();
  const bluetooth = useBluetooth();
  const on = bluetooth.status === "on";
  const present = on || bluetooth.status === "off";

  // A scan this popup started ends with it.
  useEffect(() => () => setBluetoothScan(false), []);

  async function power(next: boolean) {
    const outcome = await setBluetoothPower(next);
    if (!outcome.ok) notify({ icon: "bluetooth", title: `Could not turn Bluetooth ${next ? "on" : "off"}`, body: outcome.error });
  }

  usePopupKeys((event) => {
    if (!event.pressed || !on || event.key !== "s") return false;
    setBluetoothScan(!bluetooth.scanning);
    return true;
  });

  if (!bluetooth.ready) return null;
  return (
    <PopupCard anchor={anchor}>
      <PopupTitle title="Bluetooth" trailing={present ? <Toggle value={on} onChange={power} /> : undefined} />
      {bluetooth.status === "unavailable" && <Note>The Bluetooth service is not running.</Note>}
      {bluetooth.status === "absent" && <Note>This machine has no Bluetooth adapter.</Note>}
      {bluetooth.status === "off" && <Note>Bluetooth is off.</Note>}
      {on && (
        <>
          <Divider margin={look.space.md} />
          <SectionLabel>Devices</SectionLabel>
          {bluetooth.devices.length > 0 ? <DeviceList devices={bluetooth.devices} /> : <Note>No paired devices.</Note>}
          {(bluetooth.scanning || bluetooth.nearby.length > 0) && (
            <Box flexDirection="column" marginTop={look.space.lg}>
              <SectionLabel>Nearby</SectionLabel>
              {bluetooth.nearby.length > 0 ? <DeviceList devices={bluetooth.nearby} /> : <Note>Looking for devices…</Note>}
            </Box>
          )}
          <Box flexDirection="row" marginTop={look.space.lg}>
            <Button
              icon="radar"
              label={bluetooth.scanning ? "Stop scanning" : "Scan for devices"}
              active={bluetooth.scanning}
              flexGrow={1}
              onPress={() => setBluetoothScan(!bluetooth.scanning)}
            />
          </Box>
        </>
      )}
    </PopupCard>
  );
}
