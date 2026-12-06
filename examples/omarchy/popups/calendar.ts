/** Dates for the clock and its calendar: ISO weeks, and a month as rows of days starting on Monday. */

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

/** The weeks MONTH (0..11) of YEAR reaches into, four to six of them, each whole from Monday. */
export function monthGrid(year: number, month: number): CalendarWeek[] {
  const lead = weekdayIndex(new Date(year, month, 1));
  const length = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + length) / 7) }, (_, week) => {
    const days = Array.from({ length: 7 }, (_, day) => {
      // Noon, so a day lost or gained to daylight saving never shifts a date.
      const date = new Date(year, month, 1 - lead + week * 7 + day, 12);
      return { date, inMonth: date.getMonth() === month };
    });
    return { number: isoWeek(days[0]!.date), days };
  });
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
