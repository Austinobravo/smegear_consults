/**
 * Limits for date fields, for the browser's date picker (min/max) and for
 * telling someone straight away that a date will not be accepted. The server
 * schemas stay the authority; these follow the same rules (UTC "today", as the
 * server uses).
 */

import { ageInYears } from "./formats";
import type { DateField, FormValues } from "./types";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The same day `years` later (negative: earlier). 29 February becomes 28 February in other years. */
export function shiftYears(day: string, years: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const shifted = new Date(Date.UTC(y + years, m - 1, d));
  // Past the end of the month (29 Feb → 1 Mar): step back to the month's last day.
  if (shifted.getUTCMonth() !== m - 1) shifted.setUTCDate(0);
  return iso(shifted);
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return iso(new Date(Date.UTC(y, m - 1, d + days)));
}

/** A date of birth: it has an age limit, and can never be in the future. */
const isBirthDate = (field: DateField) => field.minAgeYears !== undefined || field.maxAgeYears !== undefined;

/** Earliest and latest dates the picker offers. `today` is YYYY-MM-DD. */
export function dateBounds(field: DateField, today: string, scope: FormValues = {}): { min?: string; max?: string } {
  let max: string | undefined;
  let min: string | undefined;
  if (field.notFuture || isBirthDate(field)) max = today;
  // At least N years old: born on or before this day N years ago.
  if (field.minAgeYears) max = shiftYears(today, -field.minAgeYears);
  // At most N years old: born after this day N + 1 years ago.
  if (field.maxAgeYears !== undefined) min = addDays(shiftYears(today, -(field.maxAgeYears + 1)), 1);
  const after = field.after ? scope[field.after] : undefined;
  if (typeof after === "string" && ISO.test(after)) {
    const dayAfter = addDays(after, 1);
    if (!min || dayAfter > min) min = dayAfter;
  }
  return { min, max };
}

/** Why a chosen date will be refused, in the server's words; null when it is fine (or empty or incomplete). */
export function dateProblem(field: DateField, value: unknown, today: string, scope: FormValues = {}, afterLabel?: string): string | null {
  if (typeof value !== "string" || !ISO.test(value)) return null;
  const birth = isBirthDate(field);
  if ((birth || field.notFuture) && value > today) return birth ? "A date of birth cannot be in the future." : "This date cannot be in the future.";
  if (field.minAgeYears && ageInYears(value, new Date(`${today}T12:00:00Z`)) < field.minAgeYears) return `Must be at least ${field.minAgeYears} years old.`;
  if (field.maxAgeYears !== undefined && ageInYears(value, new Date(`${today}T12:00:00Z`)) > field.maxAgeYears) return "Check the year of birth.";
  const after = field.after ? scope[field.after] : undefined;
  if (typeof after === "string" && ISO.test(after) && value <= after) {
    return afterLabel ? `The ${field.label.toLowerCase()} must be after the ${afterLabel.toLowerCase()}.` : "Choose a later date.";
  }
  return null;
}
