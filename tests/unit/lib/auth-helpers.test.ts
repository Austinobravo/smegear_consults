import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "@/lib/auth/shared";
import { adminOtpEmail, escapeHtml, passwordResetEmail, verificationEmail } from "@/lib/mailer/templates";
import { requestMetaFromHeaders } from "@/lib/security/request-meta";
import { ipAllowed, parseCidr } from "@/modules/api-keys/api-keys.service";
import { isSensitiveKey, redact } from "@/modules/audit/redact";
import { loginSchema, newPasswordSchema, registerSchema } from "@/modules/authentication/auth.schema";
import { isLocked, lockUntilAfterFailure } from "@/modules/authentication/lockout";

describe("lockout backoff", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  it("starts at the threshold and doubles up to one hour", () => {
    expect(lockUntilAfterFailure(4, now)).toBeNull();
    const minutes = (n: number) => (lockUntilAfterFailure(n, now)!.getTime() - now.getTime()) / 60_000;
    expect([5, 6, 7, 8].map(minutes)).toEqual([1, 2, 4, 8]);
    expect(minutes(30)).toBe(60);
    expect(isLocked(new Date(now.getTime() + 1), now)).toBe(true);
    expect(isLocked(now, now)).toBe(false);
    expect(isLocked(null, now)).toBe(false);
  });
});

describe("audit redaction", () => {
  it("redacts secrets and identifiers at any depth, by whole words", () => {
    const result = redact({
      password: "x",
      newPassword: "x",
      otpCode: "123456",
      nested: { applicant: { nin: "123", BVN: "456", accountNumber: "0123456789", date_of_birth: "1990-01-01" } },
      list: [{ apiKey: "smg_live_x" }],
      shipping: "kept",
      planning: "kept",
      reason: "kept",
    });
    expect(result).toEqual({
      password: "[redacted]",
      newPassword: "[redacted]",
      otpCode: "[redacted]",
      nested: {
        applicant: { nin: "[redacted]", BVN: "[redacted]", accountNumber: "[redacted]", date_of_birth: "[redacted]" },
      },
      list: [{ apiKey: "[redacted]" }],
      shipping: "kept",
      planning: "kept",
      reason: "kept",
    });
    expect(isSensitiveKey("authorizationHeader")).toBe(true);
    expect(isSensitiveKey("services")).toBe(false);
  });
});

describe("request metadata", () => {
  it("takes the first forwarded IP, ignores invalid values and truncates user agents", () => {
    const meta = requestMetaFromHeaders(
      new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1", "user-agent": "a".repeat(500) }),
    );
    expect(meta.ip).toBe("203.0.113.5");
    expect(meta.userAgent).toHaveLength(300);
    expect(requestMetaFromHeaders(new Headers({ "x-forwarded-for": "<script>" })).ip).toBeNull();
  });
});

describe("redirect safety", () => {
  it("allows only same-origin paths", () => {
    expect(safeRedirectPath("/account?tab=1", "/x")).toBe("/account?tab=1");
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", undefined, 42]) {
      expect(safeRedirectPath(bad, "/account")).toBe("/account");
    }
  });
});

describe("IP allowlists", () => {
  it("parses and matches CIDR blocks", () => {
    expect(parseCidr("192.168.1.0/24")).toEqual({ address: "192.168.1.0", prefix: 24, family: "ipv4" });
    expect(parseCidr("2001:db8::1")).toEqual({ address: "2001:db8::1", prefix: 128, family: "ipv6" });
    expect(parseCidr("300.1.1.1")).toBeNull();
    expect(ipAllowed("192.168.1.9", ["192.168.1.0/24"])).toBe(true);
    expect(ipAllowed("192.168.2.9", ["192.168.1.0/24"])).toBe(false);
    expect(ipAllowed(null, [])).toBe(true);
  });
});

describe("authentication schemas", () => {
  it("normalises emails and applies the password policy only to new passwords", () => {
    expect(loginSchema.parse({ email: "  Ada@Example.COM ", password: "x" }).email).toBe("ada@example.com");
    expect(newPasswordSchema.safeParse("short").success).toBe(false);
    expect(newPasswordSchema.safeParse("aaaaaaaaaaaa").success).toBe(false);
    expect(newPasswordSchema.safeParse("password12345").success).toBe(false);
    expect(newPasswordSchema.safeParse("a sunny day in yola").success).toBe(true);
  });

  it("requires consent and rejects passwords containing the email name", () => {
    const base = { fullName: "Ada Obi", email: "adaobi@example.com", password: "a sunny day in yola" };
    expect(registerSchema.safeParse({ ...base, acceptTerms: true }).success).toBe(true);
    expect(registerSchema.safeParse({ ...base, acceptTerms: false }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "adaobi is my name", acceptTerms: true }).success).toBe(false);
  });
});

describe("email templates", () => {
  it("escapes every interpolated value", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    const mail = verificationEmail({ name: "<img src=x onerror=alert(1)>", url: "https://x.example/?a=1&b=2", expiresHours: 24 });
    expect(mail.html).not.toContain("<img src=x");
    expect(mail.html).toContain("a=1&amp;b=2");
  });

  it("keeps the OTP out of the subject line", () => {
    const mail = adminOtpEmail({ name: "Bola", code: "482913", expiresMinutes: 10 });
    expect(mail.subject).not.toContain("482913");
    expect(mail.text).toContain("482913");
  });

  it("states link lifetimes", () => {
    expect(passwordResetEmail({ name: "A", url: "https://x", expiresMinutes: 30 }).text).toContain("30 minutes");
  });
});
