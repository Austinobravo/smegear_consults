/**
 * Number input helpers shared by the form (browser) and the server schemas.
 * Answers are stored as plain digits ("500000"); separators are display only.
 */

/** "1,500,000" or "1500000.5" → the number; anything else (e.g. "1,50,0") → null. */
export function parseGroupedNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?((\d+|\d{1,3}(,\d{3})+)(\.\d+)?|\.\d+)$/.test(trimmed)) return null;
  const value = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** Digits as typed ("1500000", "12.5") with thousands separators ("1,500,000", "12.5"). */
export function groupDigits(digits: string): string {
  const [whole = "", fraction] = digits.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

/** What a number field keeps from typing or pasting: digits, and one decimal point unless whole numbers only. */
export function cleanNumberInput(text: string, integer: boolean): string {
  if (integer) {
    // A pasted "500,000.00" means 500000, not 50000000: drop a decimal tail of up to two digits.
    const decimalTail = /\.\d{0,2}$/.exec(text);
    return (decimalTail ? text.slice(0, decimalTail.index) : text).replace(/[^\d]/g, "");
  }
  const kept = text.replace(/[^\d.]/g, "");
  const dot = kept.indexOf(".");
  return dot === -1 ? kept : `${kept.slice(0, dot + 1)}${kept.slice(dot + 1).replace(/\./g, "")}`;
}

/** A stored answer ("500000", 500000, or an older "500,000") as a number, or null when empty or not a number. */
export function answerNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") return parseGroupedNumber(value);
  return null;
}

/** Total shares and each holder's percentage, rounded to two places (display only). Missing counts as 0. */
export function shareSummary(shares: readonly (number | null)[]) {
  const total = shares.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  return {
    total,
    percentages: shares.map((n) => (total === 0 || !n ? 0 : Math.round((n / total) * 10_000) / 100)),
  };
}

const percentFormat = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 });
const countFormat = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 6 });

export const formatPercent = (percent: number) => `${percentFormat.format(percent)}%`;
export const formatCount = (value: number) => countFormat.format(value);
