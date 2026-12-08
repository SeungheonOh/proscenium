/**
 * What just changed, said once and low on the screen, as Omarchy's OSD
 * (plugins/osd): a level a key changed, with its glyph, a bar and the
 * percentage (volume, the display's and the keyboard's backlight), or a
 * glyph and a few words (the microphone muted, the track a media key went
 * to, notifications silenced). One card for all of
 * them: a key pressed again keeps it up and moves its bar, and what comes
 * next takes the card over where it stands, its content crossfading and its
 * width gliding to the new content's. The volume muted says so: its glyph,
 * its bar drained to a trace of where it was, and "Muted" for the number. It
 * is only seen: it takes no pointer and no keys, and goes 1.2 s after the
 * last change; a key pressed as it goes brings it back from where it is.
 *
 * OsdKeys binds the keys of default/hypr/bindings/media.lua; system/levels.ts
 * does what they do. OMARCHY_OSD_FIXTURE=1 shows it without hardware.
 */

import { useEffect, useRef, useState } from "react";
import { Box, Screen, Shortcut, Text, instant, scale, type Motion } from "proscenium";
import type { Level } from "../components/LevelIndicator.js";
import { mediaCommand, readMedia, type MediaInfo } from "../lib/system/media.js";
import { useSession } from "./session.js";
import { alpha, faint, measureMonospace, revealAfter, useLook, type Look } from "./style.js";
import {
  stepBrightness,
  stepKeyboard,
  stepVolume,
  toggleMicrophone,
  useDisplayBrightness,
  useOutputVolume,
  type LevelReading,
} from "./system/levels.js";
import { inkShift, inkTop, inkWidth, placed } from "./system/glyphs.js";
import { createProcessStore } from "./system/store.js";
import { Card, cardBorderWidth, glyph, ProgressBar } from "./ui.js";

/** The glyphs a level shows: its column is as wide as the widest, so the bar keeps its place. */
const levelMarks = [glyph.speakerHigh, glyph.speakerMuted, glyph.monitor, glyph.keyboard];

/** What the OSD says: a level with its bar, or a glyph and words. KIND names what it is about, for the morph. */
export type Shown =
  | { kind: string; mark: string; percent: number; muted?: boolean }
  | { kind: string; mark: string; message: string; media?: boolean };

/**
 * What comes in where something else was, as the card changes what it says: it waits until what was there is gone,
 * so the two are never read over each other.
 */
function swapIn(look: Look): Motion {
  const out = look.motion.contentOut;
  const gone = out.type === "tween" || out.type === "curve" ? out.duration : 0;
  const fade = look.motion.contentFade;
  return gone > 0 && fade.type !== "instant" ? { ...fade, delay: (fade.delay ?? 0) + gone } : fade;
}

/** How long what was said stays after the last change (Osd.qml duration). */
const showMilliseconds = 1200;


interface FlashState {
  shown: Shown | null;
  timer: NodeJS.Timeout | null;
  liveLevel: Level | null;
}

// Kept on the process: a key pressed during a reload still finds the card and live level it updates.
const flashStore = createProcessStore<FlashState>("omarchyOsd", { shown: null, timer: null, liveLevel: null });

/** Shows SHOWN for 1.2 s, in place of whatever the OSD shows; each call starts the time again. */
export function show(shown: Shown): void {
  const prev = flashStore.get();
  if (prev.timer) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    flashStore.update({ shown: null, timer: null });
  }, showMilliseconds);
  flashStore.update({ shown, timer });
}

/** Shows a glyph and a few words: "Microphone muted", "Notifications silenced". */
export function flashMessage(mark: string, message: string): void {
  show({ kind: `message.${mark}`, mark, message });
}

/** Shows LEVEL as it is now, read from the system as it changes. */
export function flashLevel(level: Level): void {
  flashStore.update({ liveLevel: level });
  show({ kind: `live.${level}`, mark: "", percent: -1 });
}

/** A level as shown: the volume's glyph is the muted one when muted or at 0 (MediaModel.js volumeOsdIcon). */
function showLevel(kind: "volume" | "brightness" | "keyboard", reading: LevelReading | null): void {
  if (!reading) return;
  const muted = kind === "volume" && !!reading.muted;
  const mark =
    kind === "volume"
      ? muted || reading.percent === 0
        ? glyph.speakerMuted
        : glyph.speakerHigh
      : kind === "brightness"
        ? glyph.monitor
        : glyph.keyboard;
  show({ kind, mark, percent: reading.percent, muted });
}

/** The card's measures, Omarchy's (Osd.qml): 16 around and between, a bar of 142 by 6, 67 above the screen's bottom. */
function useMeasures() {
  const look = useLook();
  const iconSize = look.type.displayLarge;
  return {
    edge: cardBorderWidth("popup"),
    pad: look.px(16),
    gap: look.px(16),
    // A glyph beside words reads airier than it measures: the words take two thirds of the gap.
    messageGap: Math.round((look.px(16) * 2) / 3),
    iconSize,
    levelSlot: Math.ceil(Math.max(...levelMarks.map(inkWidth)) * iconSize),
    barWidth: look.px(142),
    barHeight: Math.max(look.px(6), look.space.sm),
    // As wide as "Muted", the longest it says, so the card does not move between 9%, 100% and muted.
    valueSlot: measureMonospace("Muted", look.type.title) + 1,
    textSize: look.type.title,
  };
}
type Measures = ReturnType<typeof useMeasures>;

/** The live reading behind flashLevel. */
function useLive(liveLevel: Level | null): Shown | null {
  const volume = useOutputVolume();
  const brightness = useDisplayBrightness();
  if (liveLevel === "volume" && volume) {
    const percent = Math.round(Math.min(volume.volume, 1) * 100);
    return { kind: "volume", mark: volume.muted || percent === 0 ? glyph.speakerMuted : glyph.speakerHigh, percent, muted: volume.muted };
  }
  if (liveLevel === "brightness" && brightness) return { kind: "brightness", mark: glyph.monitor, percent: brightness.percent };
  return null;
}

/**
 * A large glyph in a column SLOT wide: its cell is wider than its ink, and its margins take the rest back. A new glyph
 * (the volume muted, a level of another kind) crossfades with the one before it in the same place.
 */
function Mark({ mark, slot, m }: { mark: string; slot: number; m: Measures }) {
  const look = useLook();
  const cell = Math.round(m.iconSize * 1.25);
  const trim = (cell - slot) / 2;
  const shift = Math.round(inkShift(mark) * m.iconSize * look.scale) / look.scale;
  const { marginTop, transform } = placed(inkTop(m.iconSize, m.iconSize, look.scale), shift);
  return (
    <Box width={slot} height={m.iconSize} flexShrink={0}>
      <Text
        key={mark}
        position="absolute"
        x={-Math.floor(trim)}
        y={marginTop}
        font={look.font}
        size={m.iconSize}
        width={cell}
        align="center"
        color={look.color.text}
        maxLines={1}
        transform={transform}
        initial={{ opacity: 0 }}
        exit={{ opacity: 0, transition: look.motion.contentOut }}
        transition={{ opacity: swapIn(look), color: look.motion.theme }}
      >
        {mark}
      </Text>
    </Box>
  );
}

/** What the card holds, and how wide that is: WORDS, a message's width as it is set, where it has been measured. */
function contentOf(shown: Shown, m: Measures, words: number | undefined, screenWidth: number, look: Look) {
  if ("percent" in shown) return { width: m.levelSlot + m.gap + m.barWidth + m.gap + m.valueSlot, slot: m.levelSlot };
  const slot = Math.ceil(inkWidth(shown.mark) * m.iconSize);
  const available = screenWidth - 2 * look.size.edgeMargin - 2 * (m.edge + m.pad) - slot - m.messageGap;
  const most = Math.min(look.px(shown.media ? 325 : 190), Math.max(look.px(80), available));
  const width = Math.min(words ?? measureMonospace(shown.message, m.textSize) + 1, most);
  return { width: slot + (shown.message ? m.messageGap + width : 0), slot, words: width };
}

function OsdCard({ shown, up }: { shown: Shown; up: boolean }) {
  const look = useLook();
  const { color } = look;
  const { output } = useSession();
  const m = useMeasures();
  // A message's words as they are set, so the card is as wide as they are and no wider: the same room on each side.
  const [measured, setMeasured] = useState<{ message: string; width: number } | null>(null);
  const message = "message" in shown ? shown.message : "";
  const words = measured && measured.message === message ? Math.ceil(measured.width) : undefined;
  // Up a moment ago: what changes now changes in place. Coming up, it takes the new content's size at once.
  const wasUp = useRef(false);
  const glide = wasUp.current && up;
  wasUp.current = up;

  const content = contentOf(shown, m, words, output.width, look);
  const width = 2 * m.edge + 2 * m.pad + content.width;
  const height = 2 * m.edge + 2 * m.pad + m.iconSize;
  const textTop = Math.floor(inkTop(m.iconSize, m.textSize, look.scale));
  const level = "percent" in shown;
  const muted = level && !!shown.muted;
  const pop = up ? look.motion.popupIn : look.motion.popupOut;
  const contentReveal = revealAfter(look, look.motion.resize, 0.35);
  return (
    <Card
      variant="popup"
      interactive={false}
      x={Math.round((output.width - width) / 2)}
      y={output.height - look.px(67) - height}
      width={width}
      height={height}
      padding={0}
      // What it said a moment ago goes inside its edge as the card narrows to what it says now.
      clip
      originY={1}
      initial={{ opacity: 0, transform: [scale(0.97)] }}
      opacity={up ? 1 : 0}
      transform={[scale(up ? 1 : 0.97)]}
      transition={{
        opacity: pop,
        transform: pop,
        // A new kind of content: the card's edges glide to its width.
        x: glide ? look.motion.resize : instant,
        width: glide ? look.motion.resize : instant,
        fill: look.motion.theme,
        border: look.motion.theme,
      }}
    >
      {message && (
        <Text
          position="absolute"
          x={0}
          y={0}
          font={look.font}
          size={m.textSize}
          weight={700}
          maxLines={1}
          opacity={0}
          interactive={false}
          onLayout={(box) => (measured?.message !== message || measured.width !== box.width) && setMeasured({ message, width: box.width })}
        >
          {message}
        </Text>
      )}
      {/* What it says crossfades with what it said: levels keep their shared bar while distinct messages wait on card resize. */}
      <Box
        key={level ? "level" : `${shown.kind}:${shown.message}`}
        position="absolute"
        x={0}
        y={0}
        width={width}
        height={height}
        padding={m.edge + m.pad}
        flexDirection="row"
        alignItems="flex-start"
        justifyContent="center"
        gap={level ? m.gap : m.messageGap}
        initial={glide ? { opacity: 0 } : undefined}
        exit={{ opacity: 0, transition: look.motion.contentOut }}
        transition={{ opacity: glide ? contentReveal : swapIn(look) }}
      >
        <Mark mark={shown.mark} slot={content.slot} m={m} />
        {"percent" in shown ? (
          <>
            <Box width={m.barWidth} height={m.barHeight} marginTop={Math.round((m.iconSize - m.barHeight) / 2)} flexShrink={0}>
              <ProgressBar
                value={shown.percent}
                max={100}
                width={m.barWidth}
                height={m.barHeight}
                radius={0}
                fillColor={muted ? alpha(color.value, 0.3) : color.value}
                trackColor={color.fillSelected}
                motion={look.motion.slider}
              />
            </Box>
            <Box width={m.valueSlot} height={m.iconSize} flexShrink={0}>
              <Text
                key={muted ? "muted" : "percent"}
                position="absolute"
                x={0}
                y={textTop}
                width={m.valueSlot}
                font={look.font}
                size={m.textSize}
                weight={700}
                color={muted ? faint(look, 1.4) : color.text}
                align="end"
                maxLines={1}
                initial={glide ? { opacity: 0 } : undefined}
                exit={{ opacity: 0, transition: look.motion.contentOut }}
                transition={{ opacity: swapIn(look), color: look.motion.theme }}
              >
                {muted ? "Muted" : `${Math.round(shown.percent)}%`}
              </Text>
            </Box>
          </>
        ) : (
          shown.message && (
            <Text font={look.font} size={m.textSize} weight={700} color={color.text} width={content.words} maxLines={1} marginTop={textTop} transition={{ color: look.motion.theme }}>
              {shown.message}
            </Text>
          )
        )}
      </Box>
    </Card>
  );
}

function LiveProbe({ kind, liveLevel, onChange }: { kind: string; liveLevel: Level | null; onChange: (shown: Shown | null) => void }) {
  const live = useLive(liveLevel);
  useEffect(() => {
    onChange(live);
  }, [live, kind, onChange]);
  return null;
}

/**
 * The OSD itself: what was flashed, while it is. The card stays once it has been up, unseen between, so a key pressed
 * as it goes turns it round where it is rather than starting it over.
 */
export function Osd() {
  const { shown: own, liveLevel } = flashStore.useStore();
  const [live, setLive] = useState<Shown | null>(null);
  const isLive = Boolean(own?.kind.startsWith("live."));
  const shown = isLive ? live : own;
  const last = useRef<Shown | null>(null);
  if (shown) last.current = shown;
  return (
    <Screen>
      {isLive && own && <LiveProbe kind={own.kind} liveLevel={liveLevel} onChange={setLive} />}
      {last.current && <OsdCard key="osd" shown={shown ?? last.current} up={shown !== null} />}
    </Screen>
  );
}

/** What a media key says: the track and its artist, or what it did when the player says nothing (MediaModel.js osdMessage). */
function trackOf(media: MediaInfo | null, fallback: string): string {
  if (!media) return fallback;
  const label = media.title || media.identity;
  if (label && media.artist) return `${label} - ${media.artist}`;
  return label || fallback;
}

/**
 * The keys of default/hypr/bindings/media.lua. They work under the lock too, as Omarchy binds them `locked`;
 * what they show is the world's `<Osd />`, drawn over the lock.
 */
export function OsdKeys() {
  const volume = useOutputVolume();
  const brightness = useDisplayBrightness();
  // Next and Previous wait briefly for the player to report the new track via on-demand D-Bus reads.
  const pollTimers = useRef<NodeJS.Timeout[]>([]);
  const clearPollTimers = () => {
    for (const t of pollTimers.current) clearTimeout(t);
    pollTimers.current = [];
  };
  useEffect(() => clearPollTimers, []);

  const step = (command: "Next" | "Previous") => () => {
    clearPollTimers();
    const mark = command === "Next" ? glyph.next : glyph.previous;
    const label = command === "Next" ? "Next" : "Previous";
    void readMedia().then((current) => {
      if (!current) {
        show({ kind: "media", mark: glyph.mediaNote, message: "Nothing playing", media: true });
        return;
      }
      const before = `${current.player}|${current.title}|${current.artist}`;
      mediaCommand(command, current.player);
      const finish = (latest: MediaInfo | null) => {
        clearPollTimers();
        show({ kind: "media", mark, message: trackOf(latest, label), media: true });
      };
      for (const delay of [150, 450, 900]) {
        const isLast = delay === 900;
        pollTimers.current.push(
          setTimeout(() => {
            void readMedia().then((latest) => {
              const sig = latest ? `${latest.player}|${latest.title}|${latest.artist}` : "";
              if (sig !== before || isLast) finish(latest);
            });
          }, delay),
        );
      }
    });
  };
  const playPause = () => {
    void readMedia().then((current) => {
      if (!current) {
        show({ kind: "media", mark: glyph.mediaNote, message: "Nothing playing", media: true });
        return;
      }
      const playing = current.playing;
      mediaCommand("PlayPause", current.player);
      show({ kind: "media", mark: playing ? glyph.pause : glyph.play, message: trackOf(current, playing ? "Pause" : "Play"), media: true });
    });
  };
  const microphone = () =>
    void toggleMicrophone().then((muted) =>
      muted === null
        ? flashMessage(glyph.microphoneOff, "No microphone found")
        : flashMessage(muted ? glyph.microphoneOff : glyph.microphone, muted ? "Microphone muted" : "Microphone on"),
    );
  const sound = (action: Parameters<typeof stepVolume>[0]) => () => showLevel("volume", stepVolume(action, volume));
  const light = (action: Parameters<typeof stepBrightness>[0]) => () => showLevel("brightness", stepBrightness(action, brightness));
  const keyboard = (action: Parameters<typeof stepKeyboard>[0]) => () => showLevel("keyboard", stepKeyboard(action));

  return (
    <>
      <Shortcut whileLocked keys="XF86AudioRaiseVolume" repeat onPress={sound("raise")} />
      <Shortcut whileLocked keys="XF86AudioLowerVolume" repeat onPress={sound("lower")} />
      <Shortcut whileLocked keys="Alt+XF86AudioRaiseVolume" repeat onPress={sound("+1")} />
      <Shortcut whileLocked keys="Alt+XF86AudioLowerVolume" repeat onPress={sound("-1")} />
      <Shortcut whileLocked keys="XF86AudioMute" onPress={sound("mute")} />
      <Shortcut whileLocked keys="XF86AudioMicMute" onPress={microphone} />

      <Shortcut whileLocked keys="XF86MonBrightnessUp" repeat onPress={light("raise")} />
      <Shortcut whileLocked keys="XF86MonBrightnessDown" repeat onPress={light("lower")} />
      <Shortcut whileLocked keys="Shift+XF86MonBrightnessUp" repeat onPress={light("max")} />
      <Shortcut whileLocked keys="Shift+XF86MonBrightnessDown" repeat onPress={light("min")} />
      <Shortcut whileLocked keys="Alt+XF86MonBrightnessUp" repeat onPress={light("+1")} />
      <Shortcut whileLocked keys="Alt+XF86MonBrightnessDown" repeat onPress={light("-1")} />

      <Shortcut whileLocked keys="XF86KbdBrightnessUp" repeat onPress={keyboard("up")} />
      <Shortcut whileLocked keys="XF86KbdBrightnessDown" repeat onPress={keyboard("down")} />
      {/* A MacBook has no keyboard-backlight keys: Ctrl and the display's keys drive it. */}
      <Shortcut whileLocked keys="Ctrl+XF86MonBrightnessUp" repeat onPress={keyboard("up")} />
      <Shortcut whileLocked keys="Ctrl+XF86MonBrightnessDown" repeat onPress={keyboard("down")} />
      <Shortcut whileLocked keys="XF86KbdLightOnOff" onPress={keyboard("cycle")} />

      <Shortcut whileLocked keys="XF86AudioPlay" onPress={playPause} />
      <Shortcut whileLocked keys="XF86AudioPause" onPress={playPause} />
      <Shortcut whileLocked keys="XF86AudioNext" onPress={step("Next")} />
      <Shortcut whileLocked keys="Alt+XF86AudioPlay" onPress={step("Next")} />
      <Shortcut whileLocked keys="XF86AudioPrev" onPress={step("Previous")} />
      <Shortcut whileLocked keys="Alt+Shift+XF86AudioPlay" onPress={step("Previous")} />
      <Shortcut whileLocked keys="XF86AudioStop" onPress={() => mediaCommand("Stop")} />
    </>
  );
}
