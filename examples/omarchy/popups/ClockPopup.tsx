/**
 * The calendar under the clock, after Omarchy's: the date large, with how far
 * through its year it is; then six weeks of the month shown, numbered, with
 * today ringed; and the month's name between the chevrons that step it. A
 * press on the date, `t` or Return comes back to today; the wheel and `[` `]`
 * step months, `{` `}` years, the arrows both; `w` (or the W over the week
 * numbers) starts weeks on Sunday instead of Monday.
 */

import { useContext, useEffect, useMemo, useState } from "react";
import { Box, Rect, Text, translate, usePersistentState } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useTime } from "../../lib/system/clock.js";
import { useSession } from "../session.js";
import { alpha, useLook } from "../style.js";
import { cardInnerSize, Icon, innerRadius, Label, ProgressBar } from "../ui.js";
import { monthGrid, monthNames, sameDay, weekdaysFrom, type WeekStart } from "./calendar.js";
import { ActionButton, Caps, PanelLive, faint, narrowScreen, panelGap, usePopupKeys } from "./parts.js";

type Month = { year: number; month: number };

/** How far through YEAR the moment NOW is, 0..1: all of a year gone, none of one to come. */
function yearProgress(year: number, now: Date): number {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  return Math.min(Math.max((now.getTime() - start) / (end - start), 0), 1);
}

/** The year's bar: its number, how much of it is gone, and the percent (Omarchy's year row). */
function YearBar({ year, now, width }: { year: number; now: Date; width: number }) {
  const look = useLook();
  const { color } = look;
  const progress = yearProgress(year, now);
  const track = look.px(6);
  const label = look.px(36);
  const inner = Math.max(0, width - 2 * label - 2 * look.space.xxl);
  return (
    <Box flexDirection="row" alignItems="center" width={width} flexShrink={0} gap={look.space.xxl}>
      <Box width={label}>
        <Caps role="small" weight={400} spacing={1} color={faint(look, 1.5)}>
          {String(year)}
        </Caps>
      </Box>
      <ProgressBar
        value={progress}
        max={1}
        width={inner}
        height={track}
        fillColor={color.text}
        trackColor={color.divider}
        radius={track / 2}
        motion={look.reduced ? look.motion.instant : look.motion.control}
      />
      <Label role="small" width={label} align="end">
        {`${Math.floor(progress * 100)}%`}
      </Label>
    </Box>
  );
}

export function ClockPopup() {
  const look = useLook();
  const live = useContext(PanelLive);
  const { output } = useSession();
  const { color, space, size } = look;
  // The minute's tick carries the date over midnight while visible.
  const now = useTime(false, live);
  const today: Month = { year: now.getFullYear(), month: now.getMonth() };
  const [calendar, setCalendar] = useState<{ shown: Month; direction: number; next: Month | null }>({
    shown: today,
    direction: 0,
    next: null,
  });
  const [weekStart, setWeekStart] = usePersistentState<WeekStart>("omarchy.calendar.weekStart", "monday");
  useEffect(() => {
    if (!calendar.next) return;
    setCalendar((current) => (current.next ? { shown: current.next, direction: current.direction, next: null } : current));
  }, [calendar.next]);
  // Kept after closing, it resets to today's month whenever it opens again (even across midnight).
  useEffect(() => {
    if (live) {
      setCalendar({
        shown: { year: now.getFullYear(), month: now.getMonth() },
        direction: 0,
        next: null,
      });
    }
  }, [live]);
  const { shown, direction } = calendar;
  const weeks = useMemo(() => monthGrid(shown.year, shown.month, weekStart), [shown.year, shown.month, weekStart]);
  const names = weekdaysFrom(weekStart);

  function show(target: Month) {
    setCalendar((current) => {
      const from = current.next ?? current.shown;
      const months = (target.year - from.year) * 12 + target.month - from.month;
      if (months === 0) return current;
      return { ...current, direction: Math.sign(months), next: target };
    });
  }
  function step(months: number) {
    setCalendar((current) => {
      const from = current.next ?? current.shown;
      const target = new Date(from.year, from.month + months, 1);
      const next = { year: target.getFullYear(), month: target.getMonth() };
      const delta = (next.year - from.year) * 12 + next.month - from.month;
      if (delta === 0) return current;
      return { ...current, direction: Math.sign(delta), next };
    });
  }
  const goToday = () => show(today);
  const flipWeek = () => setWeekStart(weekStart === "monday" ? "sunday" : "monday");

  usePopupKeys((event) => {
    if (!event.pressed) return false;
    const months = { Left: -1, Right: 1, Up: -12, Down: 12, Prior: -1, Next: 1, bracketleft: -1, bracketright: 1, braceleft: -12, braceright: 12 }[event.key];
    if (months !== undefined) step(months);
    else if (event.key === "Home" || event.key === "t" || event.key === "Return" || event.key === "KP_Enter") goToday();
    else if (event.key === "w") flipWeek();
    else return false;
    return true;
  });

  // Omarchy's cells are 52 by 34; on a narrow screen they share what room there is.
  const weekColumn = look.px(32);
  const gutter = look.px(14);
  const cellGap = look.px(2);
  const room =
    output.width < narrowScreen
      ? cardInnerSize(look, "popup", output.width - 2 * panelGap(look), 0, size.popupPad).width
      : Infinity;
  const cell = Math.min(look.px(52), Math.floor((room - weekColumn - gutter - 6 * cellGap) / 7));
  const cellHeight = look.px(34);
  const days = 7 * cell + 6 * cellGap;
  const grid = weekColumn + gutter + days;
  const headerHeight = look.px(20);
  const gridHeight = 6 * cellHeight + 5 * cellGap;
  const weekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6;

  return (
    <Box flexDirection="column" alignItems="center" gap={space.lg} onWheel={(event) => step(event.delta > 0 ? 1 : -1)}>
      {/* The date, large: a press comes back to today. */}
      <Pressable
        onPress={goToday}
        focusable={false}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: look.px(22),
          transform: translate(0, pressed ? 1 : 0),
          cursor: "pointer",
          transition: { default: look.motion.press },
        })}
      >
        <Icon icon="calendar" size={48} />
        <Text font={look.font} size={look.px(52)} weight={700} color={color.text} maxLines={1} transition={{ color: look.motion.theme }}>
          {`${monthNames[now.getMonth()]} ${now.getDate()}`}
        </Text>
      </Pressable>

      <Box marginTop={space.md}>
        <YearBar year={shown.year} now={now} width={grid} />
      </Box>

      <Box flexDirection="column" width={grid} flexShrink={0} marginTop={look.px(12)} gap={space.sm}>
        {/* W starts weeks on the other day; the day names follow. */}
        <Box flexDirection="row" alignItems="center" height={headerHeight} flexShrink={0}>
          <Pressable
            onPress={flipWeek}
            focusable={false}
            style={({ hovered }) => ({
              width: weekColumn,
              height: headerHeight,
              alignItems: "center",
              justifyContent: "center",
              radius: innerRadius(look),
              fill: hovered ? color.fillHover : alpha(color.text, 0),
              cursor: "pointer",
              transition: { default: look.motion.control },
            })}
          >
            <Caps spacing={1} color={faint(look, 1.9)}>
              W
            </Caps>
          </Pressable>
          <Box width={gutter} />
          <Box flexDirection="row" gap={cellGap}>
            {names.map((name) => (
              <Box key={name} width={cell} alignItems="center">
                <Caps spacing={1} color={faint(look, 1.5)}>
                  {name.slice(0, 3)}
                </Caps>
              </Box>
            ))}
          </Box>
        </Box>
        <Box flexDirection="row" height={gridHeight} flexShrink={0} clip>
          <Box width={weekColumn + gutter} height={gridHeight}>
            <Rect position="absolute" x={weekColumn + Math.floor(gutter / 2)} y={0} width={1} height={gridHeight} fill={alpha(color.text, 0.1)} />
          </Box>
          {/* Months pass like pages on a strip: the one shown leaves the way time moves as the next follows it in. */}
          <Box width={days} height={gridHeight} clip>
            <Box
              key={`${shown.year}-${shown.month}-${weekStart}`}
              position="absolute"
              x={0}
              y={0}
              flexDirection="column"
              gap={cellGap}
              initial={{ transform: translate(direction * days, 0) }}
              exit={{ transform: translate(-direction * days, 0) }}
              transition={{ default: look.motion.layout }}
            >
              {weeks.map((week) => (
                <Box key={week.days[0]!.date.getTime()} flexDirection="row" gap={cellGap} height={cellHeight} flexShrink={0}>
                  {week.days.map((day) => {
                    const isToday = sameDay(day.date, now);
                    const ink = !day.inMonth ? faint(look, 2.2) : weekend(day.date) ? faint(look, 1.45) : color.text;
                    return (
                      <Box
                        key={day.date.getTime()}
                        width={cell}
                        height={cellHeight}
                        alignItems="center"
                        justifyContent="center"
                        radius={innerRadius(look)}
                        border={isToday ? { width: 1, color: color.foregroundBorder } : undefined}
                      >
                        <Label color={ink} weight={isToday ? 700 : 400}>
                          {String(day.date.getDate())}
                        </Label>
                      </Box>
                    );
                  })}
                </Box>
              ))}
            </Box>
          </Box>
          {/* The week numbers, drawn over the gutter's left side so they slide with nothing. */}
          <Box position="absolute" x={0} y={0} width={weekColumn} flexDirection="column" gap={cellGap}>
            {weeks.map((week) => (
              <Box key={week.days[0]!.date.getTime()} height={cellHeight} alignItems="center" justifyContent="center">
                <Label role="caption" color={faint(look, 1.9)}>
                  {String(week.number)}
                </Label>
              </Box>
            ))}
          </Box>
        </Box>
      </Box>

      {/* The month's name between the chevrons that step it. */}
      <Box flexDirection="row" alignItems="center" flexShrink={0} marginTop={space.sm}>
        <ActionButton icon="chevronLeft" onPress={() => step(-1)} />
        <Box width={look.px(130)} height={Math.round(look.type.body * 1.3) + look.px(10)} alignItems="center" justifyContent="center">
          <Caps role="body" weight={400} spacing={1} color={faint(look, 1.4)}>
            {`${monthNames[shown.month]} ${shown.year}`}
          </Caps>
        </Box>
        <ActionButton icon="chevronRight" onPress={() => step(1)} />
      </Box>
    </Box>
  );
}
