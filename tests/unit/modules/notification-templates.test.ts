import { describe, expect, it } from "vitest";

import { classifyMailError } from "@/lib/mailer";
import {
  checkPayload,
  InvalidPayloadError,
  redactSensitive,
  renderTemplate,
  TEMPLATE_NAMES,
  type TemplateName,
} from "@/modules/notifications/templates";

const urls = { base: "https://smegear.example" };
const base = { name: "Amina Bello", reference: "SMG-COY-2612-7KQ4M9", serviceName: "CAC company registration", audience: "account" as const };

const SAMPLES: Record<TemplateName, unknown> = {
  "application.submitted": base,
  "application.status_changed": { ...base, status: "UNDER_REVIEW" },
  "application.action_required": { ...base, reason: "Please upload a clearer passport photograph." },
  "application.approved": { ...base },
  "application.rejected": { ...base, reason: "The proposed name is already registered." },
  "application.created_by_staff": base,
  "conversation.staff_replied": { name: base.name, reference: base.reference, serviceName: base.serviceName, applicationId: "0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091" },
  "application.reminder": { name: base.name, reference: base.reference, serviceName: base.serviceName, applicationId: "0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091", reason: "draft", attempt: 1 },
  "staff.notice": { title: `New message from the applicant`, body: `CAC company registration, ${base.reference}`, path: "/admin/applications/0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091/messages" },
  "staff.new_submission": { reference: base.reference, serviceName: base.serviceName, channel: "partner" },
  "management.alert": {
    title: "Overdue work",
    reference: base.reference,
    serviceName: base.serviceName,
    status: "Under review",
    staffName: "Tunde Bakare",
    overdue: "2 days",
    reason: "Review not started. NIN 12345678901 on file.",
    path: "/admin/applications/0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091",
  },
  "management.summary": { period: `the day before ${base.reference}`, counts: [{ label: "New applications", value: 4 }] },
  "privacy.deletion_requested": { name: base.name, reference: base.reference },
  "privacy.deletion_completed": { name: base.name, reference: base.reference },
  "privacy.deletion_declined": { name: base.name, reference: base.reference, reason: "Your application SMG-1 is still being processed." },
};

describe("notification templates", () => {
  it.each(TEMPLATE_NAMES)("%s renders a branded HTML and plain-text email with the reference", (template) => {
    const email = renderTemplate(template, SAMPLES[template], urls);
    expect(email.subject).toContain(
      template === "application.created_by_staff" ? "CAC company registration" : template === "staff.notice" ? "New message from the applicant" : base.reference,
    );
    expect(email.text).toContain(base.reference);
    expect(email.html).toContain(base.reference);
    expect(email.html).toContain("SME GEAR");
    expect(email.html).toMatch(/^<!doctype html>/);
    expect(email.text).not.toContain("<");
  });

  it("links account holders to their account, and gives partner applicants the reference and contact details", () => {
    const account = renderTemplate("application.submitted", base, urls);
    expect(account.html).toContain("https://smegear.example/account");
    const guest = renderTemplate("application.submitted", { ...base, audience: "guest" }, urls);
    expect(guest.html).not.toContain("/account");
    expect(guest.text).toContain("Quote your reference");
  });

  it("tells the applicant about a new message without its text, linking to the conversation", () => {
    const email = renderTemplate("conversation.staff_replied", SAMPLES["conversation.staff_replied"], urls);
    expect(email.html).toContain("https://smegear.example/account/applications/0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091/messages");
    expect(email.text).toContain("we do not put messages in emails");
    expect(() => checkPayload("conversation.staff_replied", { ...(SAMPLES["conversation.staff_replied"] as object), body: "hello" } as never)).toThrow(InvalidPayloadError);
  });

  it("keeps identity numbers out of management alert emails and links only into the admin portal", () => {
    const email = renderTemplate("management.alert", SAMPLES["management.alert"], urls);
    expect(email.text).not.toContain("12345678901");
    expect(email.text).toContain("[number removed]");
    expect(email.text).toContain("Assigned officer: Tunde Bakare");
    expect(() => renderTemplate("management.alert", { ...(SAMPLES["management.alert"] as object), path: "https://evil.example/x" }, urls)).toThrow();
  });

  it("only links staff notice emails inside the staff portal", () => {
    expect(() => checkPayload("staff.notice", { title: "x", body: "y", path: "https://evil.example/admin" })).toThrow(InvalidPayloadError);
    expect(() => checkPayload("staff.notice", { title: "x", body: "y", path: "/account/x" })).toThrow(InvalidPayloadError);
    const email = renderTemplate("staff.notice", SAMPLES["staff.notice"], urls);
    expect(email.html).toContain("https://smegear.example/admin/applications/0193a5b2-7c1d-7e2f-8a3b-4c5d6e7f8091/messages");
    expect(email.text).toContain("/admin/notifications/preferences");
  });

  it("escapes staff and applicant wording", () => {
    const email = renderTemplate("application.action_required", { ...base, name: "<b>Amina</b>", reason: `<script>alert(1)</script> & "quotes"` }, urls);
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).not.toContain("<b>Amina");
  });

  it("removes identity, bank and phone numbers from staff wording", () => {
    expect(redactSensitive("NIN 12345678901 does not match")).toBe("NIN [number removed] does not match");
    expect(redactSensitive("account 0123 456 789 at GTBank")).toBe("account [number removed] at GTBank");
    expect(redactSensitive("call +234 803 123 4567")).toBe("call [number removed]");
    expect(redactSensitive("upload 2 documents by 2026-12-20")).toBe("upload 2 documents by 2026-12-20");
    expect(redactSensitive("BVN 223.344.556.67 or 123/456/789/01")).toBe("BVN [number removed] or [number removed]");
    const email = renderTemplate("application.action_required", { ...base, reason: "BVN 22233344455 is invalid" }, urls);
    expect(email.html + email.text).not.toContain("22233344455");
  });

  it("refuses unknown templates and payloads with unexpected or missing fields", () => {
    expect(() => renderTemplate("password.reset", base, urls)).toThrow(InvalidPayloadError);
    expect(() => renderTemplate("application.submitted", { ...base, nin: "12345678901" }, urls)).toThrow(InvalidPayloadError);
    expect(() => renderTemplate("application.submitted", { name: "A" }, urls)).toThrow(InvalidPayloadError);
    expect(() => checkPayload("application.approved", { ...base, reference: "not a reference" })).toThrow(InvalidPayloadError);
  });
});

describe("classifyMailError", () => {
  it("keeps only codes, and treats 5xx rejections as permanent except login failures", () => {
    expect(classifyMailError(Object.assign(new Error("550 5.1.1 <amina@example.com>: no such user"), { code: "EENVELOPE", responseCode: 550 }))).toEqual({
      code: "EENVELOPE 550",
      permanent: true,
    });
    expect(classifyMailError(Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 }))).toEqual({ code: "EAUTH 535", permanent: false });
    expect(classifyMailError(Object.assign(new Error("try later"), { code: "EMESSAGE", responseCode: 421 }))).toEqual({ code: "EMESSAGE 421", permanent: false });
    expect(classifyMailError(Object.assign(new Error("no recipients"), { code: "EENVELOPE" }))).toEqual({ code: "EENVELOPE", permanent: true });
    expect(classifyMailError(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }))).toEqual({ code: "ETIMEDOUT", permanent: false });
    expect(classifyMailError(Object.assign(new Error("greylisted"), { responseCode: 451 }))).toEqual({ code: "Error 451", permanent: false });
    expect(classifyMailError("weird")).toEqual({ code: "Error", permanent: false });
    // Nothing from the message text survives.
    expect(JSON.stringify(classifyMailError(Object.assign(new Error("<amina@example.com>"), { code: "<amina@example.com>" })))).not.toContain("amina");
  });
});
