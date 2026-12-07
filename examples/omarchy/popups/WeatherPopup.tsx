/**
 * Omarchy Weather panel: hero temperature & condition glyph, clickable °C/°F
 * unit toggle, feels-like/wind/humidity stats, inline geocoded city search,
 * and 3-day high/low forecast.
 */

import { useContext, useEffect, useState } from "react";
import { Box, Text } from "proscenium";
import { Pressable, TextField } from "proscenium/ui";
import { useEscape } from "../launcher/Overlay.js";
import { alpha, useLook } from "../style.js";
import {
  formatTemperature,
  formatTemperatureValue,
  formatWindSpeed,
  refreshWeather,
  searchWeatherLocations,
  setWeatherLocation,
  toggleWeatherUnit,
  useWeather,
  type WeatherSuggestion,
} from "../system/weather.js";
import { Divider, Icon, innerRadius, Label } from "../ui.js";
import { ActionButton, Caps, faint, Note, PanelLive, usePopupKeys } from "./parts.js";

function StatColumn({ label, value }: { label: string; value: string }) {
  const look = useLook();
  return (
    <Box flexDirection="column" gap={look.px(2)} flexShrink={0}>
      <Caps spacing={1.0}>{label}</Caps>
      <Label role="subtitle" weight={600} tone="bright">
        {value}
      </Label>
    </Box>
  );
}

function LocationEditor({
  initial,
  isAuto,
  onPick,
  onClear,
  onCancel,
}: {
  initial: string;
  isAuto: boolean;
  onPick: (suggestion: WeatherSuggestion) => void;
  onClear: () => void;
  onCancel: () => void;
}) {
  const look = useLook();
  const { color } = look;
  const [query, setQuery] = useState(initial);
  const [suggestions, setSuggestions] = useState<readonly WeatherSuggestion[]>([]);
  const [selected, setSelected] = useState(0);
  const [searching, setSearching] = useState(false);

  useEscape(() => {
    onCancel();
    return true;
  });

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void searchWeatherLocations(trimmed, 5).then((hits) => {
        if (cancelled) return;
        setSuggestions(hits);
        setSelected(0);
        setSearching(false);
      });
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <Box flexDirection="column" gap={look.space.sm}>
      <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
        <Box flexGrow={1} flexShrink={1} flexBasis={0}>
          <TextField
            value={query}
            onChangeText={setQuery}
            onKey={(event) => {
              if (!event.pressed) return false;
              if (event.key === "Down") {
                setSelected((i) => Math.min(i + 1, Math.max(0, suggestions.length - 1)));
                return true;
              }
              if (event.key === "Up") {
                setSelected((i) => Math.max(i - 1, 0));
                return true;
              }
              if (event.key === "Escape") {
                onCancel();
                return true;
              }
              return false;
            }}
            onSubmit={() => {
              if (query.trim() === "") {
                onClear();
                return;
              }
              const hit = suggestions[selected];
              if (hit) onPick(hit);
            }}
            placeholder="Search city (empty for auto)…"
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
        {!isAuto && <ActionButton icon="globe" iconSize={13} onPress={onClear} />}
        <ActionButton icon="close" iconSize={12} onPress={onCancel} />
      </Box>

      {searching && suggestions.length === 0 && <Note>Searching locations…</Note>}

      {suggestions.length > 0 && (
        <Box flexDirection="column" gap={look.space.xxs}>
          {suggestions.map((hit, index) => {
            const hot = index === selected;
            return (
              <Pressable
                key={`${hit.name}:${hit.latitude}:${hit.longitude}`}
                onPress={() => onPick(hit)}
                onHoverChange={(over) => over && setSelected(index)}
                focusable={false}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: look.space.sm,
                  paddingX: look.space.md,
                  paddingY: look.space.xs,
                  radius: innerRadius(look),
                  fill: pressed ? color.fillPressed : hot ? color.fillHover : color.fill,
                  border: { width: 1, color: hot ? color.lineHover : color.line },
                  cursor: "pointer",
                })}
              >
                <Label role="small" weight={600} tone={hot ? "accent" : "bright"}>
                  {hit.name}
                </Label>
                {hit.description !== "" && (
                  <Label role="caption" color={faint(look, 1.4)} flexShrink={1}>
                    {hit.description}
                  </Label>
                )}
              </Pressable>
            );
          })}
        </Box>
      )}
    </Box>
  );
}

export function WeatherPopup() {
  const look = useLook();
  const live = useContext(PanelLive);
  const weather = useWeather();
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!live) {
      setEditing(false);
      return;
    }
    if (!weather.current && !weather.loading) {
      void refreshWeather();
    }
  }, [live]);

  usePopupKeys((event) => {
    if (!live || !event.pressed || editing) return false;
    const key = event.key.toLowerCase();
    if (key === "r") {
      void refreshWeather();
      return true;
    }
    if (key === "t") {
      toggleWeatherUnit();
      return true;
    }
    if (event.key === "Return" || event.key === "KP_Enter" || key === "e") {
      setEditing(true);
      return true;
    }
    return false;
  });

  const { current, forecast, imperial, loading, error } = weather;
  const unitSuffix = `°${imperial ? "F" : "C"}`;
  const tempNumber = current ? String(formatTemperatureValue(current.tempC, imperial)) : "—";
  const heroGlyph = current?.icon ?? "\ue33d";
  const conditionText = current ? current.condition : loading ? "Updating weather…" : error || "Weather unavailable";

  return (
    <Box flexDirection="column" gap={look.space.xl}>
      <Box flexDirection="row" alignItems="center" gap={look.space.xxl}>
        {/* Left: big condition icon + oversized temp + condition */}
        <Box flexDirection="row" alignItems="center" gap={look.space.lg} flexShrink={0}>
          <Icon char={heroGlyph} size={46} tone={current ? "bright" : "dim"} />
          <Box flexDirection="column" gap={look.px(2)}>
            <Box flexDirection="row" alignItems="flex-start" gap={look.px(2)}>
              <Text font={look.font} size={look.px(40)} weight={700} color={look.color.bright} maxLines={1}>
                {tempNumber}
              </Text>
              {current && (
                <Pressable onPress={() => live && toggleWeatherUnit()} focusable={false} cursor="pointer">
                  <Box paddingTop={look.px(5)}>
                    <Label role="title" weight={600} tone="dim">
                      {unitSuffix}
                    </Label>
                  </Box>
                </Pressable>
              )}
            </Box>
            <Caps spacing={1.0}>{conditionText}</Caps>
          </Box>
        </Box>

        {/* Right: location picker header + stats */}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap={look.space.md}>
          <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={look.space.sm}>
            <Pressable
              onPress={() => live && setEditing((was) => !was)}
              focusable={false}
              cursor="pointer"
              style={({ hovered }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: look.space.xs,
                flexShrink: 1,
                opacity: hovered ? 0.78 : 1,
                transition: { opacity: look.motion.control },
              })}
            >
              <Icon icon="mapPin" size={12} color={editing ? look.color.accent : faint(look, 1.4)} />
              <Caps role="small" spacing={1.1} color={editing ? look.color.accent : faint(look, 1.35)}>
                {weather.locationLabel}
              </Caps>
            </Pressable>
            <ActionButton
              icon="reload"
              iconSize={12}
              disabled={loading}
              color={loading ? look.color.accent : faint(look, 1.4)}
              onPress={() => void refreshWeather()}
            />
          </Box>

          {current ? (
            <Box flexDirection="row" justifyContent="space-between" gap={look.space.lg}>
              <StatColumn label="Feels" value={formatTemperature(current.feelsLikeC, imperial)} />
              <StatColumn label="Wind" value={formatWindSpeed(current.windKmph, imperial)} />
              <StatColumn label="Humid" value={`${Math.round(current.humidity)}%`} />
            </Box>
          ) : (
            <Note>{loading ? "Fetching forecast from Open-Meteo…" : "Check network or pick a city"}</Note>
          )}
        </Box>
      </Box>

      {editing && (
        <LocationEditor
          initial={weather.configured.name}
          isAuto={weather.isAuto}
          onPick={(suggestion) => {
            setWeatherLocation(suggestion);
            setEditing(false);
          }}
          onClear={() => {
            setWeatherLocation(null);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      {forecast.length > 0 && (
        <>
          <Divider />
          <Box flexDirection="row" gap={look.space.lg}>
            {forecast.map((day) => (
              <Box
                key={day.date}
                flexGrow={1}
                flexBasis={0}
                flexDirection="row"
                alignItems="center"
                justifyContent="center"
                gap={look.space.md}
                paddingY={look.space.xs}
                radius={innerRadius(look)}
                fill={alpha(look.color.text, 0.03)}
              >
                <Icon char={day.icon} size={22} tone="bright" />
                <Box flexDirection="column" gap={look.px(2)}>
                  <Caps spacing={1.0}>{day.dayName}</Caps>
                  <Box flexDirection="row" alignItems="center" gap={look.space.xs}>
                    <Label role="body" weight={600} tone="bright">
                      {`${formatTemperatureValue(day.maxC, imperial)}°`}
                    </Label>
                    <Label role="body" color={faint(look, 1.5)}>
                      {`${formatTemperatureValue(day.minC, imperial)}°`}
                    </Label>
                  </Box>
                </Box>
              </Box>
            ))}
          </Box>
        </>
      )}
    </Box>
  );
}
