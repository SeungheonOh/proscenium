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
import { Box, instant, paintShader, Rect, scale, Screen, tween, useClipboard, useKeyboardGrab, type BoxProps, type Motion, type StageKeyEvent } from "proscenium";
import { focusNext, focusPrevious, Pressable } from "proscenium/ui";
import { useTime } from "../lib/system/clock.js";
import { mediaCommand, useMedia, type MediaInfo } from "../lib/system/media.js";
import { stopRecording, useCapture } from "./Capture.js";
import { openPopup } from "./launcher/actions.js";
import { lockSession } from "./Lock.js";
import { Expand } from "./Reveal.js";
import { IconButton, LevelRow, LevelSlider, PanelScroll, volumeGlyph } from "./popups/parts.js";
import { nightKelvin, nightTint, useHistory as useNoticeHistory, useSession, useSurfaceIs, type PastNotice } from "./session.js";
import { alpha, iconSize, measureMonospace, useLook } from "./style.js";
import { setBluetoothPower, useBluetooth } from "./system/bluetooth.js";
import { setDisplayBrightness, setOutputMuted, setOutputVolume, useDisplayBrightness, useOutputVolume } from "./system/levels.js";
import { setWifiEnabled, useNetwork } from "./system/network.js";
import { useUsage } from "./system/usage.js";
import { extendTimer, remaining, startTimer, stopTimer, useSeconds, useTimer } from "./Timer.js";
import { Button, Card, cardBorderWidth, Divider, Icon, innerRadius, Label, ProgressBar, SectionLabel, type GlyphName } from "./ui.js";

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

// Made once: a formatter costs milliseconds to make, which toLocaleTimeString pays on every call.
const clockFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** The night light, over everything the shell draws: mounted last. */
export function NightLight() {
  const { night, output } = useSession();
  const look = useLook();
  const { bare } = useCapture();
  // Lifted for a picture and put back as it was, at once; changed by hand, it eases.
  const lifted = useRef(false);
  const jump = bare || lifted.current || look.reduced;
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

/** MOTION, starting DELAY seconds later. */
function later(motion: Motion, delay: number): Motion {
  return delay <= 0 || motion.type === "instant" ? motion : { ...motion, delay: (motion.delay ?? 0) + delay };
}

/**
 * One part of the panel. The parts fade in as the card comes, each a moment
 * after the one above it, so the panel fills from its top as it comes to rest.
 */
function Part({ order, children, ...box }: { order: number; children: ReactNode } & BoxProps) {
  const look = useLook();
  const arrive = useMemo(() => later(look.motion.contentFade, 0.02 * order), [order, look]);
  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      initial={{ opacity: 0 }}
      // A part moves to its new place when one above it grows.
      transition={{ default: look.motion.layout, opacity: arrive }}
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
 * One of the panel's switches, after the shell's buttons: off, a wash and a
 * hairline; on, filled with the text's ink, as every switch that is on is (the
 * accent is for focus). Under the pointer, or the keyboard, a wash of its own
 * ink; held, more. With more behind it, its end is a second button that
 * goes there.
 */
function Tile({ icon, label, detail, on, onPress, onMore }: TileProps) {
  const look = useLook();
  const { color } = look;
  const ink = on ? color.background : color.text;
  // Washes over the tile's own fill: the ink it is written in, thinned.
  const wash = (hovered: boolean, pressed: boolean) => alpha(ink, pressed ? 0.16 : hovered ? 0.08 : 0);
  // What is written on the tile turns with its fill, in the same time.
  const turn = { color: look.motion.control };
  return (
    <Box
      height={look.px(52)}
      flexGrow={1}
      flexBasis={0}
      flexDirection="row"
      radius={innerRadius(look)}
      clip
      fill={on ? color.value : color.fill}
      border={{ width: 1, color: on ? color.value : color.line }}
      transition={{ default: look.motion.control }}
    >
      <Pressable
        onPress={onPress}
        focusable
        style={({ hovered, pressed, focusVisible }) => ({
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: look.space.lg,
          paddingLeft: look.space.xl,
          paddingRight: onMore ? look.space.sm : look.space.xl,
          cursor: "pointer",
          fill: wash(hovered || focusVisible, pressed),
          transform: scale(pressed ? 0.97 : 1),
          transition: { default: look.motion.control, transform: look.motion.press },
        })}
      >
        <Icon icon={icon} size={iconSize.body} color={ink} flexShrink={0} transition={turn} />
        <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
          <Label weight={600} color={on ? color.background : color.bright} transition={turn}>
            {label}
          </Label>
          <Label role="small" color={on ? alpha(color.background, 0.72) : color.dim} transition={turn}>
            {detail}
          </Label>
        </Box>
      </Pressable>
      {onMore && (
        <>
          <Rect width={1} marginTop={look.space.lg} marginBottom={look.space.lg} fill={alpha(ink, 0.22)} transition={{ default: look.motion.control }} />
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
              transform: scale(pressed ? 0.97 : 1),
              transition: { default: look.motion.control, transform: look.motion.press },
            })}
          >
            <Icon icon="chevronRight" size={iconSize.body} color={on ? alpha(color.background, 0.8) : color.dim} transition={turn} />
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
              // A text link of a card: the quiet label ink, full ink under the pointer (the lead's colour roles).
              <Label role="caption" tone={hovered || focusVisible ? "bright" : "dim"} weight={600}>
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
      <Box flexDirection="column">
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
                <Box opacity={copied === text || hovered ? 1 : 0} transition={{ opacity: look.motion.quick }} flexShrink={0}>
                  <Label role="small" tone={copied === text ? "green" : "dim"} flexShrink={0}>
                    {copied === text ? "Copied" : "Copy"}
                  </Label>
                </Box>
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
      <SectionHead more={timer ? `until ${clockFormat.format(timer.endsAt)}` : undefined}>Timer</SectionHead>
      {timer ? (
        <Box key="running" height={look.size.control} flexDirection="row" alignItems="center" gap={look.size.controlGap} initial={{ opacity: 0 }} transition={{ opacity: look.motion.popup }}>
          <Label role="heading" tone="bright" weight={600} flexShrink={0} width={measureMonospace(remaining(timer, now), look.type.heading) + 1}>
            {remaining(timer, now)}
          </Label>
          <Box flexGrow={1} flexBasis={0} minWidth={0}>
            <ProgressBar
              value={left}
              max={1}
              width="100%"
              height={look.px(4)}
              fillColor={look.color.value}
              trackColor={look.color.fillSelected}
              radius={look.radius}
            />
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

/** Readings of VALUE sampled once per second while SHOWN is true. */
function useHistory(value: number | undefined, shown: boolean): readonly number[] {
  const kept = useRef<number[]>([]);
  const last = useRef(value);
  last.current = value;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!shown) return;
    const timer = setInterval(() => {
      if (last.current === undefined) return;
      kept.current = [...kept.current.slice(1 - samples), last.current];
      redraw((count) => count + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [shown]);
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
        border={{ width: 1, color: look.color.hairline }}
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
            fill={alpha(look.color.value, 0.3 + 0.5 * ((index + 1) / readings.length))}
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

/**
 * A notification there has been: under the pointer its time gives way to the mark that takes it off the list. One that
 * came while the panel is open is marked new.
 */
function Past({ notice, now, fresh, onForget }: { notice: PastNotice; now: number; fresh: boolean; onForget: () => void }) {
  const look = useLook();
  const { color } = look;
  const dot = look.px(6);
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
        transition: { default: look.motion.control },
      })}
    >
      {({ hovered }) => (
        <>
          <Icon icon={notice.icon ?? (notice.urgency === 2 ? "alert" : "info")} color={notice.urgency === 2 ? color.urgent : color.dim} flexShrink={0} />
          <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
            <Label tone="bright">{notice.title}</Label>
            {notice.body !== undefined && (
              <Label role="small" tone="dim">
                {notice.body}
              </Label>
            )}
          </Box>
          {hovered ? (
            <Icon icon="close" size={iconSize.small} tone="dim" flexShrink={0} />
          ) : (
            <Box flexDirection="row" alignItems="center" gap={look.space.md} flexShrink={0}>
              {fresh && <Rect width={dot} height={dot} radius={dot / 2} fill={color.current} interactive={false} transition={{ fill: look.motion.theme }} />}
              <Label role="small" tone="dim">
                {ago(notice.at, now)}
              </Label>
            </Box>
          )}
        </>
      )}
    </Pressable>
  );
}

/** How many notifications the panel lists. */
const pastShown = 8;
/** Rows going together go top first, the last no later than this after the first, as the cards do. */
const staggerMost = 0.12;

/**
 * The notifications there have been, the newest first. A row goes as a card
 * does, fading as it closes up, and the rows under it glide up; one that comes
 * while the panel is open opens its place at the top, marked new. Clear takes
 * them all, top first, each a moment after the one above. Only whole rows are
 * shown, as many as the screen leaves room for, and a count of the rest under
 * them: on a short screen the panel's edge never cuts a row. SLACK is how much
 * shorter the panel is than it may be: the room the list could still take.
 */
function History({ history, quiet, now, slack }: { history: readonly PastNotice[]; quiet: boolean; now: number; slack: number }) {
  const session = useSession();
  const look = useLook();
  const row = look.px(40);
  const countLine = look.px(22);
  // What was there as the panel opened comes with it; what comes later arrives, and stays marked new.
  const known = useRef<Set<number> | null>(null);
  known.current ??= new Set(history.map((notice) => notice.id));
  // Measured as it is laid out, and settled before the frame is drawn (onLayout's renders join it): no row is cut first.
  const [laid, setLaid] = useState<number | null>(null);
  const room = laid === null ? Infinity : laid + slack;
  const listed = history.slice(0, pastShown);
  const fits = listed.length * row <= room && history.length <= pastShown ? listed.length : Math.max(0, Math.floor((room - countLine) / row));
  const shown = listed.slice(0, fits);
  const rest = history.length - shown.length;
  // All at once, close behind each other and within a moment, however many.
  const step = shown.length > 1 ? Math.min(0.025, staggerMost / (shown.length - 1)) : 0;
  // Clearing: the rows take their delays first, then go; their room is kept until the last has, and the panel closes
  // up after them.
  const [clearing, setClearing] = useState(false);
  const [holding, setHolding] = useState(0);
  useEffect(() => {
    if (!clearing) return;
    session.clearHistory();
    setClearing(false);
  }, [clearing]);
  useEffect(() => {
    if (!holding) return;
    const out = look.motion.notifyOut;
    const seconds = staggerMost + (out.type === "tween" || out.type === "curve" ? out.duration : 0);
    const timer = setTimeout(() => setHolding(0), seconds * 1000 + 20);
    return () => clearTimeout(timer);
  }, [holding]);
  return (
    <>
      <SectionHead
        more={history.length > 0 ? "Clear" : undefined}
        onMore={() => {
          setHolding(shown.length * row);
          setClearing(true);
        }}
      >
        Notifications
      </SectionHead>
      {/* The rows' list stays, empty or not, so the last rows to go play their going; it does not clip them, as its
          height closes up at once while they glide and fade (the panel's own edge clips a list too long for it). */}
      <Box
        flexDirection="column"
        flexShrink={1}
        minHeight={holding}
        onLayout={(box) => setLaid(box.height)}
      >
        {shown.map((notice, index) => {
          const fresh = !known.current!.has(notice.id);
          return (
            <Box
              key={notice.id}
              height={row}
              flexShrink={0}
              flexDirection="column"
              // One that comes fades in once the rows under it have made its room, as they glide down.
              initial={fresh ? { opacity: 0 } : undefined}
              exit={{ opacity: 0, transition: later(look.motion.notifyOut, clearing ? index * step : 0) }}
              transition={{ default: look.motion.notifyOut, opacity: later(look.motion.notifyIn, fresh ? 0.08 : 0) }}
            >
              <Past notice={notice} now={now} fresh={fresh} onForget={() => session.forget(notice.id)} />
            </Box>
          );
        })}
      </Box>
      {rest > 0 && !holding && (
        <Box key="rest" height={countLine} flexShrink={0} justifyContent="center">
          <Label role="small" tone="dim">{`${rest} more`}</Label>
        </Box>
      )}
      {history.length === 0 && !holding && (
        <Box
          key="none"
          height={look.size.row}
          flexShrink={0}
          flexDirection="row"
          alignItems="center"
          gap={look.space.lg}
          // Once the last row has gone; a panel opening on an empty list has it at once.
          initial={known.current.size > 0 ? { opacity: 0 } : undefined}
          transition={{ opacity: look.motion.notifyIn }}
        >
          <Icon icon={quiet ? "bellOff" : "bell"} tone="faint" />
          <Label tone="dim">{quiet ? "None kept. Do not disturb is on." : "None yet."}</Label>
        </Box>
      )}
    </>
  );
}

/**
 * The sound (and display) section: its own component, so a slider moving re-renders the section and not the panel.
 */
function SoundPart() {
  const session = useSession();
  const look = useLook();
  const volume = useOutputVolume();
  const brightness = useDisplayBrightness();
  return (
    <Part order={2}>
      <Divider />
      {/* The display's brightness shares the section where there is one: its title says so. */}
      <SectionHead more="Devices" onMore={() => openPopup(session, look, "audio")}>
        {brightness ? "Sound & display" : "Sound"}
      </SectionHead>
      {volume ? (
        <LevelRow icon={volumeGlyph(volume.volume, volume.muted)} value={volume.volume} muted={volume.muted} onChange={(level) => setOutputVolume(level, false)} onMute={() => setOutputMuted(!volume.muted, volume.muted)} />
      ) : (
        <Label tone="dim">No sound output.</Label>
      )}
      {/* A screen with a backlight of its own: its brightness, under the volume and laid out as it is. */}
      {brightness && (
        <Box height={look.size.row} marginTop={look.space.sm} flexShrink={0} flexDirection="row" alignItems="center" gap={look.size.controlGap}>
          <Box width={look.size.control} height={look.size.control} flexShrink={0} alignItems="center" justifyContent="center">
            <Icon icon="sun" tone="dim" />
          </Box>
          <LevelSlider value={brightness.percent / 100} onChange={(level) => setDisplayBrightness(Math.round(level * 100))} />
          <Label tone="bright" width={measureMonospace("4000 K", look.type.body) + 1} align="end">
            {`${brightness.percent}%`}
          </Label>
        </Box>
      )}
    </Part>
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
  const media = useMedia();
  const clipboard = useClipboard();
  const { recording } = useCapture();
  const history = useNoticeHistory();
  const { night, quiet, output } = session;
  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Escape" || (event.key.toLowerCase() === "n" && event.modifiers.includes("logo"))) session.close();
    else if (event.key === "ISO_Left_Tab" || (event.key === "Tab" && event.modifiers.includes("shift"))) focusPrevious();
    else if (event.key === "Tab") focusNext();
  });

  // It hangs from the bar at the right as a bar panel does, the same margin from the bar and the screen's side.
  const inset = look.size.edgeMargin;
  const width = Math.min(look.px(panelWidth), output.width - 2 * inset);
  // Every card's coming and going: from a little smaller and faint, grown from its corner under the bar; it goes quicker.
  const shrunk = { opacity: 0, transform: scale(0.97) };
  const connected = bluetooth.devices.filter((device) => device.connected).length;
  const wifi = network.wifi;
  const gap = look.space.lg;
  const warmRow = look.size.row + gap;
  const tallest = output.height - look.barHeight - 2 * inset;
  const cardPad = look.size.popupPad + cardBorderWidth("popup");
  const [laidHeight, setLaidHeight] = useState(tallest);

  return (
    <>
      <Rect
        key="outside"
        y={look.barHeight}
        width={output.width}
        height={output.height - look.barHeight}
        fill={alpha(look.color.background, 0)}
        onPointerDown={session.close}
      />
      <Card
        key="panel"
        variant="popup"
        x={output.width - width - inset}
        y={look.barHeight + inset}
        width={width}
        padding={cardPad}
        // As tall as what it holds, up to the screen's own height.
        maxHeight={tallest}
        onLayout={(box) => setLaidHeight(box.height)}
        clip
        originX={1}
        originY={0}
        transform={scale(1)}
        initial={shrunk}
        exit={{ ...shrunk, transition: look.motion.popupOut }}
        // A press on the panel between its controls is not a press outside it.
        onPointerDown={() => {}}
        transition={{ default: look.motion.layout, opacity: look.motion.popupIn, transform: look.motion.popupIn, fill: look.motion.theme, border: look.motion.theme }}
      >
        <PanelScroll maxHeight={Math.max(look.px(120), tallest - 2 * cardPad)}>
          <Part order={0} flexDirection="row" alignItems="center">
            <Box flexDirection="column" flexGrow={1}>
              <Label role="display" tone="bright" weight={600}>
                {clockFormat.format(now)}
              </Label>
              <Label tone="dim">{dateFormat.format(now)}</Label>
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

          {/* The night light's warmth expands smoothly under the tiles while it is on. */}
          <Expand open={night.on} axis="y" size={warmRow} motion={look.motion.layout}>
            <Box height={look.size.row} marginTop={gap} flexDirection="row" alignItems="center" gap={look.size.controlGap} flexShrink={0}>
              <Box width={look.size.control} height={look.size.control} flexShrink={0} alignItems="center" justifyContent="center">
                <Icon icon="moon" tone="dim" />
              </Box>
              <LevelSlider value={night.warmth} onChange={(value) => session.setNight({ on: true, warmth: Math.round(value * 20) / 20 })} />
              <Label tone="bright" width={measureMonospace("4000 K", look.type.body) + 1} align="end">
                {`${Math.round(nightKelvin(night) / 50) * 50} K`}
              </Label>
            </Box>
          </Expand>

          <SoundPart />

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
              <Box flexGrow={1} flexBasis={0} minWidth={0}>
                <ProgressBar
                  value={usage ? usage.diskUsed : 0}
                  max={usage && usage.diskTotal > 0 ? usage.diskTotal : 1}
                  width="100%"
                  height={look.px(4)}
                  fillColor={look.color.value}
                  trackColor={look.color.fillSelected}
                  radius={look.radius}
                  motion={look.motion.layout}
                />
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
            <History history={history} quiet={quiet} now={now.getTime()} slack={tallest - laidHeight} />
          </Part>
        </PanelScroll>
      </Card>
    </>
  );
}

export function Center() {
  const shown = useSurfaceIs((surface) => surface?.kind === "center");
  const usage = useUsage(shown);
  const cpu = useHistory(usage ? usage.cpu / 100 : undefined, shown);
  const memory = useHistory(usage ? usage.memoryUsed / usage.memoryTotal : undefined, shown);
  return <Screen>{shown && <Panel usage={usage} cpu={cpu} memory={memory} />}</Screen>;
}
