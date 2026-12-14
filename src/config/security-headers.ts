/**
 * HTTP security headers for every response, applied from `next.config.ts`.
 * Pure data (no server-only imports) so it can be unit-tested and loaded by the config.
 *
 * Why the page CSP allows inline scripts: the app uses Cache Components (partial
 * prerendering), so the static shell is built once and cannot carry a per-request
 * nonce, and React's streaming and the bundler bootstrap are inline scripts. Every
 * other source is locked to our own origin, plugins and framing are blocked, and no
 * component renders untrusted HTML (`dangerouslySetInnerHTML` is not used), so
 * React's output encoding remains the XSS defence. See docs/security.md.
 */

export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

const policy = (directives: Record<string, string[]>) =>
  Object.entries(directives)
    .map(([name, values]) => (values.length ? `${name} ${values.join(" ")}` : name))
    .join("; ");

export function pageCsp({ development }: { development: boolean }) {
  return policy({
    "default-src": ["'self'"],
    // 'unsafe-eval' only in development: React uses eval there to rebuild server error stacks.
    "script-src": ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : [])],
    // React renders style attributes, and GSAP animates through them.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "media-src": ["'self'"],
    // Hot reloading uses a websocket in development only.
    "connect-src": ["'self'", ...(development ? ["ws:", "wss:"] : [])],
    "frame-src": ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  });
}

/** JSON and file responses never need to run or embed anything. */
export const API_CSP = policy({ "default-src": ["'none'"], "frame-ancestors": ["'none'"], "base-uri": ["'none'"] });

/** Swagger UI, served from our own origin with no inline scripts (see src/app/api/docs/route.ts). */
export const DOCS_CSP = policy({
  "default-src": ["'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:"],
  "connect-src": ["'self'"],
  "frame-ancestors": ["'none'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
});

const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "autoplay=()",
  "camera=()",
  "display-capture=()",
  "geolocation=()",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  "payment=()",
  "publickey-credentials-get=()",
  "usb=()",
  "browsing-topics=()",
].join(", ");

/** Rules in order: for the same header, the last matching rule wins. */
export function securityHeaders({ development, staging = false }: { development: boolean; staging?: boolean }): HeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: pageCsp({ development }) },
        // Ignored by browsers over plain HTTP, so it is safe to send everywhere.
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        { key: "X-DNS-Prefetch-Control", value: "off" },
        { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
        // A staging copy must never appear in search results.
        ...(staging ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : []),
      ],
    },
    { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: API_CSP }] },
    { source: "/api/docs", headers: [{ key: "Content-Security-Policy", value: DOCS_CSP }] },
  ];
}
