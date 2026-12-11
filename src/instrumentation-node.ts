import { EnvValidationError, parseEnv } from "./lib/env/schema";

/**
 * Production: invalid configuration stops the process (fail fast). Throwing is
 * not enough: `next start` logs the error and keeps the process alive, failing
 * every request, which looks healthy to a process supervisor.
 *
 * Development/test: issues are logged by variable name so pages that need no
 * database can still be worked on; `getEnv()` still throws for code that
 * actually needs the missing configuration.
 */
export function validateEnvironmentOnStartup(): void {
  // `next build` prerenders without runtime secrets; validate when serving.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  try {
    parseEnv(process.env);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    if (process.env.NODE_ENV === "production") {
      console.error(`[env] ${error.message}\n[env] Refusing to start.`);
      process.exit(1);
    }
    console.warn(`[env] ${error.message}`);
  }
}
