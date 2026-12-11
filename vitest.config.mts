import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside a React Server environment; tests run server code directly.
      "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    restoreMocks: true,
    // Integration tests run multi-step flows against an in-process Postgres (PGlite); the 5 s
    // default is too tight on low-memory machines. A real hang still fails, just later.
    testTimeout: 30_000,
    hookTimeout: 120_000,
    setupFiles: ["tests/support/setup-env.ts"],
  },
});
