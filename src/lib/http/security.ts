import { timingSafeEqual } from "node:crypto";

import { getEnv } from "@/lib/env";

/**
 * CSRF defence for cookie-authenticated mutating requests: the browser's
 * Origin header must be our own origin. Browsers always send Origin on
 * cross-site and same-site POST/PUT/DELETE fetches; a request without one is refused.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(getEnv().APP_BASE_URL).origin;
  } catch {
    return false;
  }
}

/** Scheduler authentication: `Authorization: Bearer <CRON_SECRET>`, compared in constant time. */
export function hasCronSecret(request: Request): boolean {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]!, "utf8");
  const expected = Buffer.from(getEnv().CRON_SECRET, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
