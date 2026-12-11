import { describe, expect, it } from "vitest";

import { siteConfig } from "@/config/site";
import { contactSchema } from "@/modules/contact/contact.schema";
import { sendContactMessage } from "@/modules/contact/contact.service";

import { setupTestDatabase, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();

function input(overrides: Record<string, string> = {}) {
  return contactSchema.parse({
    name: "Amina Bello",
    email: uniqueEmail("visitor"),
    message: "I would like to register a business name for my bakery.",
    ...overrides,
  });
}

describe("contact messages", () => {
  it("emails the business inbox with the visitor as reply-to", async () => {
    const message = input({ service: "cac-business-name", phone: "+234 803 123 4567" });
    expect(await sendContactMessage(message, uniqueMeta())).toEqual({ ok: true });
    const mail = t.lastMailTo(siteConfig.contact.email);
    expect(mail.replyTo).toBe(message.email);
    expect(mail.subject).toBe("Website enquiry from Amina Bello");
    expect(mail.text).toContain("CAC Business Name Registration");
    expect(mail.text).toContain("bakery");
  });

  it("escapes what visitors type", async () => {
    await sendContactMessage(input({ name: "Eve <script>", message: "<img src=x onerror=alert(1)> hello there" }), uniqueMeta());
    const mail = t.lastMailTo(siteConfig.contact.email);
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<img src=x");
    expect(mail.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("silently drops honeypot submissions", async () => {
    const before = t.outbox.length;
    expect(await sendContactMessage(input({ website: "https://spam.example" }), uniqueMeta())).toEqual({ ok: true });
    expect(t.outbox.length).toBe(before);
  });

  it("limits each client to 5 messages an hour", async () => {
    const meta = uniqueMeta();
    for (let i = 0; i < 5; i++) expect((await sendContactMessage(input(), meta)).ok).toBe(true);
    expect(await sendContactMessage(input(), meta)).toEqual({ ok: false, reason: "rate_limited" });
  });
});
