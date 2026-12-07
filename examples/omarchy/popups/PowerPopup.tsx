/**
 * Power, after Omarchy's power panel: the battery's charge large in the
 * header, with a status that wanders through phrases while current flows; a
 * bar of the charge with the charge limit marked on it; its size, health,
 * time left and rate; its last 24 hours, hour by hour; the charge limit
 * (BATTERY SAVER) where the machine has one; and the power profile. On a
 * machine with no battery it is the power profile alone. The arrows walk the
 * switches and the profiles, Return or Space presses.
 */

import { useContext, useEffect, useState } from "react";
import { Box, Rect, scale, Text } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useBattery, type BatteryInfo } from "../../lib/system/battery.js";
import {
  choosePowerProfile,
  readBatteryHistory,
  setChargeLimit,
  useBatteryReport,
  usePowerProfile,
  type BatteryHistory,
  type BatteryReport,
  type PowerProfileInfo,
} from "../../lib/system/power.js";
import { Expand } from "../Reveal.js";
import { faint, measureMonospace, useLook } from "../style.js";
import { fixtures } from "../system/fixtures.js";
import { useRotatingPhrase } from "../system/store.js";
import { cardInnerSize, innerRadius, Label } from "../ui.js";
import {
  batteryGlyphs,
  chargingGlyphs,
  InfoPair,
  Note,
  PanelLive,
  PanelHeader,
  PanelIcon,
  PanelSwitch,
  SectionHeader,
  Separator,
  usePanelCursor,
  type CursorTarget,
  type PanelCursor,
  type PanelGlyph,
} from "./parts.js";

const chargingPhrases = [
  "Pumping power",
  "Injecting electrons",
  "Pouring juice",
  "Amassing watts",
  "Hoarding joules",
  "Sucking volts",
  "Topping reserves",
  "Soaking amps",
  "Inhaling kilowatts",
];
const dischargingPhrases = [
  "Slurping power",
  "Spending joules",
  "Draining watts",
  "Burning electrons",
  "Sipping juice",
  "Spending coulombs",
  "Bleeding amps",
  "Guzzling volts",
  "Munching reserves",
];
const phraseSeconds = 2.8;

const profiles: Record<string, { label: string; icon: PanelGlyph | { char: string } }> = {
  "power-saver": { label: "Power-saver", icon: "leaf" },
  balanced: { label: "Balanced", icon: "gauge" },
  performance: { label: "Performance", icon: "speedometer" },
};

/** "42m", "3h", "3h 12m" (Omarchy's usageDuration). */
function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return minutes % 60 === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

interface PowerState {
  battery: BatteryInfo | null;
  report: BatteryReport | null;
  profile: PowerProfileInfo | null;
  history: BatteryHistory;
  setProfile: (name: string) => void;
  setLimit: (mode: "on" | "off" | "once") => void;
}

/** The sample machine of OMARCHY_FIXTURES: a laptop charging, held at 80% (none at all with =empty, a desktop). */
function useSamplePower(): PowerState {
  const [profile, setProfile] = useState("balanced");
  const [limit, setLimit] = useState<"on" | "off" | "once">("on");
  // Made once: read and drawn again on every render, it cost each opening of any surface a file read.
  const [history] = useState(() => {
    const now = Date.now();
    const sample = readBatteryHistory(0);
    sample.hours = sample.hours.map((hour, index) => {
      const level = Math.round(40 + 35 * Math.sin(index / 4) + index);
      return { ...hour, start: Math.floor(now / 3_600_000 - 23 + index) * 3600, level, measured: index % 3 !== 1, plugged: index > 17 ? 3600 : index > 15 ? 1800 : 0, change: index > 0 ? 3 : 0 };
    });
    sample.screen = 5 * 3600 + 20 * 60;
    sample.used = 64;
    return sample;
  });
  if (fixtures === "empty") {
    return {
      battery: null,
      report: null,
      profile: { current: profile, available: ["power-saver", "balanced", "performance"] },
      history,
      setProfile,
      setLimit,
    };
  }
  return {
    battery: { percent: 76, charging: true, full: false, pluggedIn: true, minutes: 9, watts: 43.8 },
    report: {
      percentage: "76%",
      state: "charging",
      rate: "43.8W",
      size: "70Wh",
      time: "9m",
      health: "100%",
      threshold: "75-80%",
      limit_supported: "1",
      limit_state: limit,
      limit_end: "80",
      limit_mode: "threshold",
    },
    profile: { current: profile, available: ["power-saver", "balanced", "performance"] },
    history,
    setProfile,
    setLimit,
  };
}

function useRealPower(): PowerState {
  const live = useContext(PanelLive);
  const battery = useBattery();
  // Kept, hidden, after it closes: the report is read only while it is open.
  const report = useBatteryReport(live);
  const profile = usePowerProfile();
  // Read on mount and refreshed when opened; an hour's record changes once an hour.
  const [history, setHistory] = useState(() => readBatteryHistory());
  useEffect(() => {
    if (live) setHistory(readBatteryHistory());
  }, [live]);
  return { battery, report, profile, history, setProfile: choosePowerProfile, setLimit: (mode) => void setChargeLimit(mode) };
}

const usePower = fixtures ? useSamplePower : useRealPower;

/** The charge as a bar, with the limit marked where charging stops, pulsing while charging. */
function ChargeBar({ fraction, charging, limit }: { fraction: number; charging: boolean; limit: number | null }) {
  const look = useLook();
  const { color } = look;
  const [width, setWidth] = useState(0);
  const track = look.px(8);
  const height = look.px(12);
  const tick = Math.max(2, look.px(2));
  return (
    <Box height={height} flexShrink={0} onLayout={(box) => setWidth(box.width)}>
      <Rect position="absolute" x={0} y={Math.floor((height - track) / 2)} width={width} height={track} radius={track / 2} fill={color.divider} transition={{ fill: look.motion.theme }} />
      <Rect
        position="absolute"
        x={0}
        y={Math.floor((height - track) / 2)}
        width={Math.max(track, Math.round(width * fraction))}
        height={track}
        radius={track / 2}
        fill={color.text}
        opacity={width > 0 ? 1 : 0}
        transition={{ width: look.reduced ? look.motion.instant : look.motion.resize, fill: look.motion.theme }}
        animate={charging && !look.reduced ? { opacity: [1, 0.55, 1], duration: 1.9, iterations: Infinity, ease: "ease-in-out" } : undefined}
      />
      {limit !== null && (
        <Rect
          position="absolute"
          x={Math.round(width * limit - tick / 2)}
          y={0}
          width={tick}
          height={height}
          radius={1}
          fill={color.text}
          opacity={0.65}
          initial={{ opacity: 0 }}
          transition={{ opacity: look.motion.control, fill: look.motion.theme }}
        />
      )}
    </Box>
  );
}

/** The last 24 hours, a column an hour: the level as a bar over a strip for the time on external power. */
function HistoryChart({ history }: { history: BatteryHistory }) {
  const look = useLook();
  const { color } = look;
  const [width, setWidth] = useState(0);
  const levelHeight = look.px(36);
  const strip = look.px(3);
  const gap = look.px(3);
  const slot = width / 24;
  return (
    <Box height={levelHeight + gap + strip} flexShrink={0} onLayout={(box) => setWidth(box.width)}>
      {width > 0 &&
        history.hours.map((hour, index) => {
          const x = Math.round(index * slot);
          const columnWidth = Math.round((index + 1) * slot) - x - 1;
          const level = hour.level >= 0 ? Math.max(1, Math.round((levelHeight * hour.level) / 100)) : 0;
          return (
            <Box key={hour.start} position="absolute" x={x} y={0} width={columnWidth} height={levelHeight + gap + strip}>
              {level > 0 && (
                <Rect position="absolute" x={0} y={levelHeight - level} width={columnWidth} height={level} radius={1} fill={color.text} opacity={hour.measured ? 0.9 : 0.3} />
              )}
              <Rect position="absolute" x={0} y={levelHeight + gap} width={columnWidth} height={strip} fill={color.divider} />
              {hour.plugged > 0 && (
                <Rect position="absolute" x={0} y={levelHeight + gap} width={Math.round((columnWidth * hour.plugged) / 3600)} height={strip} fill={color.text} />
              )}
            </Box>
          );
        })}
    </Box>
  );
}

/** A small switch beside its label, as the charge-limit lines are. */
function SaverLine({ label, italic = false, value, onChange, cursor, onHover }: { label: string; italic?: boolean; value: boolean; onChange: () => void; cursor: boolean; onHover: () => void }) {
  const look = useLook();
  return (
    <Box flexDirection="row" alignItems="center" flexShrink={0} gap={look.space.lg} onPointerEnter={onHover}>
      <Label role="small" color={faint(look, 1.5)} italic={italic} flexShrink={1}>
        {label}
      </Label>
      <Box flexGrow={1} />
      <PanelSwitch value={value} onChange={onChange} cursor={cursor} onHover={onHover} />
    </Box>
  );
}

/** One power profile: its icon over… beside its name, washed when it is the one in effect. */
interface ProfileButtonProps {
  name: string;
  /** The button's width: a third of the row, less the gaps. */
  width: number;
  active: boolean;
  cursor: boolean;
  onHover: () => void;
  onPress: () => void;
}

function ProfileButton({ name, width, active, cursor, onHover, onPress }: ProfileButtonProps) {
  const look = useLook();
  const { color } = look;
  const live = useContext(PanelLive);
  const profile = profiles[name] ?? { label: name.charAt(0).toUpperCase() + name.slice(1), icon: { char: "\u{f0084}" } };
  // As Omarchy's buttons of a fixed width fit their label: the full padding if it fits, else half of
  // it, and then a smaller size, down to three quarters, before anything is cut off.
  const icon = Math.round(look.px(14) * 1.25);
  const gap = look.space.sm;
  const textWidth = (size: number) => measureMonospace(profile.label, size);
  const charAdvance = Math.max(1, measureMonospace("W", 12) / 12);
  const room = (pad: number) => width - 2 - 2 * pad - icon - gap;
  const full = look.size.controlPadX;
  const pad = textWidth(look.type.small) <= room(full) ? full : Math.round(full / 2);
  const fit = Math.floor((room(pad) / (Math.max(1, [...profile.label].length) * charAdvance)) * 2) / 2;
  const size = Math.max(Math.round(look.type.small * 0.75), Math.min(look.type.small, fit));
  return (
    <Pressable
      onPress={live ? onPress : undefined}
      onHoverChange={(hovered) => hovered && live && onHover()}
      disabled={!live}
      focusable={false}
      style={({ hovered, pressed }) => {
        const hot = hovered || cursor;
        return {
          width,
          flexShrink: 0,
          height: look.type.small + 2 * (look.size.controlPadY + look.space.xxs) + look.px(4),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap,
          paddingX: pad,
          radius: innerRadius(look),
          fill: pressed
            ? color.fillPressed
            : active && hot
              ? color.fillActiveHover
              : active
                ? color.fillSelected
                : hot
                  ? color.fillHover
                  : color.fill,
          border: { width: 1, color: hot ? color.lineHover : active ? color.fillSelected : color.line },
          transform: scale(pressed ? 0.97 : 1),
          cursor: "pointer",
          transition: { default: look.motion.control, transform: look.motion.press },
        };
      }}
    >
      <PanelIcon icon={profile.icon} size={14} />
      <Text font={look.font} size={size} weight={active ? 700 : 400} color={color.text} maxLines={1} flexShrink={1} transition={{ color: look.motion.theme }}>
        {profile.label}
      </Text>
    </Pressable>
  );
}

function Profiles({ profile, cursor, setProfile }: { profile: PowerProfileInfo | null; cursor: PanelCursor; setProfile: (name: string) => void }) {
  const look = useLook();
  const count = profile?.available.length ?? 1;
  const row = cardInnerSize(look, "popup", look.size.panelWidth, 0, look.size.popupPad).width;
  const width = Math.floor((row - look.space.md * (count - 1)) / count);
  return (
    <Box flexDirection="column" flexShrink={0} gap={look.space.xl}>
      <SectionHeader title="Power profile" />
      {profile ? (
        <Box flexDirection="row" gap={look.space.md} flexShrink={0}>
          {profile.available.map((name) => (
            <ProfileButton
              key={name}
              name={name}
              width={Math.max(0, width)}
              active={profile.current === name}
              cursor={cursor.at === `profile:${name}`}
              onHover={() => cursor.set(`profile:${name}`)}
              onPress={() => setProfile(name)}
            />
          ))}
        </Box>
      ) : (
        <Note>Power profiles are not available: power-profiles-daemon is not running.</Note>
      )}
    </Box>
  );
}

export function PowerPopup() {
  const look = useLook();
  const { battery, report, profile, history, setProfile, setLimit } = usePower();
  const live = useContext(PanelLive);

  const percent = battery?.percent ?? 0;
  const fraction = Math.min(Math.max(percent / 100, 0), 1);
  const limitState = report?.limit_state;
  const limitOn = limitState === "on" || limitState === "once";
  const limitSupported = report?.limit_supported === "1";
  // Plugged in but not charging, short of full: a charge limit is holding it (UPower's pending-charge).
  const holding = Boolean(battery && battery.pluggedIn && !battery.charging && (!battery.full || percent < 99) && limitState !== "off");
  const full = Boolean(battery && battery.pluggedIn && (battery.full || percent >= 100) && !holding);
  const charging = Boolean(battery && battery.charging && !full && !holding);
  const discharging = Boolean(battery && !battery.pluggedIn);
  const phrases = charging ? chargingPhrases : discharging ? dischargingPhrases : null;
  const activePhrase = useRotatingPhrase(phrases ?? chargingPhrases, Boolean(phrases) && live, phraseSeconds * 1000);

  const profileNames = profile?.available ?? [];
  const targets: CursorTarget[] = [
    ...(battery && limitSupported ? [{ key: "limit", activate: () => setLimit(limitOn ? "off" : "on") }] : []),
    ...(battery && limitSupported && limitOn ? [{ key: "topup", activate: () => setLimit(limitState === "once" ? "on" : "once") }] : []),
    ...profileNames.map((name) => ({ key: `profile:${name}`, row: "profiles", activate: () => setProfile(name) })),
  ];
  const cursor = usePanelCursor(targets);

  if (!battery) {
    return (
      <Box flexDirection="column" gap={look.space.xxxl}>
        <PanelHeader icon="plug" title="Power" status="On AC power" />
        <Separator />
        <Profiles profile={profile} cursor={cursor} setProfile={setProfile} />
      </Box>
    );
  }

  const tenth = Math.min(9, Math.max(0, Math.floor(fraction * 10)));
  const icon = { char: holding ? batteryGlyphs[tenth]! : full ? chargingGlyphs[9]! : battery.pluggedIn ? chargingGlyphs[tenth]! : batteryGlyphs[tenth]! };
  const status = holding
    ? report?.threshold
      ? `Holding at ${report.threshold}`
      : "Threshold"
    : full
      ? "Fully charged"
      : phrases
        ? activePhrase
        : "Charging";
  const limitEnd = Number(report?.limit_end);
  const limitMark = limitState === "on" && report?.limit_mode !== "firmware" && limitEnd > 0 && limitEnd < 100 ? limitEnd / 100 : null;
  const time = battery.minutes === null ? null : duration(battery.minutes * 60);
  return (
    <Box flexDirection="column" gap={look.space.xxxl}>
      <PanelHeader
        icon={icon}
        title="Battery"
        status={status}
        statusKey={phrases ? activePhrase : status}
        trailing={
          <Text font={look.font} size={look.type.displayLarge} weight={700} color={look.color.text} maxLines={1} transition={{ color: look.motion.theme }}>
            {report?.percentage ?? `${percent}%`}
          </Text>
        }
      />
      <ChargeBar fraction={fraction} charging={charging} limit={limitMark} />
      {report && (
        <Box flexDirection="row" gap={look.px(20)} flexShrink={0}>
          <Box flexDirection="column" flexGrow={1} flexBasis={0} gap={look.size.labelGap}>
            <InfoPair label="Battery size" value={report.size ?? "—"} />
            {report.health && <InfoPair label="Battery health" value={report.health} />}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexBasis={0} gap={look.size.labelGap}>
            <InfoPair
              label={holding ? "Charge limit" : discharging ? "Time left" : "Time to full"}
              value={holding ? (report.threshold ?? "-") : full ? "-" : (report.time ?? time ?? "—")}
            />
            <InfoPair
              label={holding ? "Battery state" : discharging ? "Discharging" : "Charging"}
              value={holding ? "Holding" : full ? "-" : (report.rate ?? (battery.watts === null ? "—" : `${battery.watts}W`))}
            />
          </Box>
        </Box>
      )}
      <Separator />
      <Box flexDirection="column" flexShrink={0} gap={look.space.xl}>
        <SectionHeader title="Battery history" />
        <HistoryChart history={history} />
        <Box flexDirection="row" gap={look.px(20)} flexShrink={0}>
          <InfoPair label="Screen on (24h)" value={duration(history.screen)} half />
          <InfoPair label="Used (24h)" value={`${Math.round(history.used)}%`} half />
        </Box>
      </Box>
      {limitSupported && (
        <>
          <Separator />
          <Box flexDirection="column" flexShrink={0} gap={look.space.xl}>
            <SectionHeader title="Battery saver" />
            <Box flexDirection="column" flexShrink={0} gap={look.size.labelGap}>
              <SaverLine
                label={report?.limit_mode === "firmware" || !report?.limit_end ? "Charge limit" : `Charge to only ${report.limit_end}%`}
                value={limitOn}
                onChange={() => setLimit(limitOn ? "off" : "on")}
                cursor={cursor.keyboard && cursor.at === "limit"}
                onHover={() => cursor.set("limit")}
              />
              {/* The one-time top-up expands smoothly under the limit while the limit is on. */}
              <Expand open={limitOn} axis="y" size={look.size.toggleHeight} motion={look.motion.resize}>
                <SaverLine
                  label="Top up to 100% once"
                  italic
                  value={limitState === "once"}
                  onChange={() => setLimit(limitState === "once" ? "on" : "once")}
                  cursor={cursor.keyboard && cursor.at === "topup"}
                  onHover={() => cursor.set("topup")}
                />
              </Expand>
            </Box>
          </Box>
        </>
      )}
      <Separator />
      <Profiles profile={profile} cursor={cursor} setProfile={setProfile} />
    </Box>
  );
}
