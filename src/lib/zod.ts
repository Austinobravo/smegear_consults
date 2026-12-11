import { z } from "zod";

/**
 * Import `z` from here, never from "zod" directly (enforced by ESLint).
 *
 * In the browser, Zod's JIT probes for `new Function` the first time an object
 * schema is defined. Our Content-Security-Policy forbids eval, so the browser
 * reports a violation even though Zod catches the error. `jitless` skips the
 * probe; it must run before any schema module is evaluated, which importing
 * this module first guarantees. The server has no CSP and keeps the faster path.
 */
if (typeof window !== "undefined") z.config({ jitless: true });

export { z };
