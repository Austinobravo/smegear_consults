import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Keyed hashes for values that must be looked up or compared but never stored:
 * blind indexes (NIN/BVN), single-use tokens, OTP codes and IP addresses.
 * Every hash is domain-separated, so the same input under two purposes never
 * produces the same output.
 */

export type BlindIndexDomain = "nin" | "bvn" | "phone";

function hmacHex(key: string, domain: string, value: string): string {
  return createHmac("sha256", Buffer.from(key, "base64")).update(`${domain}\u0000${value}`, "utf8").digest("hex");
}

/** Digits only, so "1234 567 8901" and "12345678901" index identically. */
export function normalizeIdentityNumber(value: string): string {
  return value.replace(/\D/g, "");
}

/** Deterministic HMAC used to find or de-duplicate encrypted identity numbers. */
export function blindIndex(key: string, domain: BlindIndexDomain, value: string): string {
  const normalized = normalizeIdentityNumber(value);
  if (!normalized) throw new Error("Cannot index an empty identity number");
  return hmacHex(key, `blind-index:${domain}`, normalized);
}

/** A URL-safe random token with 256 bits of entropy (email verification, password reset). */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(pepper: string, token: string): string {
  return hmacHex(pepper, "token", token);
}

/** A uniformly random numeric code, zero-padded (admin login OTP). */
export function generateOtp(digits = 6): string {
  return randomInt(0, 10 ** digits)
    .toString()
    .padStart(digits, "0");
}

/** Bound to the challenge, so a code hash cannot be replayed against another challenge. */
export function hashOtp(pepper: string, challengeId: string, code: string): string {
  return hmacHex(pepper, `otp:${challengeId}`, code);
}

/** Pseudonymous IP for sessions, audit and rate limiting: correlatable, but not reversible without the pepper. */
export function hashIp(pepper: string, ip: string): string {
  return hmacHex(pepper, "ip", ip.trim().toLowerCase());
}

/** Constant-time comparison of two hex digests. */
export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}
