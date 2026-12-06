/**
 * The calendar under the clock: today's date in full, and a month of weeks
 * that start on Monday, each with its ISO week number. It is something to read,
 * not a picker: today is the one marked day, and all that moves is the month
 * shown (the chevrons, the wheel, the arrow keys), with as many weeks as it has.
 */

import { useEffect, useMemo, useState } from "react";
import { Box, translate } from "proscenium";
import { Pressable } from "proscenium/ui";
import { useTime } from "../../lib/system/clock.js";
import { useSession } from "../session.js";
import { alpha, useLook } from "../style.js";
import { Divider, innerRadius, Label } from "../ui.js";
import { isoWeek, monthGrid, monthNames, sameDay, weekdayIndex, weekdayNames } from "./calendar.js";
import { IconButton, narrowScreen, PopupCard, popupInset, usePopupKeys } from "./parts.js";

export function ClockPopup({ anchor }: { anchor: number }) {
  const look = useLook();
  const { output } = useSession();
  const { color, space, size } = look;
  // The minute's tick carries the date over midnight.
  const now = useTime();
  const today = { year: now.getFullYear(), month: now.getMonth() };
  const [shown, setShown] = useState(today);
  // Which way the months move: the one shown leaves that way as the next comes in after it.
  const [direction, setDirection] = useState(0);
  // The month to show next. It waits one render, in which the month on screen learns which way to leave.
  const [next, setNext] = useState<typeof today | null>(null);
  useEffect(() => {
    if (!next) return;
    setShown(next);
    setNext(null);
  }, [next]);
  const weeks = useMemo(() => monthGrid(shown.year, shown.month), [shown.year, shown.month]);
  const away = shown.year !== today.year || shown.month !== today.month;

  function show(target: typeof today) {
    const from = next ?? shown;
    const months = (target.year - from.year) * 12 + target.month - from.month;
    if (months === 0) return;
    setDirection(Math.sign(months));
    setNext(target);
  }
  function step(months: number) {
    const from = next ?? shown;
    const target = new Date(from.year, from.month + months, 1);
    show({ year: target.getFullYear(), month: target.getMonth() });
  }
  const goToday = () => show(today);

  usePopupKeys((event) => {
    if (!event.pressed) return false;
    const months = { Left: -1, Right: 1, Up: -12, Down: 12, Prior: -1, Next: 1 }[event.key];
    if (months !== undefined) step(months);
    else if (event.key === "Home" || event.key === "t") goToday();
    else return false;
    return true;
  });

  // Seven days and the week's number: on a phone as wide as the screen allows.
  const weekColumn = look.px(30);
  const room = output.width < narrowScreen ? output.width - 2 * popupInset(look) - 2 * size.popupPad : Infinity;
  const cell = Math.min(look.px(34), Math.floor((room - weekColumn) / 7));
  const cellHeight = look.px(26);
  const width = weekColumn + 7 * cell + 2 * size.popupPad;
  const strip = weekColumn + 7 * cell;
  const faint = alpha(color.text, 0.3);

  return (
    <PopupCard anchor={anchor} width={width}>
      <Box flexDirection="row" alignItems="flex-end" flexShrink={0}>
        <Box flexDirection="column" gap={space.xs}>
          <Label role="small" tone="dim">
            {weekdayNames[weekdayIndex(now)]}
          </Label>
          <Label role="heading" tone="bright" weight={600}>
            {`${now.getDate()} ${monthNames[now.getMonth()]} ${now.getFullYear()}`}
          </Label>
        </Box>
        <Box flexGrow={1} />
        <Label role="small" tone="dim" marginBottom={look.px(2)}>
          {`Week ${isoWeek(now)}`}
        </Label>
      </Box>
      <Divider margin={space.xl} />

      <Box flexDirection="row" alignItems="center" flexShrink={0} gap={space.sm} height={size.control}>
        <Label role="subtitle" tone="bright" weight={600}>
          {shown.year === today.year ? monthNames[shown.month] : `${monthNames[shown.month]} ${shown.year}`}
        </Label>
        <Box flexGrow={1} />
        {/* The way back shows only away from today's month; its room is always kept, so nothing moves. */}
        <Pressable
          onPress={goToday}
          disabled={!away}
          focusable={away}
          style={({ hovered, pressed, focusVisible }) => ({
            height: size.control,
            paddingX: size.controlPadX,
            alignItems: "center",
            justifyContent: "center",
            radius: innerRadius(look),
            fill: pressed ? color.fillPressed : hovered || focusVisible ? color.fillHover : alpha(color.text, 0),
            opacity: away ? 1 : 0,
            transition: { default: look.motion.quick, opacity: look.motion.popup },
          })}
        >
          <Label tone="accent">Today</Label>
        </Pressable>
        <IconButton icon="chevronLeft" onPress={() => step(-1)} />
        <IconButton icon="chevronRight" onPress={() => step(1)} />
      </Box>

      <Box
        flexDirection="column"
        flexShrink={0}
        marginTop={space.lg}
        height={look.px(22) + weeks.length * cellHeight}
        clip
        transition={{ default: look.motion.layout }}
        onWheel={(event) => step(event.delta > 0 ? 1 : -1)}
      >
        <Box flexDirection="row" height={look.px(22)} alignItems="center" flexShrink={0}>
          <Label role="caption" tone="dim" weight={600} width={weekColumn} align="center">
            W
          </Label>
          {weekdayNames.map((name) => (
            <Label key={name} role="caption" tone="dim" weight={600} width={cell} align="center">
              {name.slice(0, 2)}
            </Label>
          ))}
        </Box>
        {/* Months pass like pages on a strip: the one shown leaves the way time moves as the next follows it in. */}
        <Box
          key={`${shown.year}-${shown.month}`}
          flexDirection="column"
          flexShrink={0}
          initial={{ transform: translate(direction * strip, 0) }}
          exit={{ transform: translate(-direction * strip, 0) }}
          transition={{ default: look.motion.layout }}
        >
          {weeks.map((week) => {
            const current = week.days.some((day) => sameDay(day.date, now));
            return (
              <Box key={week.days[0]!.date.getTime()} flexDirection="row" height={cellHeight} alignItems="center" flexShrink={0}>
                <Label role="small" color={current ? color.accent : color.dim} width={weekColumn} align="center">
                  {String(week.number)}
                </Label>
                {week.days.map((day) => {
                  const isToday = sameDay(day.date, now);
                  return (
                    <Box
                      key={day.date.getTime()}
                      width={cell}
                      height={cellHeight}
                      alignItems="center"
                      justifyContent="center"
                      flexShrink={0}
                    >
                      <Box
                        width={cellHeight - 2}
                        height={cellHeight - 2}
                        alignItems="center"
                        justifyContent="center"
                        radius={look.radius}
                        fill={isToday ? color.accent : alpha(color.accent, 0)}
                      >
                        <Label color={isToday ? color.onAccent : day.inMonth ? color.text : faint} weight={isToday ? 700 : 400}>
                          {String(day.date.getDate())}
                        </Label>
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            );
          })}
        </Box>
      </Box>
    </PopupCard>
  );
}
