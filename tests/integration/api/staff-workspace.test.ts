import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { PATCH as documentReview } from "@/app/api/v1/admin/documents/[id]/route";
import { GET as exportGet } from "@/app/api/v1/admin/registrations/export/route";
import { GET as answersGet, PUT as answersPut } from "@/app/api/v1/admin/registrations/[id]/answers/route";
import { GET as notesGet, POST as notesPost } from "@/app/api/v1/admin/registrations/[id]/notes/route";
import { POST as revealPost } from "@/app/api/v1/admin/registrations/[id]/reveal/route";
import { GET as staffListGet, POST as staffCreate } from "@/app/api/v1/admin/registrations/route";
import { GET as draftGet, PUT as draftPut } from "@/app/api/v1/registrations/[id]/draft/route";
import { GET as registrationGet, PATCH as registrationPatch } from "@/app/api/v1/registrations/[id]/route";
import { POST as submitRoute } from "@/app/api/v1/registrations/[id]/submit/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { processOutbox } from "@/modules/notifications/outbox";
import { submitApplication, transitionApplication } from "@/modules/registrations/applications.service";
import {
  amendResult,
  answersView,
  applicationDetail,
  noteSchema,
  revealedAnswersView,
  reviewedDocumentSchema,
  staffApplicationSummary,
} from "@/modules/registrations/contracts";
import { csvCell } from "@/modules/registrations/review.service";
import type { ServiceSlug } from "@/registration-engine/catalogue";

import { call, createCustomer, createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };

function as(actor: { customer?: SessionState["customer"]; admin?: SessionState["admin"] }) {
  session.customer = actor.customer ?? null;
  session.admin = actor.admin ?? null;
}

/** A submitted application of a fresh customer. */
async function submitted(slug: ServiceSlug = "trademark", overrides?: Parameters<typeof registrationFixture>[1]) {
  const customer = await createCustomer(t.prisma);
  as({ customer });
  const created = await call(createRoute, { method: "POST", json: { serviceSlug: slug, consent } });
  const { values, uploads } = registrationFixture(slug, overrides);
  await stageFixtureUploads(t.prisma, { userId: customer.userId }, uploads);
  const result = await submitApplication({ type: "USER", id: customer.userId }, { applicationId: created.body!.data.id, version: created.body!.data.version, values });
  if (!result.ok) throw new Error(`fixture submit failed: ${result.reason}`);
  return { customer, id: created.body!.data.id as string, version: result.version, values };
}

describe("applications started by staff", () => {
  it("for a customer: hidden from them while a draft, then theirs once staff submit it", async () => {
    const customer = await createCustomer(t.prisma);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: customer.userId } });
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });

    const created = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", customerId: customer.userId, consent } });
    expect(created.status).toBe(201);
    const id = created.body!.data.id as string;
    const row = await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ createdByAdminId: officer.adminId, applicantUserId: customer.userId, status: "DRAFT" });

    // The customer cannot see or change a draft staff are preparing.
    as({ customer });
    expect((await call(registrationGet, { params: { id } })).status).toBe(404);
    expect((await call(draftGet, { params: { id } })).status).toBe(404);

    // Another staff member cannot work on it either: it is the creator's until submitted.
    as({ admin: await createStaff(t.prisma, "REGISTRATION_OFFICER") });
    expect((await call(draftGet, { params: { id } })).status).toBe(404);

    // The creator fills it in with the same endpoints and validation as an applicant.
    as({ admin: officer });
    const { values, uploads } = registrationFixture("trademark");
    await stageFixtureUploads(t.prisma, { adminId: officer.adminId }, uploads);
    const saved = await call(draftPut, { method: "PUT", params: { id }, json: { version: row.version, data: values } });
    expect(saved.status).toBe(200);
    const done = await call(submitRoute, { method: "POST", params: { id }, json: { version: saved.body!.data.version } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body!.data.status).toBe("SUBMITTED");

    // Now it is the customer's: visible, with a notice and an email saying we applied for them.
    as({ customer });
    expect((await call(registrationGet, { params: { id } })).status).toBe(200);
    const notice = await t.prisma.notification.findFirst({ where: { applicationId: id, userId: customer.userId } });
    expect(notice?.type).toBe("application.created_by_staff");
    await processOutbox({ limit: 50 });
    expect(t.lastMailTo(user.email).subject).toMatch(/We have started your Trademark Registration application/);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.draft_created", entityId: id } });
    expect(audit).toMatchObject({ actorType: "ADMIN", actorId: officer.adminId, metadata: expect.objectContaining({ onBehalfOf: "customer" }) });
  });

  it("for someone without an account, in one step; validation is not bypassed", async () => {
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    const applicant = { fullName: "Ngozi Eze", email: uniqueEmail("guest") };

    const before = await t.prisma.registrationApplication.count();
    const invalid = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", applicant, consent, submit: true, data: { trademarkName: "" } } });
    expect(invalid).toMatchObject({ status: 422, body: { code: "VALIDATION_FAILED" } });
    expect(await t.prisma.registrationApplication.count()).toBe(before);

    const { values, uploads } = registrationFixture("trademark");
    await stageFixtureUploads(t.prisma, { adminId: officer.adminId }, uploads);
    const created = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", applicant, consent, submit: true, data: values } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const detail = applicationDetail.parse(created.body!.data);
    expect(detail).toMatchObject({ status: "SUBMITTED", applicant: { kind: "guest", fullName: "Ngozi Eze" } });

    await processOutbox({ limit: 50 });
    expect(t.lastMailTo(applicant.email).subject).toMatch(/We have started your/);
  });

  it("staff enter the corrections an applicant without an account sends, and the application goes back for review", async () => {
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    const { values, uploads } = registrationFixture("trademark");
    await stageFixtureUploads(t.prisma, { adminId: officer.adminId }, uploads);
    const applicant = { fullName: "Tunde Adeyemi", email: uniqueEmail("guest") };
    const created = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", applicant, consent, submit: true, data: values } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body!.data.id as string;

    const reviewer = await createStaff(t.prisma, "REVIEWER");
    const move = async (version: number, to: "UNDER_REVIEW" | "ACTION_REQUIRED" | "APPROVED", extra: object = {}) => {
      const result = await transitionApplication({ adminId: reviewer.adminId }, { applicationId: id, version, to, ...extra });
      if (!result.ok) throw new Error(`${result.reason} ${JSON.stringify(result.issues)}`);
      return result.version;
    };
    const review = await move(created.body!.data.version, "UNDER_REVIEW");
    await move(review, "ACTION_REQUIRED", {
      reason: "The CAC document is unreadable and the name is misspelt.",
      corrections: [
        { kind: "FIELD", target: "trademarkName" },
        { kind: "DOCUMENT", target: "cac_document" },
      ],
    });

    // A colleague takes the call: they open the answers, fix the name and attach the new file.
    const colleague = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: colleague });
    const draft = await call(draftGet, { params: { id } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body!.data).toMatchObject({ status: "ACTION_REQUIRED", data: { trademarkName: values.trademarkName } });
    const replacement = registrationFixture("trademark").uploads.find((u) => u.kinds.includes("pdf"))!;
    await stageFixtureUploads(t.prisma, { adminId: colleague.adminId }, [replacement]);
    const corrected = { ...values, trademarkName: "SUNNY HARVEST FOODS", cacDocuments: [replacement.id] };
    const saved = await call(draftPut, { method: "PUT", params: { id }, json: { version: draft.body!.data.version, data: corrected } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const resubmitted = await call(submitRoute, { method: "POST", params: { id }, json: { version: saved.body!.data.version } });
    expect(resubmitted.status, JSON.stringify(resubmitted.body)).toBe(200);
    expect(resubmitted.body!.data.status).toBe("RESUBMITTED");

    const row = await t.prisma.registrationApplication.findUniqueOrThrow({
      where: { id },
      include: { businessDetail: true, correctionRequests: true, statusHistory: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
    expect(row.businessDetail?.trademarkName).toBe("SUNNY HARVEST FOODS");
    expect(row.correctionRequests.map((c) => c.status)).toEqual(["RESOLVED"]);
    expect(row.statusHistory[0]).toMatchObject({ fromStatus: "ACTION_REQUIRED", toStatus: "RESUBMITTED", changedByAdminId: colleague.adminId });
    const documents = await t.prisma.registrationDocument.findMany({ where: { applicationId: id, documentType: "cac_document" } });
    expect(documents.find((d) => d.supersededById === null)?.uploadId).toBe(replacement.id);
    expect(documents.filter((d) => d.supersededById !== null)).toHaveLength(1);
    expect(await t.prisma.auditLog.count({ where: { action: "registration.resubmitted", entityId: id, actorId: colleague.adminId } })).toBe(1);

    // Back through review to a decision.
    const approved = await move(await move(row.version, "UNDER_REVIEW"), "APPROVED");
    expect(approved).toBe(row.version + 2);
    // Nothing to correct once decided.
    expect((await call(draftGet, { params: { id } })).status).toBe(404);
  });

  it("leaves corrections to applicants who filed themselves, and to staff who may file", async () => {
    const { id, version } = await submitted("trademark");
    const reviewer = await createStaff(t.prisma, "REVIEWER");
    const review = await transitionApplication({ adminId: reviewer.adminId }, { applicationId: id, version, to: "UNDER_REVIEW" });
    if (!review.ok) throw new Error(review.reason);
    const action = await transitionApplication({ adminId: reviewer.adminId }, { applicationId: id, version: review.version, to: "ACTION_REQUIRED", reason: "Fix the name." });
    if (!action.ok) throw new Error(action.reason);
    // The customer filed it, so the customer corrects it: staff cannot open it as theirs.
    as({ admin: await createStaff(t.prisma, "REGISTRATION_OFFICER") });
    expect((await call(draftGet, { params: { id } })).status).toBe(404);
    expect((await call(submitRoute, { method: "POST", params: { id }, json: { version: action.version } })).status).toBe(404);
    // Staff without the filing permission are refused outright.
    as({ admin: reviewer });
    expect((await call(draftGet, { params: { id } })).status).toBe(403);
  });

  it("needs exactly one applicant, an existing customer and the create permission", async () => {
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });
    const both = await call(staffCreate, {
      method: "POST",
      json: { serviceSlug: "trademark", consent, customerId: officer.adminId, applicant: { fullName: "A Person", email: uniqueEmail() } },
    });
    expect(both.status).toBe(422);
    const neither = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", consent } });
    expect(neither.status).toBe(422);
    const unknown = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", consent, customerId: officer.adminId } });
    expect(unknown).toMatchObject({ status: 422, body: { errors: [{ path: "customerId" }] } });

    as({ admin: await createStaff(t.prisma, "REVIEWER") });
    const refused = await call(staffCreate, { method: "POST", json: { serviceSlug: "trademark", consent, applicant: { fullName: "A Person", email: uniqueEmail() } } });
    expect(refused).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
  });
});

describe("staff review tools", () => {
  it("searches by applicant email and business name, and lists channel and applicant", async () => {
    const { customer, id } = await submitted("trademark", (v) => {
      v.trademarkName = "ZEBRA CROSSING FOODS";
    });
    const email = (await t.prisma.user.findUniqueOrThrow({ where: { id: customer.userId } })).email;
    as({ admin: await createStaff(t.prisma, "SUPPORT") });
    for (const q of [email.slice(0, 12), "zebra crossing"]) {
      const listed = await call(staffListGet, { path: `/api/v1/admin/registrations?q=${encodeURIComponent(q)}` });
      expect(listed.body!.data.map((a: { id: string }) => a.id), q).toEqual([id]);
      const row = staffApplicationSummary.parse(listed.body!.data[0]);
      expect(row).toMatchObject({ channel: "customer", applicant: { email }, businessName: "ZEBRA CROSSING FOODS" });
    }
  });

  it("keeps internal notes with staff", async () => {
    const { customer, id } = await submitted();
    const reviewer = await createStaff(t.prisma, "REVIEWER");
    as({ admin: reviewer });
    const added = await call(notesPost, { method: "POST", params: { id }, json: { body: "Called the applicant; certificate coming Friday." } });
    expect(added.status).toBe(201);
    noteSchema.parse(added.body!.data);
    const listed = await call(notesGet, { params: { id } });
    expect(listed.body!.data).toMatchObject([{ body: "Called the applicant; certificate coming Friday.", author: "Staff Tester" }]);
    expect((await call(notesPost, { method: "POST", params: { id }, json: { body: "  " } })).status).toBe(422);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.note_added", entityId: id } });
    expect(JSON.stringify(audit?.metadata)).not.toContain("Friday");

    as({ customer });
    expect(JSON.stringify((await call(registrationGet, { params: { id } })).body)).not.toContain("Friday");
  });

  it("reviews current documents; a replaced document cannot be reviewed", async () => {
    const { id } = await submitted();
    const [first, second] = await t.prisma.registrationDocument.findMany({ where: { applicationId: id }, orderBy: { createdAt: "asc" } });
    as({ admin: await createStaff(t.prisma, "REVIEWER") });
    const accepted = await call(documentReview, { method: "PATCH", params: { id: first!.id }, json: { status: "ACCEPTED" } });
    expect(accepted.status).toBe(200);
    expect(reviewedDocumentSchema.parse(accepted.body!.data)).toMatchObject({ reviewStatus: "ACCEPTED" });
    const rejected = await call(documentReview, { method: "PATCH", params: { id: first!.id }, json: { status: "REJECTED", note: "Blurred" } });
    expect(rejected.body!.data).toMatchObject({ reviewStatus: "REJECTED", reviewNote: "Blurred" });
    const reset = await call(documentReview, { method: "PATCH", params: { id: first!.id }, json: { status: "PENDING", note: "ignored" } });
    expect(reset.body!.data).toMatchObject({ reviewStatus: "PENDING", reviewNote: null, reviewedAt: null });

    if (second) {
      await t.prisma.registrationDocument.update({ where: { id: second.id }, data: { supersededById: first!.id } });
      const old = await call(documentReview, { method: "PATCH", params: { id: second.id }, json: { status: "ACCEPTED" } });
      expect(old).toMatchObject({ status: 409, body: { code: "DOCUMENT_SUPERSEDED" } });
    }
  });

  it("amends submitted answers with the applicant's validation; unknown files and decided applications are refused", async () => {
    const { id, version, values } = await submitted("trademark");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });

    const documentsBefore = await t.prisma.registrationDocument.count({ where: { applicationId: id } });
    const current = answersView.parse((await call(answersGet, { params: { id } })).body!.data);
    expect(current).toMatchObject({ source: "submitted", status: "SUBMITTED", version });

    const invalid = await call(answersPut, { method: "PUT", params: { id }, json: { version, data: { ...values, trademarkName: "" } } });
    expect(invalid).toMatchObject({ status: 422, body: { code: "VALIDATION_FAILED" } });
    const amended = await call(answersPut, { method: "PUT", params: { id }, json: { version, data: { ...values, trademarkName: "SUNNY HARVEST FOODS" } } });
    expect(amended.status, JSON.stringify(amended.body)).toBe(200);
    expect(amendResult.parse(amended.body!.data)).toEqual({ version: version + 1, changed: ["trademarkName"] });
    const detail = applicationDetail.parse((await call(registrationGet, { params: { id } })).body!.data);
    expect(detail.business?.trademarkName).toBe("SUNNY HARVEST FOODS");
    expect(await t.prisma.registrationDocument.count({ where: { applicationId: id, supersededById: null } })).toBe(documentsBefore);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.amended", entityId: id } });
    expect(audit?.metadata).toMatchObject({ fields: ["trademarkName"] });
    expect(JSON.stringify(audit?.metadata)).not.toContain("SUNNY");

    const otherFile = await call(answersPut, {
      method: "PUT",
      params: { id },
      json: { version: version + 1, data: { ...values, cacDocuments: ["0190b2f4-0000-7000-8000-000000000000"] } },
    });
    expect(otherFile).toMatchObject({ status: 422, body: { code: "INVALID_UPLOADS" } });
    const stale = await call(answersPut, { method: "PUT", params: { id }, json: { version, data: values } });
    expect(stale).toMatchObject({ status: 409, body: { code: "VERSION_CONFLICT" } });

    const approved = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version: version + 1, status: "UNDER_REVIEW" } });
    const decided = await call(registrationPatch, { method: "PATCH", params: { id }, json: { version: approved.body!.data.version, status: "APPROVED" } });
    const late = await call(answersPut, { method: "PUT", params: { id }, json: { version: decided.body!.data.version, data: values } });
    expect(late).toMatchObject({ status: 409, body: { code: "INVALID_STATUS_TRANSITION" } });

    as({ admin: await createStaff(t.prisma, "REVIEWER") });
    expect((await call(answersPut, { method: "PUT", params: { id }, json: { version, data: values } })).status).toBe(403);
  });

  it("masks identity numbers in the answers staff read", async () => {
    const { id, values } = await submitted("scuml");
    as({ admin: await createStaff(t.prisma, "SUPPORT") });
    const answers = answersView.parse((await call(answersGet, { params: { id } })).body!.data);
    const text = JSON.stringify(answers.values);
    const nins = JSON.stringify(values).match(/\b\d{11}\b/g) ?? [];
    expect(nins.length).toBeGreaterThan(0);
    for (const nin of nins) {
      expect(text).not.toContain(nin);
      expect(text).toContain(`•••••••${nin.slice(-4)}`);
    }
  });

  it("exports the filtered list as CSV, safe for spreadsheets, and audits it", async () => {
    const { id } = await submitted("trademark", (v) => {
      v.trademarkName = "=HYPERLINK(EVIL)";
    });
    const staff = await createStaff(t.prisma, "ADMIN");
    as({ admin: staff });
    const reference = (await t.prisma.registrationApplication.findUniqueOrThrow({ where: { id } })).reference;
    const response = await exportGet(new Request(`http://localhost:3000/api/v1/admin/registrations/export?q=${reference}`, { headers: { origin: "http://localhost:3000" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="smegear-applications-\d{4}-\d{2}-\d{2}\.csv"$/);
    const csv = (await response.text()).replace(/^﻿/, "");
    const [header, row, end] = csv.split("\r\n");
    expect(header).toBe("Reference,Service,Status,Channel,Applicant,Applicant email,Business or mark,External reference,Created,Submitted,Decided,Assigned to,Waiting on");
    expect(row).toContain(reference);
    expect(row).toContain("'=HYPERLINK(EVIL)");
    expect(end).toBe("");
    const audit = await t.prisma.auditLog.findFirst({ where: { action: "registration.exported", actorId: staff.adminId } });
    expect(audit?.metadata).toMatchObject({ rows: 1, truncated: false, filters: { q: "(search)" } });

    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("+234")).toBe("'+234");
    expect(csvCell("@sum")).toBe("'@sum");

    as({ admin: await createStaff(t.prisma, "REVIEWER") });
    const refused = await exportGet(new Request("http://localhost:3000/api/v1/admin/registrations/export", { headers: { origin: "http://localhost:3000" } }));
    expect(refused.status).toBe(403);
  });
});

describe("revealing identity and bank numbers for filing", () => {
  it("masks them by default; filing staff reveal them in full, and each reveal is audited without the values", async () => {
    const { id } = await submitted("scuml");
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    as({ admin: officer });

    const masked = JSON.stringify((await call(answersGet, { params: { id } })).body!.data);
    for (const secret of ["12345678-0001", "12345678901", "22345678901", "0123456789"]) expect(masked).not.toContain(secret);

    const response = await call(revealPost, { method: "POST", params: { id } });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const revealed = revealedAnswersView.parse(response.body!.data);
    const byValue = new Map(revealed.sensitive.map((s) => [s.value, s]));
    for (const secret of ["12345678-0001", "12345678901", "22345678901", "0123456789"]) expect(byValue.has(secret), secret).toBe(true);
    expect(byValue.get("12345678-0001")!.label).toMatch(/TIN/);
    expect(revealed.sensitive.every((s) => !s.label.includes("."))).toBe(true);

    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: "registration.sensitive_revealed", entityId: id } });
    expect(audit).toMatchObject({ actorType: "ADMIN", actorId: officer.adminId });
    const metadata = JSON.stringify(audit.metadata);
    expect(metadata).toContain("tin");
    for (const secret of ["12345678-0001", "12345678901", "22345678901", "0123456789"]) expect(metadata).not.toContain(secret);
  });

  it("is refused to staff without the permission, to customers, and past the hourly limit", async () => {
    const { id, customer, version, values } = await submitted("scuml");
    for (const role of ["REVIEWER", "SUPPORT"] as const) {
      as({ admin: await createStaff(t.prisma, role) });
      expect((await call(revealPost, { method: "POST", params: { id } })).status, role).toBe(403);
    }
    as({ customer });
    expect((await call(revealPost, { method: "POST", params: { id } })).status).toBe(401);

    // Amending sends the answers in full, so it needs the same permission.
    const officer = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const withoutReveal = { ...officer, permissions: new Set([...officer.permissions].filter((p) => p !== "registrations.reveal_sensitive")) };
    as({ admin: withoutReveal });
    const amend = await call(answersPut, { method: "PUT", params: { id }, json: { version, data: values } });
    expect(amend).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });

    as({ admin: officer });
    expect((await call(revealPost, { method: "POST", params: { id } })).status).toBe(200);
    await t.prisma.rateLimitBucket.update({ where: { key: `reveal:${officer.adminId}` }, data: { count: RATE_LIMITS.revealSensitiveActor.limit } });
    const limited = await call(revealPost, { method: "POST", params: { id } });
    expect(limited).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("answers 404 for an application that does not exist", async () => {
    as({ admin: await createStaff(t.prisma, "REGISTRATION_OFFICER") });
    expect((await call(revealPost, { method: "POST", params: { id: "01900000-0000-7000-8000-000000000000" } })).status).toBe(404);
  });
});
