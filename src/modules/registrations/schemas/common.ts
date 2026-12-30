/**
 * Zod building blocks for the registration schemas. These are the server's
 * authority: they trim, normalise and bound every value, whatever the form sent.
 */

import { z } from "@/lib/zod";

import {
  ageInYears,
  BVN_PATTERN,
  compact,
  isIsoDate,
  NIN_PATTERN,
  normalizePhone,
  normalizeRcNumber,
  normalizeTin,
  NUBAN_PATTERN,
  squish,
  todayIso,
} from "@/registration-engine/formats";
import { parseGroupedNumber } from "@/registration-engine/numbers";
import { LIMITS } from "@/registration-engine/fields";
import { NIGERIAN_STATES } from "@/registration-engine/nigeria";

const blankToUndefined = (value: unknown) =>
  value === null || (typeof value === "string" && value.trim() === "") ? undefined : value;

/** Optional in the form: an empty answer becomes `undefined` instead of failing. */
export const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());

const REQUIRED = "This field is required.";

/** A single-line value: whitespace collapsed. */
export const line = (max: number, { min = 1 }: { min?: number } = {}) =>
  z
    .string()
    .transform(squish)
    .pipe(
      z
        .string()
        .min(Math.max(min, 1), min > 1 ? `Enter at least ${min} characters.` : REQUIRED)
        .max(max, `Enter at most ${max} characters.`),
    );

/** A CAC-style name, stored in capitals. */
export const upperLine = (max: number) => line(max).transform((value) => value.toUpperCase());

/** A multi-line value: outer whitespace trimmed, line breaks kept. */
export const paragraph = (max: number, { min = 1 }: { min?: number } = {}) =>
  z
    .string()
    .trim()
    .min(Math.max(min, 1), min > 1 ? `Enter at least ${min} characters.` : REQUIRED)
    .max(max, `Enter at most ${max} characters.`);

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(LIMITS.email)
  .pipe(z.email("Enter a valid email address."));

function normalised(normalise: (value: string) => string | null, message: string) {
  return z.string().transform((value, ctx) => {
    const result = normalise(value);
    if (result === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    return result;
  });
}

export const phone = normalised(normalizePhone, "Enter a valid phone number, for example 0803 123 4567.");

const digits = (pattern: RegExp, message: string) =>
  normalised((value) => {
    const result = compact(value);
    return pattern.test(result) ? result : null;
  }, message);

export const nin = digits(NIN_PATTERN, "A NIN is 11 digits.");
export const bvn = digits(BVN_PATTERN, "A BVN is 11 digits.");
export const nuban = digits(NUBAN_PATTERN, "An account number is 10 digits.");
export const tin = normalised(normalizeTin, "Enter a valid TIN, for example 12345678-0001.");
export const rcNumber = normalised(normalizeRcNumber, "Enter a valid RC number, for example RC1234567.");

/** A real calendar date as `YYYY-MM-DD`. */
export const isoDate = z.string().trim().refine(isIsoDate, "Enter a valid date (YYYY-MM-DD).");

export const pastOrToday = isoDate.refine((value) => value <= todayIso(), "This date cannot be in the future.");

export const dateOfBirth = ({ minAgeYears = 18, maxAgeYears = 120 } = {}) =>
  isoDate
    .refine((value) => value <= todayIso(), "A date of birth cannot be in the future.")
    .refine((value) => ageInYears(value) >= minAgeYears, `Must be at least ${minAgeYears} years old.`)
    .refine((value) => ageInYears(value) <= maxAgeYears, "Check the year of birth.");

export const gender = z.enum(["MALE", "FEMALE"], "Choose a gender.");
export const yesNo = z.enum(["yes", "no"], "Choose yes or no.");
export const state = z.enum(NIGERIAN_STATES, "Choose a state.");

/** A number typed in a form arrives as a string; accept both. */
export const number = ({ min, max, integer = false }: { min?: number; max?: number; integer?: boolean }) => {
  let schema = z.number("Enter a number.");
  if (integer) schema = schema.int("Enter a whole number.");
  if (min !== undefined) schema = schema.min(min, `Must be at least ${min}.`);
  if (max !== undefined) schema = schema.max(max, `Must be at most ${max}.`);
  // Strings may carry thousands separators ("500,000"); badly placed commas are refused, not guessed at.
  return z.preprocess((value) => (typeof value === "string" && value.trim() !== "" ? (parseGroupedNumber(value) ?? Number.NaN) : value), schema);
};

/** References to files already uploaded (Phase 6 issues the ids); the submission attaches them. */
export const uploadIds = (maxFiles = 1) =>
  z
    .array(z.uuid("Invalid file reference."))
    .min(1, "Upload a file.")
    .max(maxFiles, maxFiles === 1 ? "Upload one file." : `Upload at most ${maxFiles} files.`)
    .refine((ids) => new Set(ids).size === ids.length, "The same file was added twice.");

export const address = z.strictObject({
  houseNumber: line(60),
  streetName: line(LIMITS.line),
  city: line(80),
  lga: line(80),
  state,
});

export const addressText = paragraph(300);

/** Surname, first name and an optional other name. */
export const personNames = (uppercase: boolean) => {
  const name = uppercase ? upperLine(LIMITS.name) : line(LIMITS.name);
  return { surname: name, firstName: name, otherName: optional(name) };
};

export const fullName = line(160);

/** Flags every item after the first that repeats an earlier value. */
export function duplicates<T>(items: readonly T[], keyOf: (item: T) => string | undefined): number[] {
  const seen = new Set<string>();
  const repeated: number[] = [];
  items.forEach((item, index) => {
    const key = keyOf(item);
    if (key === undefined) return;
    if (seen.has(key)) repeated.push(index);
    seen.add(key);
  });
  return repeated;
}

/** Name comparison that ignores case and spacing. */
export const nameKey = (value: string) => squish(value).toUpperCase();
