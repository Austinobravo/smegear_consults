import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta signs every webhook delivery: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the
 * raw body, keyed with the app secret>`. The raw bytes are checked before anything parses
 * them, and the comparison takes the same time whatever the input.
 */

export function signMetaBody(rawBody: Uint8Array | string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

export function verifyMetaSignature(rawBody: Uint8Array | string, header: string | null | undefined, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const given = Buffer.from(match[1]!, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Meta's subscription check: the challenge is echoed only for the right token. */
export function verifySubscription(params: URLSearchParams, verifyToken: string): string | null {
  if (params.get("hub.mode") !== "subscribe" || !verifyToken) return null;
  const token = Buffer.from(params.get("hub.verify_token") ?? "");
  const expected = Buffer.from(verifyToken);
  if (token.length !== expected.length || !timingSafeEqual(token, expected)) return null;
  const challenge = params.get("hub.challenge");
  // Meta sends a number; anything else is not echoed.
  return challenge && /^[A-Za-z0-9_-]{1,128}$/.test(challenge) ? challenge : null;
}
