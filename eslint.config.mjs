import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Zod must be configured before any schema is defined (see src/lib/zod.ts).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/zod.ts", "src/generated/**"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "zod", message: "Import { z } from \"@/lib/zod\" so the browser-safe configuration applies." }] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored Swagger UI assets, copied from swagger-ui-dist by scripts/copy-swagger-ui.mjs.
    "public/swagger-ui/**",
  ]),
]);

export default eslintConfig;
