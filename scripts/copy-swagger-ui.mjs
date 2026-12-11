// Copies Swagger UI's static assets into public/swagger-ui/ so /api/docs serves
// them from our own origin (no CDN, no inline script; CSP-friendly).
// Runs before `next dev` and `next build`; the output is not committed.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const source = path.dirname(require.resolve("swagger-ui-dist/package.json"));
const target = path.resolve("public/swagger-ui");
mkdirSync(target, { recursive: true });

for (const file of ["swagger-ui.css", "swagger-ui-bundle.js", "favicon-32x32.png", "LICENSE"]) {
  copyFileSync(path.join(source, file), path.join(target, file));
}

writeFileSync(
  path.join(target, "init.js"),
  `window.addEventListener("load", function () {
  window.ui = SwaggerUIBundle({
    url: "/api/v1/openapi.json",
    dom_id: "#swagger-ui",
    deepLinking: true,
    persistAuthorization: false,
    tryItOutEnabled: false,
    // API keys go in the Authorization header only.
    withCredentials: true,
  });
});
`,
);
console.log("Swagger UI assets copied to public/swagger-ui/");
