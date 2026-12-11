import { DOCS_CSP } from "@/config/security-headers";

/** Swagger UI for /api/v1, served from our own origin (assets copied by scripts/copy-swagger-ui.mjs). */
const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>SME GEAR API documentation</title>
  <link rel="icon" href="/swagger-ui/favicon-32x32.png">
  <link rel="stylesheet" href="/swagger-ui/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <noscript>The interactive documentation needs JavaScript. The raw specification is at <a href="/api/v1/openapi.json">/api/v1/openapi.json</a>.</noscript>
  <script src="/swagger-ui/swagger-ui-bundle.js"></script>
  <script src="/swagger-ui/init.js"></script>
</body>
</html>`;

export async function GET() {
  return new Response(PAGE, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Content-Security-Policy": DOCS_CSP,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
