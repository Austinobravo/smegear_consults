/**
 * Formats and normalisers shared by the form (hints, live feedback) and the
 * server schemas (authority). Pure and isomorphic.
 */

/** Removes spaces, dashes, dots and brackets that people type in numbers. */
export const compact = (value: string) => value.replace(/[\s\-().]/g, "");

/**
 * A phone number in E.164 (`+2348031234567`), or null if it is not one.
 * Accepts Nigerian local (`0803 123 4567`), `234…` and `+234…` forms, and
 * international numbers written with a leading `+`.
 */
export function normalizePhone(input: string): string | null {
  const value = compact(input.trim());
  if (/^0[789][01]\d{8}$/.test(value)) return `+234${value.slice(1)}`;
  if (/^234[789][01]\d{8}$/.test(value)) return `+${value}`;
  if (/^\+234[789][01]\d{8}$/.test(value)) return value;
  if (/^\+(?!234)[1-9]\d{7,14}$/.test(value)) return value;
  return null;
}

/** National Identification Number and Bank Verification Number: 11 digits. */
export const NIN_PATTERN = /^\d{11}$/;
export const BVN_PATTERN = /^\d{11}$/;
/** Nigerian bank account number (NUBAN): 10 digits. */
export const NUBAN_PATTERN = /^\d{10}$/;

/** Tax Identification Number: the older 8+4 FIRS form (12345678-0001) or a 10 to 13 digit JTB TIN. */
export function normalizeTin(input: string): string | null {
  const value = input.trim().replace(/\s/g, "");
  if (/^\d{8}-\d{4}$/.test(value)) return value;
  if (/^\d{10,13}$/.test(value)) return value;
  return null;
}

/** CAC registration number: optional RC/BN/IT prefix and up to 8 digits, stored as `RC1234567`. */
export function normalizeRcNumber(input: string): string | null {
  const value = input.trim().toUpperCase().replace(/[\s.\-:]/g, "");
  return /^(RC|BN|IT)?\d{1,8}$/.test(value) ? value : null;
}

/** `YYYY-MM-DD` that is a real calendar date. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Whole years between a `YYYY-MM-DD` date and today (UTC). */
export function ageInYears(isoDate: string, today = new Date()): number {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  let age = today.getUTCFullYear() - y;
  const beforeBirthday = today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age;
}

export const todayIso = (today = new Date()) => today.toISOString().slice(0, 10);

/** Collapses runs of whitespace, so "ACME   FOODS " and "ACME FOODS" compare equal. */
export const squish = (value: string) => value.trim().replace(/\s+/g, " ");
