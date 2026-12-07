import { memo, useContext, useEffect, useState, type ReactNode } from "react";
import { Rect, Text, useRemote, useWindows } from "proscenium";
import { useBattery, type BatteryInfo } from "../../lib/system/battery.js";
import { run } from "../../lib/system/source.js";
import { useMeta } from "../../meta/MetaProvider.js";
import { flashLevel } from "../Osd.js";
import { useSession, useSurfaceIs, type PopupId } from "../session.js";
import { useLook, type Look } from "../style.js";
import { useAudioGraph } from "../system/audio.js";
import { setBluetoothPower, useBluetooth } from "../system/bluetooth.js";
import { fixtures } from "../system/fixtures.js";
import { fitGlyph } from "../system/glyphs.js";
import { useKept } from "../system/kept.js";
import { setOutputMuted, setOutputVolume, useOutputVolume } from "../system/levels.js";
import { useNetwork } from "../system/network.js";
import { useUsage } from "../system/usage.js";
import { floatingAppId, openTerminal } from "../terminal.js";
import { batteryGlyphs, chargingGlyphs, type GlyphName } from "../ui.js";
import { BarContext, BarIcon, BarLabel, faded, Item, textWidth } from "./primitives.js";

export interface StatusProps {
  x: number;
  width: number;
  center?: number;
}

export type StatusId = "activity" | "remote" | "center" | "bluetooth" | "audio" | "network" | "battery";

export const statusOrder: readonly { id: StatusId; priority: number }[] = [
  { id: "activity", priority: 0 },
  { id: "remote", priority: 3 },
  { id: "center", priority: 6 },
  { id: "bluetooth", priority: 1 },
  { id: "audio", priority: 4 },
  { id: "network", priority: 2 },
  { id: "battery", priority: 5 },
];

function usePopup(id: PopupId, { x, width, center }: StatusProps): { open: boolean; toggle: () => void } {
  const { toggle } = useSession();
  return {
    open: useSurfaceIs((surface) => surface?.kind === "popup" && surface.id === id),
    toggle: () => toggle({ kind: "popup", id, anchor: Math.round(x + (center ?? width / 2)) }),
  };
}

function GraphProbe() {
  useAudioGraph();
  return null;
}

function speakerGlyph(volume: number, muted: boolean, device: string): GlyphName {
  if (/head(phone|set)|earbud|airpod|\bbuds\b/i.test(device)) return "headphones";
  if (muted || volume <= 0) return "speakerMuted";
  return volume >= 0.67 ? "speakerHigh" : volume >= 0.34 ? "speakerMedium" : "speakerLow";
}

const useBarVolume: () => ReturnType<typeof useOutputVolume> = fixtures ? useOutputVolume : () => useKept("volume", useOutputVolume());

export const AudioItem = memo(function AudioItem(place: StatusProps) {
  const volume = useBarVolume();
  const popup = usePopup("audio", place);
  const [near, setNear] = useState(false);
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      onSecondaryPress={() => {
        if (!volume) return;
        setOutputMuted(!volume.muted, volume.muted);
        void run("wpctl", ["set-mute", "@DEFAULT_AUDIO_SOURCE@", volume.muted ? "0" : "1"]);
      }}
      onWheel={(event) => {
        if (!volume) return;
        setOutputVolume(Math.round((volume.volume + (event.delta < 0 ? 0.05 : -0.05)) * 20) / 20, false);
        flashLevel("volume");
      }}
      onHover={setNear}
      tip={!volume ? "No sound output" : volume.muted ? "Muted" : `Volume ${Math.round(volume.volume * 100)}%`}
    >
      <BarIcon icon={volume ? speakerGlyph(volume.volume, volume.muted, volume.device) : "speakerMuted"} />
      {near && <GraphProbe />}
    </Item>
  );
});

const wifiGlyphs: readonly GlyphName[] = ["wifi0", "wifi1", "wifi2", "wifi3", "wifi4"];

export const NetworkItem = memo(function NetworkItem(place: StatusProps) {
  const look = useLook();
  const network = useNetwork();
  const popup = usePopup("network", place);
  const link = network.links[0];
  const restricted = link !== undefined && (network.connectivity === "portal" || network.connectivity === "limited");
  const icon: GlyphName = !link
    ? "wifiDisconnected"
    : link.kind === "ethernet"
      ? restricted
        ? "ethernetLimited"
        : "ethernet"
      : restricted
        ? "wifiLimited"
        : wifiGlyphs[network.wifi?.level ?? 0]!;
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={network.connectivity === "portal" ? "Sign in to this network" : restricted ? "Limited internet access" : link ? link.name : "Not connected"}
    >
      <BarIcon icon={icon} color={restricted ? look.color.barActive : undefined} />
    </Item>
  );
});

export const BluetoothItem = memo(function BluetoothItem(place: StatusProps) {
  const bluetooth = useBluetooth();
  const popup = usePopup("bluetooth", place);
  const connected = bluetooth.devices.filter((device) => device.connected);
  const on = bluetooth.status === "on";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      onSecondaryPress={() => void setBluetoothPower(!on)}
      tip={
        connected.length > 0
          ? connected.map((device) => (device.battery === null ? device.name : `${device.name} ${device.battery}%`)).join(" · ")
          : on
            ? "Bluetooth on"
            : "Bluetooth off"
      }
    >
      <BarIcon icon={!on ? "bluetoothOff" : connected.length > 0 ? "bluetoothConnected" : "bluetooth"} />
    </Item>
  );
});

export const RemoteItem = memo(function RemoteItem(place: StatusProps) {
  const look = useLook();
  const remote = useRemote();
  const popup = usePopup("remote", place);
  const attached = remote.viewers > 0;
  const { height } = useContext(BarContext);
  const dot = look.px(4);
  const middle = place.center ?? place.width / 2;
  const device: GlyphName = remote.posture === "desktop" ? "monitor" : remote.posture === "mobile-cover" ? "cellphone" : "tablet";
  return (
    <Item
      {...place}
      open={popup.open}
      onPress={popup.toggle}
      tip={attached ? `${remote.viewers} ${remote.viewers === 1 ? "device" : "devices"} attached` : "Attach a device"}
    >
      <BarIcon icon={attached ? device : "cast"} color={attached ? undefined : faded(look)} />
      {attached && (
        <Rect
          x={Math.round(middle + look.size.barIcon / 2 - dot / 2)}
          y={Math.round(height / 2 - look.size.barIcon / 2 - dot / 2)}
          width={dot}
          height={dot}
          fill={look.color.accent}
          interactive={false}
          transition={{ fill: look.motion.theme }}
        />
      )}
      {remote.viewers > 1 && (
        <BarLabel size={10} weight={700} left={Math.round(middle + look.size.barIcon / 2 + look.px(2))}>
          {String(remote.viewers)}
        </BarLabel>
      )}
    </Item>
  );
});

const percentSize = 13;

export function percentWidth(look: Look): number {
  return look.px(6) + Math.ceil(textWidth("100%", look.px(percentSize)));
}

function batteryTip({ percent, charging, pluggedIn, full, minutes }: BatteryInfo): string {
  const time = minutes === null ? null : minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  if (charging) return time ? `${percent}% · ${time} to full` : `${percent}% · Charging`;
  if (pluggedIn) return full || percent >= 99 ? `${percent}% · Fully charged` : `${percent}% · Plugged in`;
  return time ? `${percent}% · ${time} left` : `${percent}%`;
}

export const BatteryItem = memo(function BatteryItem({ showPercent, onTogglePercent, ...place }: StatusProps & { showPercent: boolean; onTogglePercent: () => void }) {
  const look = useLook();
  const battery = useKept("battery", useBattery());
  const popup = usePopup("power", place);
  const { height, scale } = useContext(BarContext);
  if (!battery) return null;
  const { percent, pluggedIn } = battery;
  const step = Math.max(0, Math.min(9, Math.floor(percent / 10)));
  const character = (pluggedIn ? chargingGlyphs : batteryGlyphs)[step]!;
  const middle = place.center ?? place.width / 2;
  const iconCenter = showPercent ? Math.round(middle - percentWidth(look) / 2) : middle;
  const fit = fitGlyph(character, look.size.barIcon, iconCenter, height, scale);
  const label = `${percent}%`;
  const size = look.px(percentSize);
  return (
    <Item {...place} open={popup.open} onPress={popup.toggle} onSecondaryPress={onTogglePercent} tip={batteryTip(battery)}>
      <Text
        font={look.font}
        size={fit.size}
        x={fit.x}
        y={fit.y}
        color={look.color.text}
        maxLines={1}
        interactive={false}
        transition={{ color: look.motion.theme }}
      >
        {character}
      </Text>
      {showPercent && (
        <BarLabel size={percentSize} left={Math.round(iconCenter + look.size.barIconCanvas / 2 + look.px(6) + textWidth("100%", size) - textWidth(label, size))}>
          {label}
        </BarLabel>
      )}
    </Item>
  );
});

/** Notifies once when battery drops to or below 10% while discharging. */
export function LowBattery() {
  const session = useSession();
  const battery = useKept("battery", useBattery());
  const store = ((globalThis as { omarchyLowBattery?: { warned: boolean } }).omarchyLowBattery ??= { warned: false });
  useEffect(() => {
    if (!battery) return;
    if (battery.pluggedIn || battery.charging) {
      if (battery.percent > 10) store.warned = false;
      return;
    }
    if (battery.percent > 10 || store.warned) return;
    store.warned = true;
    session.notify({ icon: "lightning", title: "Time to recharge!", body: `Battery is down to ${battery.percent}%` });
  }, [battery?.percent, battery?.pluggedIn, battery?.charging, session]);
  return null;
}

const monitors = "command -v btop >/dev/null && exec btop; command -v htop >/dev/null && exec htop; exec top";
const activityTitle = "Activity";

function UsageProbe({ onText }: { onText: (text: string | undefined) => void }) {
  const usage = useUsage();
  const total = usage?.memoryTotal.toFixed(1) ?? "";
  const text = usage
    ? `CPU ${String(usage.cpu).padStart(2)}% · Memory ${usage.memoryUsed.toFixed(1).padStart(total.length)} / ${total} GB`
    : undefined;
  useEffect(() => onText(text), [text, onText]);
  return null;
}

export const ActivityItem = memo(function ActivityItem(place: StatusProps) {
  const { theme } = useSession();
  const windows = useWindows();
  const { reveal } = useMeta();
  const [watching, setWatching] = useState(false);
  const [load, setLoad] = useState<string | undefined>(undefined);
  return (
    <Item
      {...place}
      onPress={() => {
        const open = windows.find((window) => window.appId === floatingAppId && window.title === activityTitle);
        if (open) reveal(open.id);
        else openTerminal(theme, { run: monitors, floating: true, title: activityTitle });
      }}
      onHover={setWatching}
      tip={watching ? load : undefined}
    >
      <BarIcon icon="cpu" />
      {watching && <UsageProbe onText={setLoad} />}
    </Item>
  );
});

export const CenterItem = memo(function CenterItem(place: StatusProps) {
  const { toggle } = useSession();
  const open = useSurfaceIs((surface) => surface?.kind === "center");
  return (
    <Item {...place} open={open} onPress={() => toggle({ kind: "center" })} tip="Control center · Super+N">
      <BarIcon icon="tune" />
    </Item>
  );
});

export const statusItems: Record<Exclude<StatusId, "battery">, (place: StatusProps) => ReactNode> = {
  activity: (place) => <ActivityItem key="activity" {...place} />,
  remote: (place) => <RemoteItem key="remote" {...place} />,
  center: (place) => <CenterItem key="center" {...place} />,
  bluetooth: (place) => <BluetoothItem key="bluetooth" {...place} />,
  audio: (place) => <AudioItem key="audio" {...place} />,
  network: (place) => <NetworkItem key="network" {...place} />,
};
