/** Dates for the clock and its calendar: ISO weeks, and a month as six rows of days starting on Monday or Sunday. */

export const weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** 0 for Monday … 6 for Sunday. */
export function weekdayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

/** The ISO 8601 week DATE falls in: weeks start on Monday, and week 1 holds the year's first Thursday. */
export function isoWeek(date: Date): number {
  // The Thursday of DATE's week decides which year the week belongs to.
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 3 - weekdayIndex(date));
  const firstThursday = new Date(thursday.getFullYear(), 0, 4);
  const start = new Date(firstThursday.getFullYear(), 0, 4 - weekdayIndex(firstThursday));
  return 1 + Math.round((thursday.getTime() - start.getTime()) / 604_800_000 - 3 / 7);
}

export interface CalendarDay {
  date: Date;
  /** Whether it belongs to the month shown, rather than the end of the last or the start of the next. */
  inMonth: boolean;
}

export interface CalendarWeek {
  number: number;
  days: CalendarDay[];
}

/** The day a week starts on, as Omarchy's calendar lets it be chosen: Monday (ISO) or Sunday. */
export type WeekStart = "monday" | "sunday";

/** 0 for the first day of the week … 6 for the last, for weeks starting on START. */
export function dayInWeek(date: Date, start: WeekStart): number {
  return start === "monday" ? weekdayIndex(date) : date.getDay();
}

/** The weekday names in the order of a week starting on START. */
export function weekdaysFrom(start: WeekStart): string[] {
  return start === "monday" ? [...weekdayNames] : [weekdayNames[6], ...weekdayNames.slice(0, 6)];
}

/**
 * Six weeks from the one MONTH (0..11) of YEAR starts in, as Omarchy's
 * calendar always shows, so the grid never changes height from month to month.
 * Each week's number is the ISO week of its Thursday.
 */
export function monthGrid(year: number, month: number, start: WeekStart = "monday"): CalendarWeek[] {
  const lead = dayInWeek(new Date(year, month, 1), start);
  return Array.from({ length: 6 }, (_, week) => {
    const days = Array.from({ length: 7 }, (_, day) => {
      // Noon, so a day lost or gained to daylight saving never shifts a date.
      const date = new Date(year, month, 1 - lead + week * 7 + day, 12);
      return { date, inMonth: date.getMonth() === month };
    });
    const thursday = days.find((day) => day.date.getDay() === 4)!;
    return { number: isoWeek(thursday.date), days };
  });
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
