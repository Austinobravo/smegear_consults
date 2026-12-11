import { createHmac, randomBytes } from "node:crypto";

import { safeEqualHex } from "./hashing";

/**
 * API keys: `smg_live_<prefix>_<secret>`.
 *
 * The prefix (12 lowercase base32 characters) is stored in clear and indexed so
 * the key can be found; the secret (256 bits) is stored only as an HMAC keyed
 * with API_KEY_PEPPER. The full key is shown once, at creation.
 */

const PREFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const PREFIX_LENGTH = 12;
const KEY_PATTERN = /^smg_live_([a-z2-7]{12})_([A-Za-z0-9_-]{43})$/;

export type GeneratedApiKey = { key: string; prefix: string; secretHash: string };
export type ParsedApiKey = { prefix: string; secret: string };

function randomPrefix(): string {
  const bytes = randomBytes(PREFIX_LENGTH);
  // 256 is a multiple of 32, so taking the low 5 bits is unbiased.
  return Array.from(bytes, (byte) => PREFIX_ALPHABET[byte & 31]).join("");
}

export function hashApiKeySecret(pepper: string, secret: string): string {
  return createHmac("sha256", Buffer.from(pepper, "base64")).update(`api-key\u0000${secret}`, "utf8").digest("hex");
}

export function generateApiKey(pepper: string): GeneratedApiKey {
  const prefix = randomPrefix();
  const secret = randomBytes(32).toString("base64url");
  return { key: `smg_live_${prefix}_${secret}`, prefix, secretHash: hashApiKeySecret(pepper, secret) };
}

/** Returns null for anything that is not a well-formed key, without saying why. */
export function parseApiKey(raw: string): ParsedApiKey | null {
  const match = KEY_PATTERN.exec(raw.trim());
  return match ? { prefix: match[1]!, secret: match[2]! } : null;
}

export function verifyApiKeySecret(pepper: string, secret: string, storedHash: string): boolean {
  return safeEqualHex(hashApiKeySecret(pepper, secret), storedHash);
}

/** Safe to display and log: identifies the key without revealing the secret. */
export function maskApiKey(prefix: string): string {
  return `smg_live_${prefix}_••••`;
}
