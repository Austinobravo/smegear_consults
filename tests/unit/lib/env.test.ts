import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { EnvValidationError, parseEnv } from "@/lib/env/schema";

const key = () => randomBytes(32).toString("base64");

function validEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "development",
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: "postgresql://user:pass@localhost:5432/smegear",
    AUTH_SECRET: "a".repeat(40),
    ADMIN_AUTH_SECRET: "b".repeat(40),
    ENCRYPTION_KEY: key(),
    BLIND_INDEX_KEY: key(),
    TOKEN_PEPPER: key(),
    API_KEY_PEPPER: key(),
    CRON_SECRET: "c".repeat(40),
    ...overrides,
  };
}

const productionIntegrations = {
  NODE_ENV: "production",
  APP_BASE_URL: "https://smegear.example",
  SMTP_HOST: "smtp.example.com",
  SMTP_USER: "ops@smegear.example",
  SMTP_PASS: "app-password",
  MAIL_FROM: "ops@smegear.example",
  CLOUDINARY_CLOUD_NAME: "cloud",
  CLOUDINARY_API_KEY: "123",
  CLOUDINARY_API_SECRET: "secret",
};

function issuesOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues;
    throw error;
  }
  throw new Error("expected EnvValidationError");
}

describe("parseEnv", () => {
  it("accepts a valid development configuration and applies defaults", () => {
    const env = parseEnv(validEnv());
    expect(env.SMTP_PORT).toBe(587);
    expect(env.SMTP_SECURE).toBe(false);
    expect(env.MAIL_FROM_NAME).toBe("SME GEAR");
    expect(env.ENCRYPTION_KEYS_PREVIOUS).toEqual([]);
    expect(env.UPLOAD_MAX_FILE_BYTES).toBe(8 * 1024 * 1024);
  });

  it('accepts MAIL_FROM as a bare address or in the "Name" <address> form', () => {
    expect(parseEnv(validEnv({ MAIL_FROM: '"SmeGear" <noreply@smegear.example>' })).MAIL_FROM).toBe("noreply@smegear.example");
    expect(parseEnv(validEnv({ MAIL_FROM: "SME GEAR <noreply@smegear.example>" })).MAIL_FROM).toBe("noreply@smegear.example");
    expect(() => parseEnv(validEnv({ MAIL_FROM: "SME GEAR <not-an-address>" }))).toThrow(/MAIL_FROM/);
  });

  it("treats empty values (KEY= lines in dotenv files) as unset", () => {
    const env = parseEnv(
      validEnv({ NEXTAUTH_URL: "", MAIL_FROM: "", SMTP_PORT: "", SMTP_SECURE: " ", ENCRYPTION_KEYS_PREVIOUS: "" }),
    );
    expect(env.NEXTAUTH_URL).toBeUndefined();
    expect(env.MAIL_FROM).toBeUndefined();
    expect(env.SMTP_PORT).toBe(587);
    expect(env.SMTP_SECURE).toBe(false);
    expect(env.ENCRYPTION_KEYS_PREVIOUS).toEqual([]);
  });

  it("parses the shipped .env.example after required secrets are filled in", async () => {
    const { readFileSync } = await import("node:fs");
    const example = Object.fromEntries(
      readFileSync(".env.example", "utf8")
        .split(/\r?\n/)
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    const filled = { ...example, ...validEnv() };
    expect(() => parseEnv(filled)).not.toThrow();
  });

  it("treats an empty required variable as missing", () => {
    const issues = issuesOf(() => parseEnv(validEnv({ DATABASE_URL: "" })));
    expect(issues).toContain("DATABASE_URL is required");
  });

  it("reports every missing required variable by name", () => {
    const issues = issuesOf(() => parseEnv({}));
    for (const name of ["APP_BASE_URL", "DATABASE_URL", "AUTH_SECRET", "ENCRYPTION_KEY", "CRON_SECRET"]) {
      expect(issues.some((i) => i.startsWith(name))).toBe(true);
    }
  });

  it("rejects encryption keys that are not 32 bytes", () => {
    const issues = issuesOf(() =>
      parseEnv(validEnv({ ENCRYPTION_KEY: randomBytes(16).toString("base64") })),
    );
    expect(issues.some((i) => i.startsWith("ENCRYPTION_KEY"))).toBe(true);
  });

  it("never echoes secret values in error messages", () => {
    const weak = "short-secret-value";
    const issues = issuesOf(() => parseEnv(validEnv({ AUTH_SECRET: weak })));
    expect(issues.join("\n")).not.toContain(weak);
  });

  it("requires customer and admin auth secrets to differ", () => {
    const same = "s".repeat(40);
    const issues = issuesOf(() => parseEnv(validEnv({ AUTH_SECRET: same, ADMIN_AUTH_SECRET: same })));
    expect(issues.some((i) => i.startsWith("ADMIN_AUTH_SECRET"))).toBe(true);
  });

  it("requires distinct cryptographic keys", () => {
    const shared = key();
    const issues = issuesOf(() =>
      parseEnv(validEnv({ ENCRYPTION_KEY: shared, BLIND_INDEX_KEY: shared })),
    );
    expect(issues.some((i) => i.includes("must all differ"))).toBe(true);
  });

  it("parses previous encryption keys for rotation", () => {
    const previous = key();
    const env = parseEnv(validEnv({ ENCRYPTION_KEYS_PREVIOUS: `k0:${previous}` }));
    expect(env.ENCRYPTION_KEYS_PREVIOUS).toEqual([{ id: "k0", key: previous }]);
  });

  it("rejects malformed previous keys", () => {
    const issues = issuesOf(() => parseEnv(validEnv({ ENCRYPTION_KEYS_PREVIOUS: "k0-no-separator" })));
    expect(issues.some((i) => i.startsWith("ENCRYPTION_KEYS_PREVIOUS"))).toBe(true);
  });

  it("fails fast in production when integrations are missing", () => {
    const issues = issuesOf(() =>
      parseEnv(validEnv({ NODE_ENV: "production", APP_BASE_URL: "https://smegear.example" })),
    );
    for (const name of ["SMTP_HOST", "SMTP_PASS", "MAIL_FROM", "CLOUDINARY_API_SECRET"]) {
      expect(issues).toContain(`${name} is required in production`);
    }
  });

  it("requires https in production", () => {
    const issues = issuesOf(() =>
      parseEnv(validEnv({ ...productionIntegrations, APP_BASE_URL: "http://smegear.example" })),
    );
    expect(issues).toContain("APP_BASE_URL must use https in production");
  });

  it("allows plain http in production only for loopback addresses", () => {
    expect(() => parseEnv(validEnv({ ...productionIntegrations, APP_BASE_URL: "http://localhost:3100" }))).not.toThrow();
    expect(() => parseEnv(validEnv({ ...productionIntegrations, APP_BASE_URL: "http://127.0.0.1:3100" }))).not.toThrow();
    const issues = issuesOf(() =>
      parseEnv(validEnv({ ...productionIntegrations, APP_BASE_URL: "http://localhost.evil.example" })),
    );
    expect(issues).toContain("APP_BASE_URL must use https in production");
  });

  it("accepts a complete production configuration", () => {
    expect(() => parseEnv(validEnv(productionIntegrations))).not.toThrow();
  });

  it("caps upload size below the proxy body buffer", () => {
    const issues = issuesOf(() =>
      parseEnv(validEnv({ UPLOAD_MAX_FILE_BYTES: String(20 * 1024 * 1024) })),
    );
    expect(issues.some((i) => i.startsWith("UPLOAD_MAX_FILE_BYTES"))).toBe(true);
  });
});
