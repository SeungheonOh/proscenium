import { memo } from "react";
import { useTime } from "../../lib/system/clock.js";
import { isoWeek, monthNames, weekdayIndex, weekdayNames } from "../popups/calendar.js";
import { useLook } from "../style.js";
import { pad2 } from "../system/store.js";
import { BarLabel } from "./primitives.js";

/** Omarchy's clock formats, in the order right-click walks them. */
export const clockFormats = [
  "dddd HH:mm",
  "dddd h:mm AP",
  "dddd HH:mm:ss",
  "dddd h:mm:ss AP",
  "HH:mm",
  "h:mm AP",
  "ddd d MMM HH:mm",
  "ddd d MMM h:mm AP",
  "d MMMM 'W'ww yyyy",
  "yyyy-MM-dd HH:mm",
] as const;

export type ClockFormat = (typeof clockFormats)[number];

const clockTokens = /'[^']*'|dddd|ddd|dd|d|MMMM|MMM|MM|yyyy|HH|h|mm|ss|AP|ww/g;

/** Formats TIME using Omarchy's Qt-style clock tokens. */
export function clockText(time: Date, format: string): string {
  const hours = time.getHours();
  const weekday = weekdayNames[weekdayIndex(time)]!;
  const month = monthNames[time.getMonth()]!;
  const values: Record<string, string> = {
    dddd: weekday,
    ddd: weekday.slice(0, 3),
    dd: pad2(time.getDate()),
    d: String(time.getDate()),
    MMMM: month,
    MMM: month.slice(0, 3),
    MM: pad2(time.getMonth() + 1),
    yyyy: String(time.getFullYear()),
    HH: pad2(hours),
    h: String(hours % 12 || 12),
    mm: pad2(time.getMinutes()),
    ss: pad2(time.getSeconds()),
    AP: hours < 12 ? "AM" : "PM",
    ww: pad2(isoWeek(time)),
  };
  return format.replace(clockTokens, (token) => (token.startsWith("'") ? token.slice(1, -1) : values[token]!));
}

/** Whether FORMAT includes a seconds token outside quoted literals. */
export function hasSeconds(format: string): boolean {
  return /s/.test(format.replace(/'[^']*'/g, ""));
}

/** Maximum character count FORMAT can produce so the bar clock never shifts width. */
export function clockRoom(format: string): number {
  const longest: Record<string, number> = { dddd: 9, MMMM: 9, d: 2, h: 2 };
  return format.replace(clockTokens, (token) => (token.startsWith("'") ? token.slice(1, -1) : "#".repeat(longest[token] ?? token.length)))
    .length;
}

/** Live clock label subscribed only to the minute/second tick. */
export const ClockText = memo(function ClockText({ format }: { format: string }) {
  const look = useLook();
  const time = useTime(hasSeconds(format));
  return <BarLabel color={look.color.text}>{clockText(time, format)}</BarLabel>;
});
