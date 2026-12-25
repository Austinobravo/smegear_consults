import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { parseEnv } from "@/lib/env/schema";
import { checkWhatsAppConfig } from "@/lib/whatsapp/config";
import { classifyProviderError } from "@/lib/whatsapp/errors";
import { advances, mapStatus, parseWebhook } from "@/lib/whatsapp/payload";
import { signMetaBody, verifyMetaSignature, verifySubscription } from "@/lib/whatsapp/signature";
import { parseLinkAttempt } from "@/modules/whatsapp/contacts.service";
import { maskPhone, toE164 } from "@/modules/whatsapp/phone";
import { DEFAULT_TEMPLATES, parseTemplateBody, renderTemplate, templateParams } from "@/modules/whatsapp/template-rules";

const key = () => randomBytes(32).toString("base64");
const baseEnv = (overrides: Record<string, string> = {}) =>
  parseEnv({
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
  });

describe("WhatsApp configuration", () => {
  it("is off by default and needs nothing", () => {
    const status = checkWhatsAppConfig(baseEnv());
    expect(status).toMatchObject({ enabled: false, ready: false, problems: [], apiVersion: "v26.0" });
  });

  it("names what is missing, never values", () => {
    const status = checkWhatsAppConfig(baseEnv({ WHATSAPP_ENABLED: "true", WHATSAPP_ACCESS_TOKEN: "secret-token-value" }));
    expect(status.ready).toBe(false);
    expect(status.problems).toEqual(expect.arrayContaining(["WHATSAPP_APP_SECRET is not set", "WHATSAPP_PHONE_NUMBER_ID is not set"]));
    expect(JSON.stringify(status)).not.toContain("secret-token-value");
  });

  it("mock mode needs only the webhook secrets and the business number", () => {
    const status = checkWhatsAppConfig(
      baseEnv({ WHATSAPP_ENABLED: "true", WHATSAPP_MODE: "mock", WHATSAPP_APP_SECRET: "s".repeat(32), WHATSAPP_VERIFY_TOKEN: "v".repeat(20), WHATSAPP_BUSINESS_NUMBER: "+234 803 000 1111" }),
    );
    expect(status).toMatchObject({ ready: true, problems: [], businessNumber: "+2348030001111" });
  });

  it("refuses mock mode in production", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        APP_BASE_URL: "https://smegear.com",
        DATABASE_URL: "postgresql://u:p@db/x",
        AUTH_SECRET: "a".repeat(40),
        ADMIN_AUTH_SECRET: "b".repeat(40),
        ENCRYPTION_KEY: key(),
        BLIND_INDEX_KEY: key(),
        TOKEN_PEPPER: key(),
        API_KEY_PEPPER: key(),
        CRON_SECRET: "c".repeat(40),
        SMTP_HOST: "smtp",
        SMTP_USER: "u",
        SMTP_PASS: "p",
        MAIL_FROM: "a@b.co",
        CLOUDINARY_CLOUD_NAME: "c",
        CLOUDINARY_API_KEY: "k",
        CLOUDINARY_API_SECRET: "s",
        WHATSAPP_MODE: "mock",
      }),
    ).toThrow(/WHATSAPP_MODE must be live in production/);
  });
});

describe("webhook signature", () => {
  const secret = "app-secret";
  const body = '{"object":"whatsapp_business_account"}';

  it("accepts Meta's signature over the exact bytes", () => {
    expect(verifyMetaSignature(body, signMetaBody(body, secret), secret)).toBe(true);
  });

  it("rejects a wrong secret, a changed body, and malformed headers", () => {
    expect(verifyMetaSignature(body, signMetaBody(body, "other"), secret)).toBe(false);
    expect(verifyMetaSignature(`${body} `, signMetaBody(body, secret), secret)).toBe(false);
    expect(verifyMetaSignature(body, null, secret)).toBe(false);
    expect(verifyMetaSignature(body, "sha1=abc", secret)).toBe(false);
    expect(verifyMetaSignature(body, signMetaBody(body, secret).slice(0, -2), secret)).toBe(false);
    expect(verifyMetaSignature(body, signMetaBody(body, secret), "")).toBe(false);
  });

  it("echoes the subscription challenge only for the right token", () => {
    const params = (token: string, challenge = "1158201444") => new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": challenge });
    expect(verifySubscription(params("right-token-123456"), "right-token-123456")).toBe("1158201444");
    expect(verifySubscription(params("wrong-token-123456"), "right-token-123456")).toBeNull();
    expect(verifySubscription(params("right-token-123456", "<script>"), "right-token-123456")).toBeNull();
    expect(verifySubscription(new URLSearchParams({ "hub.mode": "other" }), "x")).toBeNull();
  });
});

describe("webhook payload", () => {
  const delivery = (value: unknown) => ({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value }] }] });

  it("reads several messages and statuses, and skips odd items without dropping the rest", () => {
    const parsed = parseWebhook(
      delivery({
        messaging_product: "whatsapp",
        metadata: { phone_number_id: "123" },
        contacts: [{ wa_id: "2348031234567", profile: { name: "Amina" } }],
        messages: [
          { from: "2348031234567", id: "wamid.1", timestamp: "1766000000", type: "text", text: { body: "Hello" } },
          { from: "2348031234567", id: "wamid.2", timestamp: "1766000001", type: "image", image: { id: "555", caption: "My ID" } },
          { from: "not-a-number", id: "wamid.3", timestamp: "1", type: "text" },
        ],
        statuses: [{ id: "wamid.out", status: "delivered", timestamp: "1766000002" }],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.changes[0]!.messages.map((m) => m.id)).toEqual(["wamid.1", "wamid.2"]);
    expect(parsed.changes[0]!.statuses).toHaveLength(1);
    expect(parsed.changes[0]!.skipped).toBe(1);
    expect(parsed.changes[0]!.profiles.get("2348031234567")).toBe("Amina");
  });

  it("rejects a malformed envelope", () => {
    expect(parseWebhook({ object: "page", entry: [] }).ok).toBe(false);
    expect(parseWebhook(delivery({ metadata: {} })).ok).toBe(false);
    expect(parseWebhook("nonsense").ok).toBe(false);
  });

  it("maps Meta's statuses without inventing any", () => {
    expect(mapStatus("sent")).toBe("SENT");
    expect(mapStatus("delivered")).toBe("DELIVERED");
    expect(mapStatus("read")).toBe("READ");
    expect(mapStatus("failed")).toBe("FAILED");
    expect(mapStatus("deleted")).toBeNull();
  });

  it("only moves a status forward", () => {
    expect(advances("ACCEPTED", "SENT")).toBe(true);
    expect(advances("READ", "SENT")).toBe(false);
    expect(advances("READ", "DELIVERED")).toBe(false);
    expect(advances("SENT", "READ")).toBe(true);
    expect(advances("SENT", "FAILED")).toBe(true);
    expect(advances("DELIVERED", "FAILED")).toBe(false);
    expect(advances("FAILED", "READ")).toBe(false);
  });
});

describe("provider errors", () => {
  it("retries rate limits, outages and token problems, not bad numbers or templates", () => {
    expect(classifyProviderError(429, null)).toMatchObject({ code: "rate_limited", retryable: true });
    expect(classifyProviderError(400, { error: { code: 131056 } })).toMatchObject({ code: "rate_limited", retryable: true });
    expect(classifyProviderError(503, null)).toMatchObject({ code: "provider_unavailable", retryable: true });
    expect(classifyProviderError(401, { error: { code: 190 } })).toMatchObject({ code: "auth_failed", retryable: true });
    expect(classifyProviderError(400, { error: { code: 131026 } })).toMatchObject({ code: "undeliverable", retryable: false });
    expect(classifyProviderError(400, { error: { code: 131047 } })).toMatchObject({ code: "window_closed", retryable: false });
    expect(classifyProviderError(400, { error: { code: 132001 } })).toMatchObject({ code: "template_error", retryable: false });
    expect(classifyProviderError(400, { error: { code: 100 } })).toMatchObject({ code: "rejected_100", retryable: false });
  });
});

describe("templates", () => {
  it("numbers named variables in order of first use", () => {
    const parsed = parseTemplateBody("Hello {{customerName}}, ref {{applicationReference}}. Thanks {{customerName}}, see you.");
    expect(parsed).toEqual({
      ok: true,
      variables: ["customerName", "applicationReference"],
      numbered: "Hello {{1}}, ref {{2}}. Thanks {{1}}, see you.",
      examples: ["Amina Bello", "SMG-2026-000123"],
    });
    const values = { customerName: "Chidi", serviceName: "Business name", applicationReference: "SMG-1" };
    expect(templateParams("Hello {{customerName}}, ref {{applicationReference}} is ready.", values)).toEqual(["Chidi", "SMG-1"]);
    expect(renderTemplate("Hello {{customerName}}.", values)).toBe("Hello Chidi.");
  });

  it("refuses unknown variables and Meta's layout rules", () => {
    const unknown = parseTemplateBody("Your NIN is {{nin}} on file.");
    expect(unknown.ok).toBe(false);
    expect(parseTemplateBody("{{customerName}} hello").ok).toBe(false);
    expect(parseTemplateBody("hello {{customerName}}").ok).toBe(false);
    // Meta still refuses (error 100) when only punctuation follows or precedes the variable.
    expect(parseTemplateBody("Reference: {{applicationReference}}.").ok).toBe(false);
    expect(parseTemplateBody("Reference: {{applicationReference}} !\n").ok).toBe(false);
    expect(parseTemplateBody("({{customerName}}) hello").ok).toBe(false);
    expect(parseTemplateBody("").ok).toBe(false);
    expect(parseTemplateBody(`a${"x".repeat(1100)}`).ok).toBe(false);
  });

  it("ships starting drafts that pass the same rules", () => {
    for (const t of DEFAULT_TEMPLATES) expect(parseTemplateBody(t.body, t.purpose).ok, t.name).toBe(true);
  });
});

describe("connection codes and numbers", () => {
  it("reads a code from the connection message, with or without the dash", () => {
    expect(parseLinkAttempt("Connect my SME GEAR account: ABCD-2345")).toBe("ABCD2345");
    expect(parseLinkAttempt("connect my smegear account abcd2345")).toBe("ABCD2345");
    expect(parseLinkAttempt("Connect my SME GEAR account")).toBe("");
    expect(parseLinkAttempt("Hello, about my application ABCD2345")).toBeNull();
  });

  it("formats and masks numbers", () => {
    expect(toE164("2348031234567")).toBe("+2348031234567");
    expect(maskPhone("+2348031234567")).toBe("+234 803 ••• 4567");
    expect(maskPhone("+447700900123")).toBe("+44770 ••• 0123");
  });
});
