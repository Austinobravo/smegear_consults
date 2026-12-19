/**
 * WhatsApp numbers. Meta sends international numbers as digits (2348031234567); we store
 * E.164 (+2348031234567), encrypted, and find them by a blind index of the digits.
 */

export const toE164 = (waDigits: string) => `+${waDigits.replace(/\D/g, "")}`;
export const toWaDigits = (e164: string) => e164.replace(/\D/g, "");

/** `+2348031234567` → `+234 803 ••• 4567`: enough for someone to recognise their own number. */
export function maskPhone(e164: string): string {
  const digits = toWaDigits(e164);
  if (digits.length < 8) return "•••";
  if (digits.startsWith("234") && digits.length === 13) return `+234 ${digits.slice(3, 6)} ••• ${digits.slice(-4)}`;
  return `+${digits.slice(0, digits.length - 7)} ••• ${digits.slice(-4)}`;
}
