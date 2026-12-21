/**
 * The business calendar: working hours, weekends, public holidays and quiet hours, in
 * Lagos time. Nigeria keeps UTC+1 all year (no daylight saving), so a fixed offset is exact.
 * Pure functions: the settings are loaded once per run and passed in.
 */

export const LAGOS_OFFSET_MINUTES = 60;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export type CalendarSettings = {
  /** ISO weekdays: 1 Monday … 7 Sunday. */
  workDays: readonly number[];
  /** Minutes after midnight, Lagos time. */
  openMinute: number;
  closeMinute: number;
  /** Customer reminders wait outside these hours; the window may wrap past midnight. */
  quietStartMinute: number;
  quietEndMinute: number;
};

/** A day off: `YYYY-MM-DD`; recurring ones match the month and day in every year. */
export type Holiday = { date: string; name: string; recurring: boolean };

export const DEFAULT_CALENDAR: CalendarSettings = {
  workDays: [1, 2, 3, 4, 5],
  openMinute: 8 * 60,
  closeMinute: 17 * 60,
  quietStartMinute: 20 * 60,
  quietEndMinute: 8 * 60,
};

/** Nigeria's fixed-date public holidays. Eid and Maulud dates are declared each year, so admins add them. */
export const NIGERIAN_FIXED_HOLIDAYS: readonly { monthDay: string; name: string }[] = [
  { monthDay: "01-01", name: "New Year's Day" },
  { monthDay: "05-01", name: "Workers' Day" },
  { monthDay: "06-12", name: "Democracy Day" },
  { monthDay: "10-01", name: "Independence Day" },
  { monthDay: "12-25", name: "Christmas Day" },
  { monthDay: "12-26", name: "Boxing Day" },
];

export type Calendar = { settings: CalendarSettings; holidays: readonly Holiday[] };

/** The Lagos calendar day of an instant, as a UTC-midnight timestamp, plus its minute of day. */
function lagos(date: Date): { day: number; minute: number } {
  const shifted = date.getTime() + LAGOS_OFFSET_MINUTES * MINUTE_MS;
  const day = Math.floor(shifted / DAY_MS) * DAY_MS;
  return { day, minute: Math.floor((shifted - day) / MINUTE_MS) };
}

/** The instant of a Lagos day (UTC-midnight timestamp) at a minute of that day. */
const instant = (day: number, minute: number) => new Date(day + (minute - LAGOS_OFFSET_MINUTES) * MINUTE_MS);

const dayKey = (day: number) => new Date(day).toISOString().slice(0, 10);

/** Easter Sunday (Gregorian), as a UTC-midnight timestamp. Anonymous Gregorian algorithm. */
export function easterSunday(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const dayOfMonth = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, dayOfMonth);
}

/** The holiday's name on a Lagos day, or null. Good Friday and Easter Monday are always included. */
export function holidayOn(day: number, holidays: readonly Holiday[]): string | null {
  const key = dayKey(day);
  const monthDay = key.slice(5);
  for (const h of holidays) {
    if (h.recurring ? h.date.slice(5) === monthDay : h.date === key) return h.name;
  }
  const easter = easterSunday(new Date(day).getUTCFullYear());
  if (day === easter - 2 * DAY_MS) return "Good Friday";
  if (day === easter + DAY_MS) return "Easter Monday";
  return null;
}

/** ISO weekday (1 Monday … 7 Sunday) of a Lagos day. */
const weekday = (day: number) => ((new Date(day).getUTCDay() + 6) % 7) + 1;

export function isWorkingDay(day: number, calendar: Calendar): boolean {
  return calendar.settings.workDays.includes(weekday(day)) && holidayOn(day, calendar.holidays) === null;
}

/** Whether staff are at work at this instant. */
export function isWorkingTime(date: Date, calendar: Calendar): boolean {
  const { day, minute } = lagos(date);
  const { openMinute, closeMinute } = calendar.settings;
  return isWorkingDay(day, calendar) && minute >= openMinute && minute < closeMinute;
}

/**
 * The instant `minutes` working minutes after `start`. Time outside working hours does not
 * count: 2 working hours from Friday 16:30 (closing 17:00) is Monday 09:30. Searches at most
 * two years ahead, which only a calendar with no working days could exhaust.
 */
export function addWorkingMinutes(start: Date, minutes: number, calendar: Calendar): Date {
  const { openMinute, closeMinute } = calendar.settings;
  let { day, minute } = lagos(start);
  let left = Math.max(0, Math.round(minutes));
  for (let i = 0; i < 730; i++, day += DAY_MS, minute = 0) {
    if (!isWorkingDay(day, calendar)) continue;
    const from = Math.max(minute, openMinute);
    if (from >= closeMinute) continue;
    const available = closeMinute - from;
    if (left <= available) return instant(day, from + left);
    left -= available;
  }
  return new Date(start.getTime() + minutes * MINUTE_MS);
}

/** Working minutes between two instants (zero when `end` is not after `start`). */
export function workingMinutesBetween(start: Date, end: Date, calendar: Calendar): number {
  if (end <= start) return 0;
  const { openMinute, closeMinute } = calendar.settings;
  const a = lagos(start);
  const b = lagos(end);
  let total = 0;
  for (let day = a.day; day <= b.day; day += DAY_MS) {
    if (!isWorkingDay(day, calendar)) continue;
    const from = Math.max(day === a.day ? a.minute : 0, openMinute);
    const to = Math.min(day === b.day ? b.minute : 1440, closeMinute);
    if (to > from) total += to - from;
  }
  return total;
}

/** Whether customers should not be messaged at this instant (quiet hours, Lagos time). */
export function isQuietTime(date: Date, calendar: Calendar): boolean {
  const { quietStartMinute: start, quietEndMinute: end } = calendar.settings;
  if (start === end) return false;
  const { minute } = lagos(date);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** The first instant at or after `date` outside quiet hours. */
export function nextAllowedTime(date: Date, calendar: Calendar): Date {
  if (!isQuietTime(date, calendar)) return date;
  const { quietEndMinute: end } = calendar.settings;
  const { day, minute } = lagos(date);
  return instant(minute < end ? day : day + DAY_MS, end);
}

export type Clock = "business" | "calendar";

/** Adds time on the given clock: working minutes, or plain elapsed minutes. */
export function addTime(clock: Clock, start: Date, minutes: number, calendar: Calendar): Date {
  return clock === "business" ? addWorkingMinutes(start, minutes, calendar) : new Date(start.getTime() + minutes * MINUTE_MS);
}

/** `HH:MM` for a minute of the day. */
export const formatMinute = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
