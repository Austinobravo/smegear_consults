import { afterEach, describe, expect, it, vi } from "vitest";

import { API_CSP, DOCS_CSP, pageCsp, securityHeaders } from "@/config/security-headers";
import { log, sanitizeFields } from "@/lib/log";

const directives = (csp: string) => Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));

describe("security headers", () => {
  it("locks pages to our origin, blocks framing, plugins and foreign form posts", () => {
    const csp = directives(pageCsp({ development: false }));
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["form-action"]).toEqual(["'self'"]);
    expect(csp["base-uri"]).toEqual(["'self'"]);
    expect(csp["connect-src"]).toEqual(["'self'"]);
    expect(csp["frame-src"]).toEqual(["'none'"]);
    for (const sources of Object.values(csp)) for (const source of sources) expect(source).not.toMatch(/^(https?:|\*)/);
  });

  it("allows eval and the hot-reload socket in development only", () => {
    expect(pageCsp({ development: false })).not.toContain("unsafe-eval");
    expect(pageCsp({ development: false })).not.toContain("ws:");
    expect(pageCsp({ development: true })).toContain("'unsafe-eval'");
  });

  it("gives API responses and Swagger UI their own stricter policies, in order", () => {
    expect(directives(API_CSP)["default-src"]).toEqual(["'none'"]);
    expect(directives(DOCS_CSP)["script-src"]).toEqual(["'self'"]);
    const rules = securityHeaders({ development: false });
    expect(rules.map((r) => r.source)).toEqual(["/:path*", "/api/:path*", "/api/docs"]);
    const global = Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
    expect(global).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cross-Origin-Opener-Policy": "same-origin",
    });
    expect(global["Strict-Transport-Security"]).toMatch(/max-age=\d{8,}/);
    expect(global["Permissions-Policy"]).toContain("camera=()");
    expect(global["X-Robots-Tag"]).toBeUndefined();
  });

  it("tells search engines not to index a staging copy", () => {
    const global = Object.fromEntries(securityHeaders({ development: false, staging: true })[0]!.headers.map((h) => [h.key, h.value]));
    expect(global["X-Robots-Tag"]).toBe("noindex, nofollow");
  });
});

describe("structured log fields", () => {
  it("redacts fields whose names suggest personal or secret data, and trims long values", () => {
    const clean = sanitizeFields({ requestId: "r1", email: "a@b.c", toEmail: "x", password: "p", authorization: "Bearer x", nin: "123", template: "t", count: 3, long: "x".repeat(600), skip: undefined });
    expect(clean).toMatchObject({ requestId: "r1", template: "t", count: 3, email: "[redacted]", toEmail: "[redacted]", password: "[redacted]", authorization: "[redacted]", nin: "[redacted]" });
    expect(clean.long).toHaveLength(500);
    expect(clean).not.toHaveProperty("skip");
  });

  describe("LOG_LEVEL", () => {
    const original = process.env.LOG_LEVEL;
    afterEach(() => {
      if (original === undefined) delete process.env.LOG_LEVEL;
      else process.env.LOG_LEVEL = original;
    });

    it("writes info and above by default, and only what the configured level allows", () => {
      const out = vi.spyOn(console, "log").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      delete process.env.LOG_LEVEL;
      log.debug("test.debug");
      log.info("test.info");
      expect(out).toHaveBeenCalledTimes(1);
      expect(JSON.parse(out.mock.calls[0]![0] as string)).toMatchObject({ level: "info", event: "test.info" });

      process.env.LOG_LEVEL = "warn";
      log.info("test.info");
      log.warn("test.warn");
      expect(out).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);

      process.env.LOG_LEVEL = "debug";
      log.debug("test.debug");
      expect(out).toHaveBeenCalledTimes(2);
    });
  });
});
