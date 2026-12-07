/**
 * Omarchy World Clock (`elsewhen`) panel: multiple cities with live clocks,
 * phase-tinted cards, relative or UTC offsets, 24-hour daylight strips with
 * interactive time scrubbing, and an inline city search picker.
 */

import { useContext, useEffect, useMemo, useState } from "react";
import { Box, Group, Rect, scale } from "proscenium";
import { Pressable, TextField } from "proscenium/ui";
import { useEscape } from "../launcher/Overlay.js";
import { useSession } from "../session.js";
import { alpha, mouseButton, revealAfter, useLook, type Look } from "../style.js";
import {
  addElsewhenCity,
  cityClock,
  formatScrubDelta,
  removeElsewhenCity,
  searchElsewhenCities,
  toggleHour24,
  toggleOffsetMode,
  useElsewhen,
  type CityClock,
  type DaylightPhase,
} from "../system/elsewhen.js";
import { controlPaint, innerRadius, Label } from "../ui.js";
import {
  ActionButton,
  Caps,
  faint,
  panelGap,
  PanelHeader,
  PanelLive,
  PanelScroll,
  usePanelCursor,
  type CursorTarget,
} from "./parts.js";

const daylightGold = "#E5C736";

function phaseFill(look: Look, phase: DaylightPhase, hot: boolean): string {
  if (hot) return look.color.fillHover;
  if (phase === "day") return alpha(look.color.text, 0.065);
  if (phase === "night") return alpha(look.color.text, 0.02);
  return alpha(look.color.text, 0.042);
}

function HeaderToggle({
  label,
  active = false,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  const look = useLook();
  const live = useContext(PanelLive);
  return (
    <Pressable
      onPress={() => live && onPress()}
      focusable={false}
      style={({ hovered, pressed }) => {
        const paint = controlPaint(look, { hovered, pressed, active });
        return {
          height: look.px(22),
          paddingX: look.space.sm,
          alignItems: "center",
          justifyContent: "center",
          radius: innerRadius(look),
          fill: paint.fill,
          border: { width: 1, color: paint.border },
          transform: scale(paint.scale),
          cursor: "pointer",
          transition: { default: look.motion.control, transform: look.motion.press },
        };
      }}
    >
      <Label role="caption" weight={600} color={active ? look.color.accent : look.color.text}>
        {label}
      </Label>
    </Pressable>
  );
}

function DaylightStrip({
  progress,
  hour,
  minute,
  scrubbed,
  onScrub,
}: {
  progress: number;
  hour: number;
  minute: number;
  scrubbed: boolean;
  onScrub: (deltaMinutes: number) => void;
}) {
  const look = useLook();
  const live = useContext(PanelLive);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const trackH = look.px(4);
  const dot = look.px(7);
  const hitH = dot + look.space.xs;
  const bandX = Math.round(width * 0.25);
  const bandW = Math.round(width * 0.5);
  const markerCenter = Math.round(Math.min(Math.max(progress, 0), 1) * Math.max(0, width - dot) + dot / 2);
  const dayStartHour = hour >= 6 && hour < 18;
  const markerColor = scrubbed ? look.color.accent : dayStartHour ? daylightGold : look.color.text;

  const scrubAt = (localX: number) => {
    if (!live || width <= 0) return;
    const fraction = Math.min(Math.max(localX / width, 0), 1);
    const targetMinutes = Math.round((fraction * 1440) / 15) * 15;
    const currentMinutes = hour * 60 + minute;
    onScrub(targetMinutes - currentMinutes);
  };

  return (
    <Box
      width="100%"
      height={hitH}
      justifyContent="center"
      flexShrink={0}
      onLayout={(box) => setWidth(box.width)}
      cursor="pointer"
      onPointerDown={(event) => {
        if ((event.button ?? mouseButton.left) === mouseButton.left) {
          setDragging(true);
          scrubAt(event.localX);
        }
      }}
      onPointerMove={(event) => {
        if (dragging) scrubAt(event.localX);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerLeave={() => setDragging(false)}
    >
      {width > 0 && (
        <Group width={width} height={hitH} scrollAxis="none">
          <Rect
            position="absolute"
            x={0}
            y={Math.round((hitH - trackH) / 2)}
            width={width}
            height={trackH}
            radius={trackH / 2}
            fill={alpha(look.color.text, 0.1)}
          />
          <Rect
            position="absolute"
            x={bandX}
            y={Math.round((hitH - trackH) / 2)}
            width={bandW}
            height={trackH}
            radius={trackH / 2}
            fill={alpha(daylightGold, 0.34)}
          />
          <Rect
            position="absolute"
            x={markerCenter - Math.round(dot / 2)}
            y={Math.round((hitH - dot) / 2)}
            width={dot}
            height={dot}
            radius={dot / 2}
            fill={markerColor}
          />
        </Group>
      )}
    </Box>
  );
}

function CityRow({
  clock,
  offsetMode,
  removable,
  scrubbed,
  focused,
  onHover,
  onToggleTime,
  onToggleOffset,
  onScrub,
  onRemove,
}: {
  clock: CityClock;
  offsetMode: "home" | "utc";
  removable: boolean;
  scrubbed: boolean;
  focused: boolean;
  onHover: () => void;
  onToggleTime: () => void;
  onToggleOffset: () => void;
  onScrub: (deltaMinutes: number) => void;
  onRemove: () => void;
}) {
  const look = useLook();
  const live = useContext(PanelLive);
  const [hovered, setHovered] = useState(false);
  const hot = hovered || focused;
  const offsetText = offsetMode === "utc" ? clock.utcLabel : clock.relativeLabel;

  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      gap={look.space.xs}
      paddingX={look.space.md}
      paddingY={look.space.sm}
      radius={innerRadius(look)}
      fill={phaseFill(look, clock.phase, hot)}
      border={{ width: 1, color: hot ? look.color.lineHover : look.color.line }}
      transition={{ default: look.motion.control }}
      onPointerEnter={() => {
        setHovered(true);
        if (live) onHover();
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap={look.px(2)}>
          <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
            <Label role="subtitle" weight={600} tone={focused ? "accent" : "bright"} flexShrink={1}>
              {clock.city.name}
            </Label>
            {offsetText !== "" && (
              <Pressable onPress={() => live && onToggleOffset()} focusable={false} cursor="pointer">
                <Label role="caption" color={faint(look, 1.45)}>
                  {offsetText}
                </Label>
              </Pressable>
            )}
          </Box>
          <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
            <Label role="caption" color={faint(look, 1.5)}>
              {clock.dateLabel}
            </Label>
            {clock.dayDeltaLabel !== "" && (
              <Label role="caption" weight={600} tone="accent">
                {clock.dayDeltaLabel}
              </Label>
            )}
            <Label role="caption" color={faint(look, 1.35)}>
              {clock.abbr}
            </Label>
          </Box>
        </Box>

        <Box flexDirection="row" alignItems="center" gap={look.space.xs} flexShrink={0}>
          {removable && hot && (
            <ActionButton icon="close" iconSize={11} danger onPress={onRemove} />
          )}
          <Pressable onPress={() => live && onToggleTime()} focusable={false} cursor="pointer">
            <Box flexDirection="row" alignItems="baseline" gap={look.space.xxs}>
              <Label
                role="heading"
                weight={700}
                color={scrubbed ? look.color.accent : look.color.bright}
              >
                {clock.time}
              </Label>
              {clock.meridiem !== "" && (
                <Label role="caption" weight={600} color={scrubbed ? look.color.accent : faint(look, 1.45)}>
                  {clock.meridiem}
                </Label>
              )}
            </Box>
          </Pressable>
        </Box>
      </Box>

      <DaylightStrip
        progress={clock.progress}
        hour={clock.hour}
        minute={clock.minute}
        scrubbed={scrubbed}
        onScrub={onScrub}
      />
    </Box>
  );
}

function AddCityView({
  nowMs,
  hour24,
  existing,
  maxListHeight,
  onPick,
  onCancel,
}: {
  nowMs: number;
  hour24: boolean;
  existing: ReturnType<typeof useElsewhen>["cities"];
  maxListHeight: number;
  onPick: (name: string, zone: string) => void;
  onCancel: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const hits = useMemo(() => searchElsewhenCities(query, existing, hour24, nowMs), [query, existing, hour24, nowMs]);
  const safeIndex = Math.min(picked, Math.max(0, hits.length - 1));

  useEscape(() => {
    onCancel();
    return true;
  });

  return (
    <Box flexDirection="column" gap={look.space.md}>
      <Box flexDirection="row" alignItems="center" gap={look.space.sm}>
        <Box flexGrow={1} flexShrink={1} flexBasis={0}>
          <TextField
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              setPicked(0);
            }}
            onKey={(event) => {
              if (!event.pressed) return false;
              if (event.key === "Down") {
                setPicked((i) => Math.min(i + 1, Math.max(0, hits.length - 1)));
                return true;
              }
              if (event.key === "Up") {
                setPicked((i) => Math.max(i - 1, 0));
                return true;
              }
              if (event.key === "Escape") {
                onCancel();
                return true;
              }
              return false;
            }}
            onSubmit={() => {
              const hit = hits[safeIndex];
              if (hit) onPick(hit.name, hit.zone);
            }}
            placeholder="Search city or timezone…"
            autoFocus
            width="100%"
            style={({ focused }) => ({
              height: look.size.control,
              paddingX: look.size.controlGap,
              paddingY: Math.floor((look.size.control - Math.round(look.type.body * 1.5)) / 2),
              radius: innerRadius(look),
              fill: color.fill,
              border: { width: 1, color: focused ? color.lineHover : color.line },
            })}
            textStyle={{ color: color.text }}
            placeholderStyle={{ color: faint(look, 1.5), marginLeft: 2 + look.space.sm }}
          />
        </Box>
        <ActionButton icon="close" iconSize={12} onPress={onCancel} />
      </Box>

      {hits.length > 0 ? (
        <PanelScroll maxHeight={Math.min(maxListHeight, look.px(260))}>
          <Box flexDirection="column" gap={look.space.xs}>
            {hits.map((hit, idx) => {
              const active = idx === safeIndex;
              return (
                <Pressable
                  key={`${hit.zone}:${hit.name}`}
                  onPress={() => onPick(hit.name, hit.zone)}
                  onHoverChange={(over) => over && setPicked(idx)}
                  focusable={false}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: look.space.sm,
                    paddingX: look.space.md,
                    paddingY: look.space.sm,
                    radius: innerRadius(look),
                    fill: pressed ? color.fillPressed : active ? color.fillHover : color.fill,
                    border: { width: 1, color: active ? color.lineHover : color.line },
                    cursor: "pointer",
                  })}
                >
                  <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Label role="small" weight={600} tone={active ? "accent" : "bright"} flexShrink={1}>
                      {hit.name}
                    </Label>
                    <Label role="caption" color={faint(look, 1.4)} flexShrink={1}>
                      {`${hit.region} · ${hit.utcLabel}`}
                    </Label>
                  </Box>
                  <Label role="small" weight={600} tone="text" flexShrink={0}>
                    {hit.currentTime}
                  </Label>
                </Pressable>
              );
            })}
          </Box>
        </PanelScroll>
      ) : (
        <Caps>{`No matching timezones for "${query}"`}</Caps>
      )}
    </Box>
  );
}

export function ElsewhenPopup() {
  const look = useLook();
  const { output } = useSession();
  const live = useContext(PanelLive);
  const state = useElsewhen();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [scrubMinutes, setScrubMinutes] = useState(0);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!live) {
      setAdding(false);
      setScrubMinutes(0);
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);

  useEscape(() => {
    if (!live || adding || scrubMinutes === 0) return false;
    setScrubMinutes(0);
    return true;
  });

  const effectiveMs = nowMs + scrubMinutes * 60_000;
  const rows = useMemo(
    () => state.cities.map((city) => cityClock(city, effectiveMs, state.hour24)),
    [state.cities, effectiveMs, state.hour24],
  );

  const targets: CursorTarget[] = adding
    ? []
    : rows.map((row, index) => ({
        key: `${row.city.zone}:${row.city.name}`,
        adjust: (by) => setScrubMinutes((prev) => prev + by * 60),
        remove: () => removeElsewhenCity(index),
      }));

  const cursor = usePanelCursor(targets, (event) => {
    if (!event.pressed || adding) return false;
    const key = event.key.toLowerCase();
    if (key === "t") {
      toggleHour24();
      return true;
    }
    if (key === "o") {
      toggleOffsetMode();
      return true;
    }
    if (key === "a" || key === "plus" || event.text === "+") {
      setAdding(true);
      return true;
    }
    if (event.key === "0" && scrubMinutes !== 0) {
      setScrubMinutes(0);
      return true;
    }
    return false;
  });

  const maxScroll = Math.max(look.px(180), output.height - look.barHeight - 2 * panelGap(look) - look.px(160));
  const reveal = revealAfter(look, look.motion.resize, 0.35);
  const scrubText = formatScrubDelta(scrubMinutes);
  const homeClock = useMemo(
    () => cityClock({ name: state.homeCity, zone: state.homeZone }, effectiveMs, state.hour24),
    [state.homeCity, state.homeZone, effectiveMs, state.hour24],
  );
  const headerStatus = adding
    ? "Choose a city or timezone"
    : scrubText || `${state.homeCity} · ${homeClock.time}${homeClock.meridiem ? ` ${homeClock.meridiem}` : ""} ${homeClock.abbr}`;

  return (
    <Box flexDirection="column" gap={look.space.xl}>
      <PanelHeader
        icon="globe"
        title="World Clock"
        status={headerStatus}
        statusTone={scrubText && !adding ? look.color.accent : undefined}
        trailing={
          <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
            {!adding && (
              <>
                <HeaderToggle label={state.hour24 ? "24H" : "12H"} onPress={toggleHour24} />
                <HeaderToggle label={state.offsetMode === "utc" ? "UTC" : "HOME"} onPress={toggleOffsetMode} />
              </>
            )}
            <ActionButton icon={adding ? "close" : "plus"} onPress={() => setAdding((was) => !was)} />
          </Box>
        }
      />

      {adding ? (
        <Box
          key="add-city"
          flexDirection="column"
          initial={{ opacity: 0 }}
          transition={{ opacity: reveal }}
        >
          <AddCityView
            nowMs={effectiveMs}
            hour24={state.hour24}
            existing={state.cities}
            maxListHeight={maxScroll}
            onPick={(name, zone) => {
              addElsewhenCity({ name, zone });
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        </Box>
      ) : (
        <Box
          key="city-list"
          flexDirection="column"
          gap={look.space.sm}
          initial={{ opacity: 0 }}
          transition={{ opacity: reveal }}
        >
          <PanelScroll maxHeight={maxScroll}>
            <Box flexDirection="column" gap={look.space.sm}>
              {rows.map((clock, index) => {
                const key = `${clock.city.zone}:${clock.city.name}`;
                return (
                  <CityRow
                    key={key}
                    clock={clock}
                    offsetMode={state.offsetMode}
                    removable={rows.length > 1}
                    scrubbed={scrubMinutes !== 0}
                    focused={cursor.at === key}
                    onHover={() => cursor.set(key)}
                    onToggleTime={toggleHour24}
                    onToggleOffset={toggleOffsetMode}
                    onScrub={(delta) => setScrubMinutes((prev) => prev + delta)}
                    onRemove={() => removeElsewhenCity(index)}
                  />
                );
              })}
            </Box>
          </PanelScroll>
          {scrubMinutes !== 0 && (
            <Pressable onPress={() => live && setScrubMinutes(0)} focusable={false} cursor="pointer">
              <Label role="caption" color={look.color.accent} align="center">
                Click here or press Esc to return to live time
              </Label>
            </Pressable>
          )}
        </Box>
      )}
    </Box>
  );
}
