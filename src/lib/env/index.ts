import "server-only";

import { type Env, parseEnv } from "./schema";

export type { Env } from "./schema";
export { isCloudinaryConfigured, isSmtpConfigured } from "./schema";

let cached: Env | undefined;

/**
 * Validated server configuration. Parsed once per process on first use;
 * `instrumentation.ts` calls it at startup so a misconfigured deployment
 * fails fast instead of on the first request.
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
