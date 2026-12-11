import { randomInt } from "node:crypto";

/** Crockford-style alphabet: no I, L, O or U, so references read aloud without confusion. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** An application reference such as `SMG-COY-2612-7KQ4M9` (service code, year and month, random part). */
export function generateReference(code: string, now = new Date()): string {
  const yymm = `${String(now.getUTCFullYear() % 100).padStart(2, "0")}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  let random = "";
  for (let i = 0; i < 6; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `SMG-${code}-${yymm}-${random}`;
}

export const REFERENCE_PATTERN = /^SMG-[A-Z]{3}-\d{4}-[0-9A-HJKMNP-TV-Z]{6}$/;
