import "server-only";

import type { NextAuthConfig } from "next-auth";

import { getEnv } from "@/lib/env";

/**
 * Settings shared by the customer and admin Auth.js instances. Each instance
 * has its own secret, base path and cookie names, so a customer token can never
 * be read as a staff token or the other way round.
 */

export function isSecureDeployment(): boolean {
  return new URL(getEnv().APP_BASE_URL).protocol === "https:";
}

/** Pins Auth.js to APP_BASE_URL, so redirects and callback URLs never trust the Host header. */
export function pinAuthOrigin(): void {
  process.env.AUTH_URL ??= getEnv().APP_BASE_URL;
}

export function authCookies(prefix: string): NonNullable<NextAuthConfig["cookies"]> {
  const secure = isSecureDeployment();
  const options = { httpOnly: true, sameSite: "lax" as const, path: "/", secure };
  const name = (suffix: string, hostOnly = false) =>
    `${secure ? (hostOnly ? "__Host-" : "__Secure-") : ""}${prefix}.${suffix}`;
  return {
    sessionToken: { name: name("session-token"), options },
    callbackUrl: { name: name("callback-url"), options },
    csrfToken: { name: name("csrf-token", true), options },
    pkceCodeVerifier: { name: name("pkce"), options: { ...options, maxAge: 900 } },
    state: { name: name("state"), options: { ...options, maxAge: 900 } },
    nonce: { name: name("nonce"), options },
  };
}

/** Only same-origin, path-only redirects are allowed after sign-in. */
export function safeRedirectPath(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  return value;
}
