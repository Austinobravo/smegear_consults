/**
 * Removes secrets and personal identifiers from audit metadata before it is
 * written. Keys are split into words (camelCase, snake_case, kebab-case) and
 * matched at any depth, so callers cannot forget and harmless keys such as
 * "shipping" or "planning" are left alone.
 */

const SENSITIVE_WORDS = new Set([
  "password",
  "passcode",
  "secret",
  "token",
  "otp",
  "code",
  "nin",
  "bvn",
  "pin",
  "cvv",
  "card",
  "authorization",
  "cookie",
  "signature",
  "dob",
  "tin",
]);
const SENSITIVE_PHRASES = ["account number", "date of birth", "api key"];

const MAX_DEPTH = 6;
const MAX_STRING = 500;

function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSensitiveKey(key: string): boolean {
  const parts = words(key);
  const phrase = parts.join(" ");
  return parts.some((word) => SENSITIVE_WORDS.has(word)) || SENSITIVE_PHRASES.some((p) => phrase.includes(p));
}

export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[truncated]";
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, inner]) =>
        isSensitiveKey(key) ? [key, "[redacted]"] : [key, redact(inner, depth + 1)],
      ),
    );
  }
  return value;
}
