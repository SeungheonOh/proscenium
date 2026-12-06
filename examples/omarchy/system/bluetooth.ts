/**
 * Bluetooth, from BlueZ over the system bus: the adapter, the devices it knows
 * and the ones a scan finds. State is read whole (ObjectManager) whenever
 * bluetoothd signals a change, so nothing polls; actions are BlueZ's own calls,
 * and a scan is a bluetoothctl kept running, since BlueZ scans only while the
 * client that asked stays connected.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { useSyncExternalStore } from "react";
import { follow } from "../../lib/system/source.js";
import { call, type Outcome } from "./exec.js";
import { keptSource } from "./kept.js";

export type DeviceKind =
  | "headphones"
  | "speaker"
  | "keyboard"
  | "mouse"
  | "gamepad"
  | "phone"
  | "tablet"
  | "computer"
  | "display"
  | "other";

export interface BluetoothDevice {
  /** Its object on the bus, which actions name it by. */
  path: string;
  address: string;
  name: string;
  kind: DeviceKind;
  paired: boolean;
  connected: boolean;
  /** Percent, where the device reports its battery. */
  battery: number | null;
  /** What the shell is doing to it right now, if anything. */
  busy: "connecting" | "disconnecting" | "pairing" | null;
}

export interface Bluetooth {
  /** "unavailable": bluetoothd is not running. "absent": it runs, with no adapter. */
  status: "unavailable" | "absent" | "off" | "on";
  /** Whether the state has been read; "unavailable" before that says nothing. */
  ready: boolean;
  /** Whether the adapter is looking for devices nearby. */
  scanning: boolean;
  /** Paired devices, the connected ones first. */
  devices: BluetoothDevice[];
  /** Devices in reach that are not paired, by name; filled while scanning. */
  nearby: BluetoothDevice[];
}

type Variant = { type: string; data: unknown };
type Interfaces = Record<string, Record<string, Variant>>;

const bluez = "org.bluez";
const busctl = (...args: string[]) => ["--system", ...args];

/** BlueZ's icon names (the freedesktop ones it derives from a device's class) as kinds. */
function kindOf(icon: string): DeviceKind {
  if (icon.startsWith("audio-head")) return "headphones";
  if (icon.startsWith("audio")) return "speaker";
  if (icon === "input-keyboard") return "keyboard";
  if (icon === "input-mouse" || icon === "input-tablet") return "mouse";
  if (icon === "input-gaming") return "gamepad";
  if (icon === "phone" || icon === "modem") return "phone";
  if (icon === "computer") return "computer";
  if (icon.startsWith("video")) return "display";
  return "other";
}

/** The adapter's object path, kept from the last read for the actions. */
let adapterPath: string | null = null;
/** Device paths the shell is acting on, and how. */
const busy = new Map<string, NonNullable<BluetoothDevice["busy"]>>();

async function readBluetooth(): Promise<Bluetooth> {
  const reply = await call(
    "busctl",
    busctl("--json=short", "call", bluez, "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"),
  );
  const none = { ready: true, scanning: false, devices: [], nearby: [] };
  let objects: Record<string, Interfaces>;
  try {
    if (!reply.ok) throw new Error(reply.error);
    objects = (JSON.parse(reply.stdout) as { data: Record<string, Interfaces>[] }).data[0] ?? {};
  } catch {
    adapterPath = null;
    return { status: "unavailable", ...none };
  }
  const adapter = Object.entries(objects).find(([, interfaces]) => interfaces["org.bluez.Adapter1"]);
  if (!adapter) {
    adapterPath = null;
    return { status: "absent", ...none };
  }
  adapterPath = adapter[0];
  const controller = adapter[1]["org.bluez.Adapter1"]!;
  const powered = controller.Powered?.data === true;

  const devices: BluetoothDevice[] = [];
  const nearby: BluetoothDevice[] = [];
  for (const [path, interfaces] of Object.entries(objects)) {
    const device = interfaces["org.bluez.Device1"];
    if (!device || !path.startsWith(adapterPath)) continue;
    const name = device.Name?.data;
    const paired = device.Paired?.data === true;
    // Most of what answers a scan is nameless beacons; only what can be told apart is worth a row.
    if (!paired && typeof name !== "string") continue;
    const battery = interfaces["org.bluez.Battery1"]?.Percentage?.data;
    (paired ? devices : nearby).push({
      path,
      address: String(device.Address?.data ?? ""),
      name: String(device.Alias?.data ?? name ?? device.Address?.data ?? ""),
      kind: kindOf(String(device.Icon?.data ?? "")),
      paired,
      connected: device.Connected?.data === true,
      battery: typeof battery === "number" ? battery : null,
      busy: busy.get(path) ?? null,
    });
  }
  const byName = (a: BluetoothDevice, b: BluetoothDevice) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path);
  devices.sort((a, b) => Number(b.connected) - Number(a.connected) || byName(a, b));
  nearby.sort(byName);
  return {
    status: powered ? "on" : "off",
    ready: true,
    scanning: powered && controller.Discovering?.data === true,
    devices,
    nearby: powered ? nearby : [],
  };
}

/** Runs REFRESH at once and then at most every MILLISECONDS, however often it is asked for. */
function throttled(refresh: () => void, milliseconds: number): () => void {
  let timer: NodeJS.Timeout | null = null;
  let again = false;
  const fire = () => {
    refresh();
    timer = setTimeout(() => {
      timer = null;
      if (again) {
        again = false;
        fire();
      }
    }, milliseconds);
  };
  return () => {
    if (timer) again = true;
    else fire();
  };
}

/** Reads the state again; a no-op while nothing shows Bluetooth. */
let update: () => void = () => undefined;

/** The bluetoothctl a scan runs as, while one runs. */
let scan: ChildProcess | null = null;

function stopScan(): void {
  scan?.kill();
  scan = null;
}

const bluetooth = keptSource<Bluetooth>(
  "bluetooth",
  { status: "unavailable", ready: false, scanning: false, devices: [], nearby: [] },
  (source) => {
    // A scan reports signal strengths many times a second; a few reads a second keep up with it.
    const refresh = throttled(() => void readBluetooth().then((value) => source.set(value)), 300);
    update = refresh;
    refresh();
    // Every change BlueZ announces, and bluetoothd itself coming and going.
    const stop = follow(
      "dbus-monitor",
      [
        "--system",
        `type='signal',sender='${bluez}'`,
        `type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${bluez}'`,
      ],
      (line) => {
        if (line.startsWith("signal ")) refresh();
      },
    );
    return () => {
      stop();
      stopScan();
      update = () => undefined;
    };
  },
  (kept) => ({ ...kept, scanning: false }),
);

/** Bluetooth's adapter and devices, current while something shows them. */
export function useBluetooth(): Bluetooth {
  return useSyncExternalStore(bluetooth.subscribe, bluetooth.read);
}

/** Turns the adapter's radio on or off. */
export async function setBluetoothPower(on: boolean): Promise<Outcome> {
  if (!adapterPath) return { ok: false, stdout: "", error: "No Bluetooth adapter" };
  if (!on) stopScan();
  const outcome = await call(
    "busctl",
    busctl("set-property", bluez, adapterPath, "org.bluez.Adapter1", "Powered", "b", String(on)),
    10,
  );
  update();
  return outcome;
}

/** How long a scan runs before it ends by itself: scanning costs power and crowds the radio. */
const scanSeconds = 60;

/** Starts or ends looking for devices nearby. */
export function setBluetoothScan(on: boolean): void {
  stopScan();
  if (!on) return;
  const child = spawn("bluetoothctl", ["--timeout", String(scanSeconds), "scan", "on"], { stdio: "ignore" });
  child.on("error", () => undefined);
  child.on("close", () => {
    if (scan === child) scan = null;
    update();
  });
  scan = child;
}

function mark(path: string, doing: BluetoothDevice["busy"]): void {
  if (doing) busy.set(path, doing);
  else busy.delete(path);
  const apply = (devices: BluetoothDevice[]) =>
    devices.map((device) => (device.path === path ? { ...device, busy: doing } : device));
  bluetooth.set({ ...bluetooth.value, devices: apply(bluetooth.value.devices), nearby: apply(bluetooth.value.nearby) });
}

/** BlueZ's errors as a person would say them. */
function explain(error: string): string {
  if (/page-timeout|Host is down|not available|profile-unavailable/i.test(error)) return "The device did not answer. Is it on and in reach?";
  if (/AuthenticationFailed|AuthenticationRejected|AuthenticationCanceled/i.test(error)) return "Pairing was refused by the device.";
  if (/AuthenticationTimeout|ConnectionAttemptFailed|timed out|Timeout/i.test(error)) return "The device took too long to answer.";
  if (/InProgress/i.test(error)) return "Already busy with this device.";
  if (/NotReady|Blocked/i.test(error)) return "Bluetooth is off or blocked.";
  return error.replace(/^Call failed:\s*/, "").replace(/^org\.bluez\.Error\./, "") || "Bluetooth did not say why.";
}

const deviceCall = (path: string, method: string, seconds: number) =>
  call("busctl", busctl(`--timeout=${seconds}`, "call", bluez, path, "org.bluez.Device1", method), seconds + 2);

/**
 * Connects DEVICE, pairing and trusting it first if it is new (so it reconnects
 * by itself from then on). Pairing goes through bluetoothctl for its agent,
 * which accepts devices that ask for no code.
 */
export async function connectDevice(device: BluetoothDevice): Promise<Outcome> {
  let outcome: Outcome = { ok: true, stdout: "", error: "" };
  if (!device.paired) {
    mark(device.path, "pairing");
    outcome = await call("bluetoothctl", ["--agent", "NoInputNoOutput", "--timeout", "45", "pair", device.address], 50);
    // bluetoothctl reports a failure in what it prints, whatever it exits with.
    const failure = outcome.stdout.match(/Failed to pair: (\S+)/)?.[1];
    if (failure) outcome = { ok: false, stdout: outcome.stdout, error: failure };
    if (outcome.ok) {
      await call("busctl", busctl("set-property", bluez, device.path, "org.bluez.Device1", "Trusted", "b", "true"));
    }
  }
  if (outcome.ok) {
    mark(device.path, "connecting");
    outcome = await deviceCall(device.path, "Connect", 30);
  }
  mark(device.path, null);
  update();
  return outcome.ok ? outcome : { ...outcome, error: explain(outcome.error) };
}

export async function disconnectDevice(device: BluetoothDevice): Promise<Outcome> {
  mark(device.path, "disconnecting");
  const outcome = await deviceCall(device.path, "Disconnect", 10);
  mark(device.path, null);
  update();
  return outcome.ok ? outcome : { ...outcome, error: explain(outcome.error) };
}
