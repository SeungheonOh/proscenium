/**
 * The control center (Super+N, or the bar's last item): a panel in from the
 * screen's right with what is switched most. Wi-Fi and Bluetooth, each with a
 * way on to its list; the night light and do not disturb; a picture or a
 * recording of the screen; the volume; what is playing, with its controls; a
 * timer, which then counts down on the bar; the last things copied; what the
 * machine is doing; and the notifications there have been. A press outside it, Escape or Super+N again
 * puts it away.
 *
 * The night light is the shell's own: a shader over the whole screen that
 * warms what is under it (`NightLight`) as hyprsunset warms Omarchy's: on, it
 * is 4000 K, Omarchy's one temperature for it, and the panel's slider takes it
 * warmer or cooler from there.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, instant, paintShader, Rect, Screen, translate, tween, useClipboard, useKeyboardGrab, type BoxProps, type StageKeyEvent } from "proscenium";
import { focusNext, focusPrevious, Pressable } from "proscenium/ui";
import { setBrightness, useBrightness } from "../lib/system/brightness.js";
import { useTime } from "../lib/system/clock.js";
import { mediaCommand, useMedia, type MediaInfo } from "../lib/system/media.js";
import { setVolume, toggleMute, useVolume } from "../lib/system/sound.js";
import { stopRecording, useCapture } from "./Capture.js";
import { config } from "./config.js";
import { openPopup } from "./launcher/actions.js";
import { lockSession } from "./Lock.js";
import { IconButton, LevelRow, LevelSlider, volumeGlyph } from "./popups/parts.js";
import { nightKelvin, nightTint, useSession, type PastNotice } from "./session.js";
import { alpha, useLook } from "./style.js";
import { setBluetoothPower, useBluetooth } from "./system/bluetooth.js";
import { setWifiEnabled, useNetwork } from "./system/network.js";
import { useUsage } from "./system/usage.js";
import { advance } from "./system/glyphs.js";
import { extendTimer, remaining, startTimer, stopTimer, useSeconds, useTimer } from "./Timer.js";
import { Button, Card, Divider, Icon, innerRadius, Label, SectionLabel, type GlyphName } from "./ui.js";

/** The panel's width, at font size 12. */
const panelWidth = 360;

/**
 * Warms what is under it: at `amount` 1 each channel keeps what `warm` says of
 * its light, as light of a lower color temperature leaves it. At 0 it is skipped.
 */
const warmth = paintShader({
  uniforms: { amount: 1, warm: 4 },
  reads: { backdrop: true },
  gate: "amount",
  source: `
vec4 paint(vec2 position) {
  vec3 seen = backdrop(position).rgb;
  return vec4(seen * mix(vec3(1.0), warm.rgb, amount), 1.0);
}
`,
});

const eased = tween(0.6, "ease-in-out");

/** The night light, over everything the shell draws: mounted last. */
export function NightLight() {
  const { night, output } = useSession();
  const { bare } = useCapture();
  // Lifted for a picture and put back as it was, at once; changed by hand, it eases.
  const lifted = useRef(false);
  const jump = bare || lifted.current;
  lifted.current = bare;
  const amount = bare || !night.on ? 0 : 1;
  // Its color keeps to the slider's last while it goes off, so it fades out rather than changing on the way.
  const [red, green, blue] = nightTint({ ...night, on: true });
  const use = useMemo(
    () => ({ id: "warmth", shader: warmth, uniforms: { amount, warm: [red, green, blue, 1] as const }, transition: jump ? instant : eased }),
    [amount, red, green, blue, jump],
  );
  return (
    <Screen>
      <Rect width={output.width} height={output.height} interactive={false} shaders={[use]} />
    </Screen>
  );
}

/** Eases what arrives: out, as the shell's popups do. */
const easeOut: [number, number, number, number] = [0.33, 1, 0.68, 1];

/**
 * One part of the panel. The parts follow the panel in, each a moment after the
 * one above it, so the panel fills from its top as it comes to rest.
 */
function Part({ order, children, ...box }: { order: number; children: ReactNode } & BoxProps) {
  const look = useLook();
  const arrive = useMemo(() => tween(0.22, easeOut, { delay: 0.02 + 0.022 * order }), [order]);
  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      initial={{ opacity: 0, transform: translate(look.px(20), 0) }}
      // A part moves to its new place when one above it grows.
      transition={{ default: look.motion.layout, opacity: arrive, transform: arrive }}
      {...box}
    >
      {children}
    </Box>
  );
}

interface TileProps {
  icon: GlyphName;
  label: string;
  detail: string;
  on: boolean;
  onPress: () => void;
  /** Opens what there is more of: the tile gains a way on at its end. */
  onMore?: () => void;
}

/**
 * One of the panel's switches: filled with the accent while what it stands for
 * is on. With more behind it, its end is a second button that goes there.
 */
function Tile({ icon, label, detail, on, onPress, onMore }: TileProps) {
  const look = useLook();
  const { color } = look;
  const ink = on ? color.onAccent : color.text;
  // Washes over the tile's own fill: the ink it is written in, thinned.
  const wash = (hovered: boolean, pressed: boolean) => alpha(ink, pressed ? 0.2 : hovered ? 0.1 : 0);
  // What is written on the tile turns with its fill, in the same time.
  const turn = { color: look.motion.quick };
  return (
    <Box
      height={look.px(52)}
      flexGrow={1}
      flexBasis={0}
      flexDirection="row"
      radius={innerRadius(look)}
      clip
      fill={on ? color.accent : color.fill}
      border={{ width: 1, color: on ? color.accent : alpha(color.text, 0.25) }}
      transition={{ default: look.motion.quick }}
    >
      <Pressable
        onPress={onPress}
        focusable
        style={({ hovered, pressed, focusVisible }) => ({
          flexGrow: 1,
          flexBasis: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: look.space.lg,
          paddingLeft: look.space.xl,
          paddingRight: onMore ? look.space.sm : look.space.xl,
          cursor: "pointer",
          fill: wash(hovered || focusVisible, pressed),
          transition: { default: look.motion.quick },
        })}
      >
        <Icon icon={icon} size={16} color={ink} flexShrink={0} transition={turn} />
        <Box flexDirection="column" flexShrink={1}>
          <Label weight={600} color={on ? color.onAccent : color.bright} transition={turn}>
            {label}
          </Label>
          <Label role="small" color={on ? alpha(color.onAccent, 0.72) : color.dim} transition={turn}>
            {detail}
          </Label>
        </Box>
      </Pressable>
      {onMore && (
        <>
          <Rect width={1} marginTop={look.space.lg} marginBottom={look.space.lg} fill={alpha(ink, 0.22)} transition={{ default: look.motion.quick }} />
          <Pressable
            onPress={onMore}
            focusable
            style={({ hovered, pressed, focusVisible }) => ({
              width: look.px(28),
              flexShrink: 0,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              fill: wash(hovered || focusVisible, pressed),
              transition: { default: look.motion.quick },
            })}
          >
            <Icon icon="chevronRight" size={14} color={on ? alpha(color.onAccent, 0.8) : color.dim} />
          </Pressable>
        </>
      )}
    </Box>
  );
}

/** A section's caption, with a way on to more at its end. */
function SectionHead({ children, more, onMore }: { children: string; more?: string; onMore?: () => void }) {
  const look = useLook();
  return (
    <Box flexDirection="row" alignItems="center" flexShrink={0}>
      <SectionLabel>{children}</SectionLabel>
      <Box flexGrow={1} />
      {more !== undefined &&
        (onMore ? (
          <Pressable onPress={onMore} focusable hitSlop={6} style={{ cursor: "pointer", marginBottom: look.space.sm }}>
            {({ hovered, focusVisible }) => (
              <Label role="caption" tone={hovered || focusVisible ? "bright" : "accent"} weight={600}>
                {more.toUpperCase()}
              </Label>
            )}
          </Pressable>
        ) : (
          <Label role="caption" tone="dim" marginBottom={look.space.sm}>
            {more}
          </Label>
        ))}
    </Box>
  );
}

/** What is playing, in whichever player has it, with the player's own controls. Nothing where nothing plays. */
function Playing({ media }: { media: MediaInfo }) {
  const look = useLook();
  return (
    <>
      <Divider />
      <SectionHead more={media.identity}>Playing</SectionHead>
      <Box height={look.px(34)} flexDirection="row" alignItems="center" gap={look.size.controlGap}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
          <Label tone="bright" weight={600}>
            {media.title || "Untitled"}
          </Label>
          <Label role="small" tone="dim">
            {media.artist || media.identity}
          </Label>
        </Box>
        <Box flexDirection="row" gap={look.space.sm} flexShrink={0} opacity={1}>
          <IconButton icon="previous" off={!media.canPrevious} onPress={() => media.canPrevious && mediaCommand("Previous", media.player)} />
          <IconButton icon={media.playing ? "pause" : "play"} onPress={() => mediaCommand("PlayPause", media.player)} />
          <IconButton icon="next" off={!media.canNext} onPress={() => media.canNext && mediaCommand("Next", media.player)} />
        </Box>
      </Box>
    </>
  );
}

/** A clip on one line: its first line with text, its spaces run together. */
function preview(text: string): string {
  return (text.split("\n").find((line) => line.trim() !== "") ?? "").trim().replace(/\s+/g, " ");
}

/** How many of the last things copied the panel lists. */
const clipsShown = 3;

/**
 * The last things copied: a press copies one again, and says so on its row,
 * since a notification would arrive over the panel. All of them are the
 * launcher's.
 */
function Clips({ history, copy }: { history: readonly string[]; copy: (text: string) => void }) {
  const session = useSession();
  const look = useLook();
  const { color } = look;
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <>
      <Divider />
      <SectionHead more="History" onMore={() => session.open({ kind: "launcher", mode: "clipboard" })}>
        Clipboard
      </SectionHead>
      <Box flexDirection="column" marginLeft={-look.space.lg} marginRight={-look.space.lg}>
        {history.slice(0, clipsShown).map((text) => (
          <Pressable
            key={text}
            onPress={() => {
              copy(text);
              setCopied(text);
            }}
            focusable
            style={({ hovered, pressed, focusVisible }) => ({
              height: look.size.row,
              flexShrink: 0,
              flexDirection: "row",
              alignItems: "center",
              gap: look.space.lg,
              paddingX: look.space.lg,
              radius: innerRadius(look),
              cursor: "pointer",
              fill: pressed ? color.fillPressed : hovered || focusVisible ? color.fillHover : alpha(color.text, 0),
              transition: { default: look.motion.quick },
            })}
          >
            {({ hovered }) => (
              <>
                <Icon icon={copied === text ? "check" : "clipboard"} tone={copied === text ? "green" : "dim"} flexShrink={0} />
                <Label tone="text" flexGrow={1} flexShrink={1} flexBasis={0}>
                  {preview(text)}
                </Label>
                {(copied === text || hovered) && (
                  <Label role="small" tone={copied === text ? "green" : "dim"} flexShrink={0}>
                    {copied === text ? "Copied" : "Copy"}
                  </Label>
                )}
              </>
            )}
          </Pressable>
        ))}
      </Box>
    </>
  );
}

/** The lengths a timer is offered in, in minutes. */
const timerMinutes = [5, 15, 25, 45];

/**
 * The timer: a row of lengths to start one, or the one under way with what is
 * left of it, a line that runs out with it, a minute more, and its end.
 */
function TimerPart() {
  const session = useSession();
  const look = useLook();
  const timer = useTimer();
  useSeconds(timer !== null);
  const now = Date.now();
  const left = timer ? Math.max(0, Math.min(1, (timer.endsAt - now) / (timer.seconds * 1000))) : 0;
  return (
    <>
      <Divider />
      <SectionHead more={timer ? `until ${new Date(timer.endsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : undefined}>Timer</SectionHead>
      {timer ? (
        <Box key="running" height={look.size.control} flexDirection="row" alignItems="center" gap={look.size.controlGap} initial={{ opacity: 0 }} transition={{ opacity: look.motion.popup }}>
          <Label role="heading" tone="bright" weight={600} flexShrink={0} width={Math.ceil(remaining(timer, now).length * look.type.heading * advance) + 1}>
            {remaining(timer, now)}
          </Label>
          <Box flexGrow={1} flexBasis={0} minWidth={0} height={look.px(4)} radius={look.radius} fill={look.color.fillSelected} clip>
            <Rect width={`${left * 100}%`} height={look.px(4)} fill={look.color.accent} transition={{ fill: look.motion.theme }} />
          </Box>
          <IconButton icon="plus" onPress={() => extendTimer(session, 1)} />
          <IconButton icon="close" onPress={stopTimer} />
        </Box>
      ) : (
        <Box key="lengths" height={look.size.control} flexDirection="row" gap={look.size.controlGap} initial={{ opacity: 0 }} transition={{ opacity: look.motion.popup }}>
          {timerMinutes.map((minutes) => (
            <Button key={minutes} label={`${minutes} min`} flexGrow={1} onPress={() => startTimer(session, minutes)} />
          ))}
        </Box>
      )}
    </>
  );
}

/** How many readings a meter's graph holds. */
const samples = 40;

/** Readings of VALUE as they come, the newest last; kept whether or not SHOWN, drawn anew only while it is. */
function useHistory(value: number | undefined, shown: boolean): readonly number[] {
  const kept = useRef<number[]>([]);
  const last = useRef({ value, shown });
  last.current = { value, shown };
  const [, redraw] = useState(0);
  // One reading a second, whether or not it changed: the graph moves in even time.
  useEffect(() => {
    const timer = setInterval(() => {
      const { value, shown } = last.current;
      if (value === undefined) return;
      kept.current = [...kept.current.slice(1 - samples), value];
      if (shown) redraw((count) => count + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return kept.current;
}

/** A value of the machine's, with its last readings as bars, each 0..1. */
function Meter({ label, value, readings }: { label: string; value: string; readings: readonly number[] }) {
  const look = useLook();
  const height = look.px(32);
  const bar = look.px(4);
  return (
    <Box flexGrow={1} flexBasis={0} flexDirection="column" gap={look.space.sm}>
      <Box flexDirection="row" alignItems="center">
        <Label role="small" tone="dim">
          {label}
        </Label>
        <Box flexGrow={1} />
        <Label role="small" tone="bright">
          {value}
        </Label>
      </Box>
      <Box
        height={height}
        flexDirection="row"
        alignItems="flex-end"
        justifyContent="flex-end"
        fill={look.color.fill}
        border={{ width: 1, color: look.color.divider }}
        radius={innerRadius(look)}
        clip
        paddingX={look.px(3)}
        paddingBottom={2}
      >
        {readings.map((reading, index) => (
          <Rect
            key={index}
            width={bar}
            height={Math.max(1, Math.round(Math.min(1, reading) * (height - 6)))}
            fill={alpha(look.color.accent, 0.45 + 0.45 * ((index + 1) / readings.length))}
            flexShrink={0}
            transition={{ fill: look.motion.theme }}
          />
        ))}
      </Box>
    </Box>
  );
}

/** Bytes a second as a person reads them: "1.2 MB/s", in a slot that keeps its width. */
function rate(bytes: number): string {
  const text = bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB/s` : `${Math.round(bytes / 1024)} kB/s`;
  return text.padStart(9);
}

function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60000);
  return minutes < 1 ? "now" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

/** A notification there has been: under the pointer its time gives way to the mark that takes it off the list. */
function Past({ notice, now, onForget }: { notice: PastNotice; now: number; onForget: () => void }) {
  const look = useLook();
  const { color } = look;
  return (
    <Pressable
      onPress={onForget}
      style={({ hovered, pressed }) => ({
        height: look.px(40),
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: look.space.lg,
        paddingX: look.space.lg,
        radius: innerRadius(look),
        fill: pressed ? color.fillPressed : hovered ? color.fillHover : alpha(color.text, 0),
        transition: { default: look.motion.quick },
      })}
    >
      {({ hovered }) => (
        <>
          <Icon icon={notice.icon ?? "info"} tone="accent" flexShrink={0} />
          <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
            <Label tone="bright">{notice.title}</Label>
            {notice.body !== undefined && (
              <Label role="small" tone="dim">
                {notice.body}
              </Label>
            )}
          </Box>
          {hovered ? (
            <Icon icon="close" size={12} tone="dim" flexShrink={0} />
          ) : (
            <Label role="small" tone="faint" flexShrink={0}>
              {ago(notice.at, now)}
            </Label>
          )}
        </>
      )}
    </Pressable>
  );
}

interface PanelProps {
  usage: ReturnType<typeof useUsage>;
  cpu: readonly number[];
  memory: readonly number[];
}

function Panel({ usage, cpu, memory }: PanelProps) {
  const session = useSession();
  const look = useLook();
  const now = useTime();
  const network = useNetwork();
  const bluetooth = useBluetooth();
  const volume = useVolume();
  const media = useMedia();
  const brightness = useBrightness();
  const clipboard = useClipboard();
  const { recording } = useCapture();
  const { night, quiet, history, output } = session;
  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Escape" || (event.key.toLowerCase() === "n" && event.modifiers.includes("logo"))) session.close();
    else if (event.key === "ISO_Left_Tab" || (event.key === "Tab" && event.modifiers.includes("shift"))) focusPrevious();
    else if (event.key === "Tab") focusNext();
  });

  const inset = 2 * look.px(config.gapsOut);
  const width = Math.min(look.px(panelWidth), output.width - 2 * inset);
  const away = { transform: translate(width + inset + look.px(24), 0) };
  // It leaves for a place further off than it came from: what is seen of its going is the fast first of it.
  const gone = { transform: translate(Math.round(1.25 * (width + inset)), 0) };
  // Moving from the first frame, and slowing all the way in.
  const slide = useMemo(() => tween(0.34, [0.16, 1, 0.3, 1]), []);
  const connected = bluetooth.devices.filter((device) => device.connected).length;
  const wifi = network.wifi;
  const gap = look.space.lg;
  const warmRow = look.size.row + gap;

  return (
    <>
      {/* A press anywhere else puts it away; the desktop behind dims a little. */}
      <Rect
        key="outside"
        y={look.barHeight}
        width={output.width}
        height={output.height - look.barHeight}
        fill={alpha(look.palette.mode === "dark" ? "#000000" : look.color.background, 0.22)}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ opacity: tween(0.3, "ease-out"), fill: look.motion.theme }}
        onPointerDown={session.close}
      />
      <Card
        key="panel"
        variant="popup"
        x={output.width - width - inset}
        y={look.barHeight + inset}
        width={width}
        // As tall as what it holds, up to the screen's own height.
        maxHeight={output.height - look.barHeight - 2 * inset}
        clip
        initial={away}
        exit={gone}
        // A press on the panel between its controls is not a press outside it.
        onPointerDown={() => {}}
        transition={{ default: look.motion.layout, transform: slide, fill: look.motion.theme, border: look.motion.theme }}
      >
        <Part order={0} flexDirection="row" alignItems="center">
          <Box flexDirection="column" flexGrow={1}>
            <Label role="display" tone="bright" weight={600}>
              {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
            </Label>
            <Label tone="dim">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</Label>
          </Box>
          <IconButton
            icon="lock"
            onPress={() => {
              session.close();
              lockSession();
            }}
          />
        </Part>

        <Part order={1} gap={gap} marginTop={look.space.xxl}>
          <Box flexDirection="row" gap={gap}>
            <Tile
              icon={wifi?.enabled ? "wifi4" : "wifiOff"}
              label="Wi-Fi"
              detail={!wifi ? "No adapter" : !wifi.enabled ? "Off" : wifi.level > 0 ? "Connected" : "On"}
              on={Boolean(wifi?.enabled)}
              onPress={() => wifi && void setWifiEnabled(!wifi.enabled)}
              onMore={() => openPopup(session, look, "network")}
            />
            <Tile
              icon={bluetooth.status === "on" ? (connected ? "bluetoothConnected" : "bluetooth") : "bluetoothOff"}
              label="Bluetooth"
              detail={bluetooth.status === "on" ? (connected ? `${connected} connected` : "On") : bluetooth.status === "off" ? "Off" : "None"}
              on={bluetooth.status === "on"}
              onPress={() => {
                if (bluetooth.status === "on" || bluetooth.status === "off") void setBluetoothPower(bluetooth.status === "off");
              }}
              onMore={() => openPopup(session, look, "bluetooth")}
            />
          </Box>
          <Box flexDirection="row" gap={gap}>
            <Tile icon="moon" label="Night light" detail={night.on ? "On" : "Off"} on={night.on} onPress={() => session.setNight({ ...night, on: !night.on })} />
            <Tile icon={quiet ? "bellOff" : "bell"} label="Do not disturb" detail={quiet ? "On" : "Off"} on={quiet} onPress={() => session.setQuiet(!quiet)} />
          </Box>
          <Box flexDirection="row" gap={gap}>
            <Tile icon="camera" label="Picture" detail="Area or window" on={false} onPress={() => session.open({ kind: "capture", mode: "picture" })} />
            <Tile
              icon="circle"
              label={recording ? "Stop" : "Record"}
              detail={recording ? "Recording" : "Area or window"}
              on={recording !== null}
              onPress={() => (recording ? void stopRecording(session) : session.open({ kind: "capture", mode: "recording" }))}
            />
          </Box>
        </Part>

        {/* The night light's warmth: the row opens under the tiles while it is on. */}
        <Box flexShrink={0} height={night.on ? warmRow : 0} opacity={night.on ? 1 : 0} clip transition={{ default: look.motion.layout, opacity: look.motion.popup }}>
          <Box height={look.size.row} marginTop={gap} flexDirection="row" alignItems="center" gap={look.size.controlGap} flexShrink={0}>
            <Box width={look.size.control} height={look.size.control} flexShrink={0} alignItems="center" justifyContent="center">
              <Icon icon="moon" tone="dim" />
            </Box>
            <LevelSlider value={night.warmth} onChange={(value) => session.setNight({ on: true, warmth: Math.round(value * 20) / 20 })} />
            <Label tone="bright" width={Math.ceil("4000 K".length * look.type.body * advance) + 1} align="end">
              {`${Math.round(nightKelvin(night) / 50) * 50} K`}
            </Label>
          </Box>
        </Box>

        <Part order={2}>
          <Divider />
          <SectionHead more="Devices" onMore={() => openPopup(session, look, "audio")}>
            Sound
          </SectionHead>
          {volume ? (
            <LevelRow icon={volumeGlyph(volume.volume, volume.muted)} value={volume.volume} muted={volume.muted} onChange={setVolume} onMute={toggleMute} />
          ) : (
            <Label tone="dim">No sound output.</Label>
          )}
          {/* A screen with a backlight of its own: its brightness, under the volume and laid out as it is. */}
          {brightness && (
            <Box height={look.size.row} marginTop={look.space.sm} flexShrink={0} flexDirection="row" alignItems="center" gap={look.size.controlGap}>
              <Box width={look.size.control} height={look.size.control} flexShrink={0} alignItems="center" justifyContent="center">
                <Icon icon="sun" tone="dim" />
              </Box>
              <LevelSlider value={brightness.percent / 100} onChange={(level) => setBrightness(Math.round(level * 100))} />
              <Label tone="bright" width={Math.ceil("Muted".length * look.type.body * advance) + 1} align="end">
                {`${brightness.percent}%`}
              </Label>
            </Box>
          )}
        </Part>

        {media && (
          <Part key="playing" order={3}>
            <Playing media={media} />
          </Part>
        )}

        <Part order={3}>
          <TimerPart />
        </Part>

        {clipboard.history.length > 0 && (
          <Part key="clipboard" order={4}>
            <Clips history={clipboard.history} copy={clipboard.copy} />
          </Part>
        )}

        <Part order={4}>
          <Divider />
          <SectionLabel>System</SectionLabel>
          <Box flexDirection="row" gap={look.space.xl}>
            <Meter label="Processor" value={usage ? `${Math.round(usage.cpu)}%` : "…"} readings={cpu} />
            <Meter label="Memory" value={usage ? `${usage.memoryUsed.toFixed(1)} GiB` : "…"} readings={memory} />
          </Box>
          <Box height={look.px(22)} marginTop={look.space.md} flexDirection="row" alignItems="center" gap={look.space.xl}>
            <Label role="small" tone="dim" width={look.px(52)}>
              Disk
            </Label>
            <Box flexGrow={1} height={look.px(4)} radius={look.radius} fill={look.color.fillSelected} clip>
              <Rect width={`${usage && usage.diskTotal > 0 ? (100 * usage.diskUsed) / usage.diskTotal : 0}%`} height={look.px(4)} fill={look.color.accent} transition={{ default: look.motion.layout, fill: look.motion.theme }} />
            </Box>
            <Label role="small" tone="bright">
              {usage && usage.diskTotal > 0 ? `${usage.diskUsed} of ${usage.diskTotal} GiB` : "…"}
            </Label>
          </Box>
          <Box height={look.px(22)} flexDirection="row" alignItems="center" gap={look.space.xl}>
            <Label role="small" tone="dim" width={look.px(52)}>
              Network
            </Label>
            <Box flexGrow={1} />
            <Label role="small" tone="bright">
              {usage ? `↓${rate(usage.down)}  ↑${rate(usage.up)}` : "…"}
            </Label>
          </Box>
        </Part>

        <Part order={5} flexShrink={1}>
          <Divider />
          <SectionHead more={history.length > 0 ? "Clear" : undefined} onMore={session.clearHistory}>
            Notifications
          </SectionHead>
          {history.length === 0 ? (
            <Box height={look.size.row} flexShrink={0} flexDirection="row" alignItems="center" gap={look.space.lg}>
              <Icon icon={quiet ? "bellOff" : "bell"} tone="faint" />
              <Label tone="dim">{quiet ? "None kept. Do not disturb is on." : "None yet."}</Label>
            </Box>
          ) : (
            // The rows run to the panel's own inset on each side: their wash under the pointer is as wide as a tile.
            <Box flexDirection="column" flexShrink={1} clip marginLeft={-look.space.lg} marginRight={-look.space.lg}>
              {history.slice(0, 8).map((notice) => (
                <Past key={notice.id} notice={notice} now={now.getTime()} onForget={() => session.forget(notice.id)} />
              ))}
            </Box>
          )}
        </Part>
      </Card>
    </>
  );
}

export function Center() {
  const { surface } = useSession();
  const shown = surface?.kind === "center";
  // The meters' readings are kept while the panel is away, so it opens with their last minute drawn.
  const usage = useUsage();
  const cpu = useHistory(usage ? usage.cpu / 100 : undefined, shown);
  const memory = useHistory(usage ? usage.memoryUsed / usage.memoryTotal : undefined, shown);
  return <Screen>{shown && <Panel usage={usage} cpu={cpu} memory={memory} />}</Screen>;
}
