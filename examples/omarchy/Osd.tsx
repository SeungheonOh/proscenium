/**
 * What just changed, said once and low on the screen, as Omarchy's OSD: the
 * level a volume or brightness key changed, or the wheel over the bar's volume,
 * with its glyph, a bar and the percentage ("Muted" beside a dimmed bar, as the
 * audio popup says it); or the layout a workspace was just given, with its
 * glyph and name. One card for all of them: what comes next takes the card
 * over where it stands. It is only seen: it takes no pointer and no keys, and
 * fades by itself.
 */

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Box, Rect, Screen, translate, useOutputs } from "proscenium";
import type { Level } from "../components/LevelIndicator.js";
import { useBrightness } from "../lib/system/brightness.js";
import { useVolume } from "../lib/system/sound.js";
import { useMeta } from "../meta/MetaProvider.js";
import { useWorkspaces } from "./Desk.js";
import { layoutGlyphs, layoutNames, layouts, type Layout } from "./layouts.js";
import { volumeGlyph } from "./popups/parts.js";
import { useSession } from "./session.js";
import { alpha, useLook } from "./style.js";
import { advance, inkShift, inkTop, inkWidth, placed } from "./system/glyphs.js";
import { Card, Glyph, glyph, Label, type GlyphName } from "./ui.js";

/** What the OSD says: a level, or a workspace's new layout. */
type Shown = { kind: "level"; level: Level } | { kind: "layout"; layout: Layout };

/** What a level shows as: its glyph, how full its bar is (0..1), and whether it is muted. */
interface Reading {
  icon: GlyphName;
  value: number;
  off: boolean;
}

const widestInk = (icons: readonly GlyphName[]) => Math.max(...icons.map((icon) => inkWidth(glyph[icon])));
const levelInk = widestInk(["volumeHigh", "volumeMedium", "volumeLow", "volumeMute", "sun"]);
const layoutInk = widestInk(layouts.map((layout) => layoutGlyphs[layout]));
const longestName = Math.max(...layouts.map((layout) => layoutNames[layout].length));

function useReading(level: Level | null): Reading | null {
  const volume = useVolume();
  const brightness = useBrightness();
  if (level === null) return null;
  if (level === "brightness") return brightness && { icon: "sun", value: brightness.percent / 100, off: false };
  return volume && { icon: volumeGlyph(volume.volume, volume.muted), value: Math.min(volume.volume, 1), off: volume.muted };
}

/** The card's measures, Omarchy's: 16 around and between, a bar of 142 by 6, 67 above the screen's bottom. */
function useMeasures() {
  const look = useLook();
  const scale = useOutputs()[0]?.scale ?? 1;
  const edge = 2;
  const pad = look.px(16);
  const iconSize = look.type.displayLarge;
  // The icon's room is the widest ink of the glyphs a level shows, so the bar stays put whichever shows.
  const iconSlot = Math.ceil(levelInk * iconSize);
  const barWidth = look.px(142);
  // As wide as the longer of "100%" and "Muted", so the card keeps its width.
  const valueSlot = Math.ceil("Muted".length * look.type.title * advance) + 1;
  return {
    scale,
    edge,
    pad,
    iconSize,
    iconSlot,
    barWidth,
    barHeight: look.px(6),
    valueSlot,
    line: iconSize,
    width: 2 * edge + 2 * pad + iconSlot + pad + barWidth + pad + valueSlot,
    height: 2 * edge + 2 * pad + iconSize,
  };
}

type Measures = ReturnType<typeof useMeasures>;

/** A large glyph in a slot SLOT wide: its cell is wider than its ink, and its margins take the rest back. */
function OsdGlyph({ icon, slot, off = false, measures }: { icon: GlyphName; slot: number; off?: boolean; measures: Measures }) {
  const { iconSize, line, scale } = measures;
  const trim = (Math.round(iconSize * 1.25) - slot) / 2;
  const shift = Math.round(inkShift(glyph[icon]) * iconSize * scale) / scale;
  return (
    <Glyph
      icon={icon}
      size={28}
      tone={off ? "dim" : "text"}
      marginLeft={-Math.floor(trim)}
      marginRight={-Math.ceil(trim)}
      {...placed(inkTop(line, iconSize, scale), shift)}
    />
  );
}

function LevelContent({ reading, measures }: { reading: Reading; measures: Measures }) {
  const look = useLook();
  const { color } = look;
  const { barWidth, barHeight, line, valueSlot, scale } = measures;
  return (
    <>
      <OsdGlyph icon={reading.icon} slot={measures.iconSlot} off={reading.off} measures={measures} />
      <Box width={barWidth} height={barHeight} marginTop={Math.round((line - barHeight) / 2)}>
        <Rect
          position="absolute"
          x={0}
          y={0}
          width={barWidth}
          height={barHeight}
          radius={look.radius}
          fill={alpha(color.text, 0.45)}
        />
        <Rect
          position="absolute"
          x={0}
          y={0}
          width={Math.round(barWidth * reading.value)}
          height={barHeight}
          radius={look.radius}
          fill={color.accent}
          opacity={reading.off ? 0.35 : 1}
          transition={{ default: look.motion.quick, fill: look.motion.theme }}
        />
      </Box>
      <Label
        role="title"
        weight={700}
        tone={reading.off ? "dim" : "text"}
        width={valueSlot}
        align="end"
        {...placed(inkTop(line, look.type.title, scale))}
      >
        {reading.off ? "Muted" : `${Math.round(reading.value * 100)}%`}
      </Label>
    </>
  );
}

/** A layout's glyph and name, in the middle of the card; the name's room is the longest name's, so the glyph stays put. */
function LayoutContent({ layout, measures }: { layout: Layout; measures: Measures }) {
  const look = useLook();
  const { iconSize, line, scale } = measures;
  return (
    <>
      <OsdGlyph icon={layoutGlyphs[layout]} slot={Math.ceil(layoutInk * iconSize)} measures={measures} />
      <Label
        role="title"
        weight={700}
        width={Math.ceil(longestName * look.type.title * advance) + 1}
        {...placed(inkTop(line, look.type.title, scale))}
      >
        {layoutNames[layout]}
      </Label>
    </>
  );
}

function OsdCard({ shown }: { shown: Shown }) {
  const look = useLook();
  const { color } = look;
  const { output } = useSession();
  const measures = useMeasures();
  const reading = useReading(shown.kind === "level" ? shown.level : null);
  // What the card arrives with arrives with it; what takes the card over later fades in.
  const arrived = useRef(false);
  useEffect(() => {
    arrived.current = true;
  }, []);
  if (shown.kind === "level" && !reading) return null;

  const { edge, pad, width, height } = measures;
  const away = { opacity: 0, transform: translate(0, 6) };
  let content: ReactNode;
  if (shown.kind === "layout") content = <LayoutContent layout={shown.layout} measures={measures} />;
  else if (reading) content = <LevelContent reading={reading} measures={measures} />;

  return (
    <Card
      variant="popup"
      interactive={false}
      x={Math.round((output.width - width) / 2)}
      y={output.height - look.px(67) - height}
      width={width}
      height={height}
      padding={0}
      fill={alpha(color.background, 0.97)}
      initial={away}
      exit={away}
      transition={{
        opacity: look.motion.popup,
        transform: look.motion.popup,
        fill: look.motion.theme,
        border: look.motion.theme,
      }}
    >
      {/* What was said goes at once and the next comes up from faint in its place: the two are never read at
          once, and the card is never empty. */}
      <Box
        key={shown.kind === "level" ? `level.${shown.level}` : `layout.${shown.layout}`}
        position="absolute"
        x={0}
        y={0}
        width={width}
        height={height}
        // The border is drawn inside the card's box, not laid out: the padding counts it.
        padding={edge + pad}
        flexDirection="row"
        alignItems="flex-start"
        justifyContent="center"
        gap={pad}
        initial={arrived.current ? { opacity: 0.3 } : undefined}
        transition={{ opacity: look.motion.quick }}
      >
        {content}
      </Box>
    </Card>
  );
}

/** How long what was flashed from here stays, as the keys' level does. */
const flashMilliseconds = 1300;

let flashed: Shown | null = null;
let flashTimer: NodeJS.Timeout | null = null;
const flashListeners = new Set<() => void>();

function setFlashed(shown: Shown | null): void {
  flashed = shown;
  for (const listener of flashListeners) listener();
}

/** Shows SHOWN for a moment, in place of whatever the OSD shows. */
function flash(shown: Shown): void {
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => setFlashed(null), flashMilliseconds);
  setFlashed(shown);
}

/** Shows LEVEL for a moment: for what changes a level other than a key. */
export function flashLevel(level: Level): void {
  flash({ kind: "level", level });
}

function subscribeFlash(listener: () => void): () => void {
  flashListeners.add(listener);
  return () => flashListeners.delete(listener);
}

/** Puts the level a key holds on show back in front each time the key changes it, over whatever else was said since. */
function KeyLevel({ level }: { level: Level }) {
  const reading = useReading(level);
  const state = reading && `${reading.value} ${reading.off}`;
  useEffect(() => flash({ kind: "level", level }), [level, state]);
  return null;
}

/**
 * Says the layout the workspace with the keyboard was just given, whichever way
 * it was given: only a change seen happening, so nothing is said
 * when the shell starts or another workspace takes the keyboard.
 */
function useLayoutFlash(): void {
  const { keyRoom } = useMeta();
  const { layout } = useWorkspaces();
  const last = useRef<{ room: number | null; layout: Layout | null } | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = { room: keyRoom, layout };
    if (before && layout && before.layout && before.room === keyRoom && before.layout !== layout) {
      flash({ kind: "layout", layout });
    }
  }, [keyRoom, layout]);
}

/** Shows LEVEL while a key has just changed it, or what was flashed since; nothing otherwise. */
export function Osd({ level }: { level: Level | null }) {
  const own = useSyncExternalStore(subscribeFlash, () => flashed);
  useLayoutFlash();
  const shown: Shown | null = own ?? (level ? { kind: "level", level } : null);
  return (
    <Screen>
      {level && <KeyLevel level={level} />}
      {shown && <OsdCard key="osd" shown={shown} />}
    </Screen>
  );
}
