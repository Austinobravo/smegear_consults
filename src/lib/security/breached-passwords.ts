import "server-only";

import { createHash } from "node:crypto";

import { getEnv } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * Is a password in a known data breach? Uses Have I Been Pwned's "Pwned Passwords" range API
 * (k-anonymity): only the first 5 hex characters of the password's SHA-1 hash are sent, and
 * the service answers with every breached hash sharing that prefix (several hundred, padded
 * with decoys), which we compare here. The password, the full hash and who is asking never
 * leave the server, and nothing is logged or stored.
 *
 * "unknown" means the check could not be made (disabled, slow or unreachable service): callers
 * let the password through, so an outage elsewhere never blocks sign-up or sign-in.
 */
export type BreachResult = "breached" | "clear" | "unknown";

export const BREACH_CHECK_TIMEOUT_MS = 2_000;
/** A real answer is ~30 KB; anything far bigger is not the service we expect. */
const MAX_RESPONSE_BYTES = 512 * 1024;

export const BREACHED_PASSWORD_MESSAGE =
  "This password has appeared in a data breach on another website, so it is not safe to use. Choose a different one.";

type Options = { baseUrl: string; fetchImpl?: typeof fetch; timeoutMs?: number };

export async function checkPasswordBreach(password: string, options: Options): Promise<BreachResult> {
  const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const fetchImpl = options.fetchImpl ?? fetch;
  let text: string;
  try {
    const response = await fetchImpl(new URL(`/range/${prefix}`, options.baseUrl), {
      // Padding hides how many real matches the prefix has from anyone watching the traffic.
      headers: { "Add-Padding": "true", "User-Agent": "password-breach-check" },
      signal: AbortSignal.timeout(options.timeoutMs ?? BREACH_CHECK_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) {
      log.warn("password_breach_check.unavailable", { reason: `http_${response.status}` });
      return "unknown";
    }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > MAX_RESPONSE_BYTES) {
      log.warn("password_breach_check.unavailable", { reason: "too_large" });
      return "unknown";
    }
    text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      log.warn("password_breach_check.unavailable", { reason: "too_large" });
      return "unknown";
    }
  } catch (error) {
    const reason = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "network";
    log.warn("password_breach_check.unavailable", { reason });
    return "unknown";
  }
  for (const line of text.split("\n")) {
    const [lineSuffix, count] = line.trim().split(":");
    // Padding entries have a count of 0.
    if (lineSuffix?.toUpperCase() === suffix && Number(count) > 0) return "breached";
  }
  return "clear";
}

/** The configured check: "unknown" when it is switched off (PASSWORD_BREACH_CHECK=false). */
export async function passwordBreachStatus(password: string): Promise<BreachResult> {
  const env = getEnv();
  if (!env.PASSWORD_BREACH_CHECK) return "unknown";
  return checkPasswordBreach(password, { baseUrl: env.PASSWORD_BREACH_API_URL });
}
