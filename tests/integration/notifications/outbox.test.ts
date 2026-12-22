import { afterEach, describe, expect, it } from "vitest";

import { GET as cronGet } from "@/app/api/cron/process-outbox/route";
import { siteConfig } from "@/config/site";
import { getDb } from "@/lib/db/client";
import type { RegistrationActor } from "@/modules/registrations/actor";
import { cancelApplication, createDraft, submitApplication, transitionApplication } from "@/modules/registrations/applications.service";
import { enqueueEmails, MAX_ATTEMPTS, processOutbox, purgeOutbox, STALE_CLAIM_MINUTES } from "@/modules/notifications/outbox";
import type { ServiceSlug } from "@/registration-engine/catalogue";

import { createStaff, stageFixtureUploads } from "../../support/api";
import { registrationFixture } from "../../support/registration-fixtures";
import { setupTestDatabase, uniqueEmail, uniqueMeta } from "../../support/test-db";

const t = setupTestDatabase();
afterEach(() => t.restoreMail());

const minutes = (n: number) => new Date(Date.now() + n * 60_000);
const smtpError = (code: string, responseCode?: number) => Object.assign(new Error(`${responseCode ?? ""} <someone@example.com> rejected`), { code, responseCode });

async function customer() {
  const email = uniqueEmail("notify");
  const user = await t.prisma.user.create({ data: { email, passwordHash: "x", fullName: "Amina Bello", emailVerifiedAt: new Date() } });
  return { actor: { type: "USER", id: user.id } as RegistrationActor, email };
}

async function submitted(slug: ServiceSlug = "scuml") {
  const { actor, email } = await customer();
  const { values, uploads } = registrationFixture(slug);
  await stageFixtureUploads(t.prisma, { userId: actor.id }, uploads);
  const draft = await createDraft(actor, { serviceSlug: slug, meta: uniqueMeta() });
  if (!draft.ok) throw new Error(draft.reason);
  const result = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version, values });
  if (!result.ok) throw new Error(result.reason);
  return { actor, email, id: draft.applicationId, reference: draft.reference, version: result.version, values };
}

/** Delivers everything due (draining earlier tests' rows too) and returns what reached `email`. */
async function deliver(email: string) {
  await processOutbox({ limit: 500, now: minutes(1) });
  return t.outbox.filter((m) => m.to === email);
}

describe("application notifications", () => {
  it("queues the applicant's confirmation and the staff alert in the submission transaction, then delivers them", async () => {
    const app = await submitted();
    const queued = await t.prisma.emailOutbox.findMany({ where: { payload: { path: ["reference"], equals: app.reference } } });
    expect(queued.map((q) => q.template).sort()).toEqual(["application.submitted", "staff.new_submission"]);
    expect(queued.every((q) => q.status === "PENDING")).toBe(true);
    // Nothing identifying beyond name, reference and service is stored.
    const keys = queued.flatMap((q) => Object.keys(q.payload as object));
    expect(new Set(keys)).toEqual(new Set(["name", "reference", "serviceName", "audience", "resubmitted", "channel"]));

    const [mail] = await deliver(app.email);
    expect(mail!.subject).toBe(`Application received: ${app.reference}`);
    expect(mail!.text).toContain("Hello Amina,");
    expect(mail!.html).toContain("/account");
    const allText = JSON.stringify(t.outbox);
    for (const secret of [app.values.nin, app.values.bvn].filter(Boolean) as string[]) expect(allText).not.toContain(secret);
    expect(t.outbox.some((m) => m.to === siteConfig.contact.email && m.subject.includes(app.reference))).toBe(true);
    const rows = await t.prisma.emailOutbox.findMany({ where: { id: { in: queued.map((q) => q.id) } } });
    expect(rows.every((r) => r.status === "SENT" && r.sentAt && r.messageId && r.attempts === 1)).toBe(true);
  });

  it("queues nothing when the change is rolled back", async () => {
    const { actor } = await customer();
    const { values } = registrationFixture("scuml"); // Files never staged: the submission fails.
    const draft = await createDraft(actor, { serviceSlug: "scuml" });
    if (!draft.ok) throw new Error(draft.reason);
    const before = await t.prisma.emailOutbox.count();
    const result = await submitApplication(actor, { applicationId: draft.applicationId, version: draft.version, values });
    expect(result).toMatchObject({ ok: false, reason: "invalid_uploads" });
    expect(await t.prisma.emailOutbox.count()).toBe(before);
  });

  it("emails status changes with the applicant-facing reason (redacted), never the internal note", async () => {
    const app = await submitted("trademark");
    const staff = await createStaff(t.prisma, "REGISTRATION_OFFICER");
    const review = await transitionApplication({ adminId: staff.adminId }, { applicationId: app.id, version: app.version, to: "UNDER_REVIEW", internalNote: "Check against NIN 12345678901" });
    if (!review.ok) throw new Error(review.reason);
    const action = await transitionApplication(
      { adminId: staff.adminId },
      { applicationId: app.id, version: review.version, to: "ACTION_REQUIRED", reason: "Your NIN 98765432109 does not match the slip. Upload a clearer slip.", internalNote: "Suspected typo" },
    );
    if (!action.ok) throw new Error(action.reason);

    const mails = await deliver(app.email);
    expect(mails.map((m) => m.subject)).toEqual([`Application received: ${app.reference}`, `${app.reference}: Under review`, `Action needed on ${app.reference}`]);
    const request = mails[2]!;
    expect(request.text).toContain("Upload a clearer slip.");
    expect(request.text).toContain("[number removed]");
    expect(JSON.stringify(mails)).not.toMatch(/98765432109|12345678901|Suspected typo|Check against/);
  });

  it("sends approval and rejection emails, and confirms a customer's own cancellation", async () => {
    const staff = await createStaff(t.prisma, "SUPER_ADMIN");
    const a = await submitted("trademark");
    let r = await transitionApplication({ adminId: staff.adminId }, { applicationId: a.id, version: a.version, to: "UNDER_REVIEW" });
    r = r.ok ? await transitionApplication({ adminId: staff.adminId }, { applicationId: a.id, version: r.version, to: "APPROVED", reason: "All good." }) : r;
    expect(r.ok).toBe(true);
    expect((await deliver(a.email)).map((m) => m.subject)).toContain(`Approved: ${a.reference}`);

    const b = await submitted("trademark");
    r = await transitionApplication({ adminId: staff.adminId }, { applicationId: b.id, version: b.version, to: "UNDER_REVIEW" });
    r = r.ok ? await transitionApplication({ adminId: staff.adminId }, { applicationId: b.id, version: r.version, to: "REJECTED", reason: "Name unavailable." }) : r;
    const rejected = (await deliver(b.email)).find((m) => m.subject === `Update on ${b.reference}`);
    expect(rejected?.text).toContain("Name unavailable.");

    const c = await submitted("trademark");
    expect((await cancelApplication(c.actor, { applicationId: c.id, version: c.version })).ok).toBe(true);
    expect((await deliver(c.email)).map((m) => m.subject)).toContain(`${c.reference}: Cancelled`);

    // Withdrawing a draft that was never submitted sends nothing.
    const { actor, email } = await customer();
    const draft = await createDraft(actor, { serviceSlug: "trademark" });
    if (!draft.ok) throw new Error(draft.reason);
    await cancelApplication(actor, { applicationId: draft.applicationId, version: draft.version });
    expect(await deliver(email)).toEqual([]);
  });
});

describe("outbox delivery", () => {
  const queue = async (dedupeKey = crypto.randomUUID()) => {
    const to = uniqueEmail("queue");
    await enqueueEmails(getDb(), [
      { template: "application.approved", to, dedupeKey, payload: { name: "Ada", reference: "SMG-TMK-2612-ABCDEF", serviceName: "Trademark", audience: "guest" } },
    ]);
    return { to, row: () => t.prisma.emailOutbox.findUniqueOrThrow({ where: { dedupeKey } }) };
  };

  it("ignores a repeated dedupe key without breaking the surrounding transaction", async () => {
    const key = crypto.randomUUID();
    await t.prisma.$transaction(async (tx) => {
      const payload = { name: "Ada", reference: "SMG-TMK-2612-ABCDEF", serviceName: "Trademark", audience: "guest" as const };
      await enqueueEmails(tx, [{ template: "application.approved", to: "a@example.com", dedupeKey: key, payload }]);
      await enqueueEmails(tx, [{ template: "application.approved", to: "a@example.com", dedupeKey: key, payload }]);
      await tx.user.count(); // The transaction is still usable.
    });
    expect(await t.prisma.emailOutbox.count({ where: { dedupeKey: key } })).toBe(1);
  });

  it("retries temporary failures with backoff, then delivers", async () => {
    await processOutbox({ limit: 500, now: minutes(1) }); // Drain earlier rows.
    const { to, row } = await queue();
    t.useMail(async () => {
      throw smtpError("ETIMEDOUT");
    });
    const now = new Date();
    expect(await processOutbox({ now })).toMatchObject({ claimed: 1, retrying: 1 });
    let state = await row();
    expect(state).toMatchObject({ status: "FAILED", attempts: 1, lastError: "ETIMEDOUT" });
    expect(state.nextAttemptAt.getTime() - now.getTime()).toBe(60_000);
    expect(state.lastError).not.toContain("@");

    // Not due yet: untouched.
    expect(await processOutbox({ now: new Date(now.getTime() + 30_000) })).toMatchObject({ claimed: 0 });
    expect(await processOutbox({ now: new Date(now.getTime() + 61_000) })).toMatchObject({ retrying: 1 });
    state = await row();
    expect(state.attempts).toBe(2);
    expect(state.nextAttemptAt.getTime() - (now.getTime() + 61_000)).toBe(5 * 60_000);

    t.restoreMail();
    expect(await processOutbox({ now: minutes(10) })).toMatchObject({ sent: 1 });
    expect(await row()).toMatchObject({ status: "SENT", lastError: null });
    expect(t.outbox.filter((m) => m.to === to)).toHaveLength(1);
  });

  it("gives up at once on a permanent rejection, and after the last attempt otherwise", async () => {
    await processOutbox({ limit: 500, now: minutes(1) });
    const first = await queue();
    t.useMail(async () => {
      throw smtpError("EENVELOPE", 550);
    });
    expect(await processOutbox({})).toMatchObject({ dead: 1 });
    expect(await first.row()).toMatchObject({ status: "DEAD", attempts: 1, lastError: "EENVELOPE 550" });

    const second = await queue();
    t.useMail(async () => {
      throw smtpError("ECONNECTION");
    });
    let clock = Date.now();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      clock += 13 * 60 * 60_000; // Past every backoff step.
      await processOutbox({ now: new Date(clock) });
    }
    expect(await second.row()).toMatchObject({ status: "DEAD", attempts: MAX_ATTEMPTS, lastError: "ECONNECTION" });
  });

  it("marks an email with an unreadable payload dead instead of failing the batch", async () => {
    await processOutbox({ limit: 500, now: minutes(1) });
    const bad = await t.prisma.emailOutbox.create({ data: { template: "application.approved", toEmail: "x@example.com", payload: { nin: "12345678901" }, dedupeKey: crypto.randomUUID() } });
    const good = await queue();
    expect(await processOutbox({})).toMatchObject({ sent: 1, dead: 1 });
    expect(await t.prisma.emailOutbox.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ status: "DEAD", lastError: "INVALID_PAYLOAD" });
    expect(await good.row()).toMatchObject({ status: "SENT" });
  });

  it("never sends an email twice when workers run at the same time", async () => {
    await processOutbox({ limit: 500, now: minutes(1) });
    const queued = await Promise.all(Array.from({ length: 6 }, () => queue()));
    const results = await Promise.all([processOutbox({}), processOutbox({}), processOutbox({})]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(6);
    for (const { to } of queued) expect(t.outbox.filter((m) => m.to === to)).toHaveLength(1);
  });

  it("takes over an email whose worker stopped mid-send", async () => {
    const { row } = await queue();
    const { id } = await row();
    await t.prisma.emailOutbox.update({ where: { id }, data: { status: "SENDING", lockedAt: new Date(), lockedBy: "dead-worker", attempts: 1 } });
    expect(await processOutbox({ now: minutes(STALE_CLAIM_MINUTES - 1) })).toMatchObject({ claimed: 0 });
    expect(await processOutbox({ now: minutes(STALE_CLAIM_MINUTES + 1) })).toMatchObject({ sent: 1 });
    expect(await row()).toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("gives up on an email that keeps killing its worker, instead of retrying it for ever", async () => {
    await processOutbox({ limit: 500, now: minutes(1) });
    const { to, row } = await queue();
    const { id } = await row();
    // The worker died mid-send on its last allowed attempt: taken over, then abandoned, not sent again.
    await t.prisma.emailOutbox.update({ where: { id }, data: { status: "SENDING", lockedAt: new Date(), lockedBy: "dead-worker", attempts: MAX_ATTEMPTS } });
    expect(await processOutbox({ now: minutes(STALE_CLAIM_MINUTES + 1) })).toMatchObject({ claimed: 1, dead: 1, sent: 0 });
    expect(await row()).toMatchObject({ status: "DEAD", lastError: "INTERRUPTED" });
    expect(t.outbox.filter((m) => m.to === to)).toHaveLength(0);
  });

  it("stops claiming when out of time and leaves the rest for the next run", async () => {
    await processOutbox({ limit: 500, now: minutes(1) });
    const queued = await Promise.all([queue(), queue()]);
    expect(await processOutbox({ deadline: Date.now() - 1 })).toMatchObject({ claimed: 0 });
    for (const q of queued) expect(await q.row()).toMatchObject({ status: "PENDING", attempts: 0 });
    expect(await processOutbox({})).toMatchObject({ sent: 2 });
  });

  it("purges old sent and abandoned emails", async () => {
    const sent = await queue();
    const dead = await queue();
    const fresh = await queue();
    const old = new Date(Date.now() - 100 * 86_400_000);
    await t.prisma.emailOutbox.update({ where: { dedupeKey: (await sent.row()).dedupeKey }, data: { status: "SENT", sentAt: old } });
    await t.prisma.$executeRaw`UPDATE email_outbox SET status = 'DEAD', "updatedAt" = ${old} WHERE id = ${(await dead.row()).id}`;
    expect(await purgeOutbox()).toBeGreaterThanOrEqual(2);
    expect(await t.prisma.emailOutbox.count({ where: { id: { in: [(await fresh.row()).id] } } })).toBe(1);
    await expect(sent.row()).rejects.toThrow();
  });

  it("runs from the scheduler only with the cron secret", async () => {
    expect((await cronGet(new Request("http://localhost:3000/api/cron/process-outbox"))).status).toBe(401);
    const response = await cronGet(new Request("http://localhost:3000/api/cron/process-outbox", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
    expect(response.status).toBe(200);
    // Old rows are purged by the daily job, not every five minutes.
    const data = (await response.json()).data;
    expect(data).toMatchObject({ claimed: expect.any(Number), events: expect.any(Object), whatsapp: expect.any(Object) });
    expect(data).not.toHaveProperty("purged");
    expect(data).not.toHaveProperty("failedStages");
    expect(await t.prisma.jobRun.findUniqueOrThrow({ where: { name: "process-outbox" } })).toMatchObject({ lastOk: true, lastError: null });
  });
});
