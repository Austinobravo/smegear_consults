import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Switches that make one piece fail on demand; everything else runs for real.
const faults = vi.hoisted(() => ({ followUps: false, emails: false }));
vi.mock("@/modules/follow-ups/engine", async (original) => {
  const real = await original<typeof import("@/modules/follow-ups/engine")>();
  return {
    ...real,
    runFollowUps: async (...args: Parameters<typeof real.runFollowUps>) => {
      if (faults.followUps) throw new TypeError("follow-ups broke");
      return real.runFollowUps(...args);
    },
  };
});
vi.mock("@/modules/notifications/outbox", async (original) => {
  const real = await original<typeof import("@/modules/notifications/outbox")>();
  return {
    ...real,
    enqueueEmails: async (...args: Parameters<typeof real.enqueueEmails>) => {
      if (faults.emails) throw new RangeError("queue broke");
      return real.enqueueEmails(...args);
    },
  };
});

import { GET as cronGet } from "@/app/api/cron/process-outbox/route";
import { EVENT_MAX_ATTEMPTS, EVENT_STALE_CLAIM_MINUTES, processEvents } from "@/modules/events/events.service";
import { raiseAlert } from "@/modules/management/alerts.service";
import { enqueueEmails } from "@/modules/notifications/outbox";
import { healthReport } from "@/modules/operations/metrics.service";

import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
afterEach(() => {
  faults.followUps = false;
  faults.emails = false;
});

const cron = () => cronGet(new Request("http://localhost:3000/api/cron/process-outbox", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));

describe("the five-minute job", () => {
  it("keeps sending when another stage fails, and reports the run as failed", async () => {
    const to = uniqueEmail("still-sent");
    await enqueueEmails(t.prisma, [{ template: "application.approved", to, dedupeKey: randomUUID(), payload: { name: "Ada", reference: "SMG-TMK-2612-ABCDEF", serviceName: "Trademark", audience: "guest" } }]);
    faults.followUps = true;

    const response = await cron();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ failedStages: ["follow_ups"] });
    // Email delivery ran after the broken stage.
    expect(t.outbox.some((m) => m.to === to)).toBe(true);
    expect(await t.prisma.jobRun.findUniqueOrThrow({ where: { name: "process-outbox" } })).toMatchObject({ lastOk: false, lastError: "StagesFailed" });

    faults.followUps = false;
    expect((await cron()).status).toBe(200);
    expect(await t.prisma.jobRun.findUniqueOrThrow({ where: { name: "process-outbox" } })).toMatchObject({ lastOk: true, lastError: null });
  });

  it("shows a run the platform stopped part-way as failed, not as healthy", async () => {
    const started = new Date(Date.now() - 20 * 60_000);
    await t.prisma.jobRun.upsert({
      where: { name: "purge-expired" },
      create: { name: "purge-expired", lastStartedAt: started, lastFinishedAt: new Date(started.getTime() - 86_400_000), lastOk: true, runs: 2 },
      update: { lastStartedAt: started, lastFinishedAt: new Date(started.getTime() - 86_400_000), lastOk: true, lastError: null },
    });
    const job = (await healthReport()).jobs.find((j) => j.name === "purge-expired")!;
    expect(job).toMatchObject({ ok: false, error: "did_not_finish", stale: false });
  });
});

describe("domain events", () => {
  it("gives up on an event that keeps killing its worker, so it cannot block the queue", async () => {
    const poison = await t.prisma.domainEvent.create({
      data: { type: "application.submitted", eventKey: `poison:${randomUUID()}`, actorType: "SYSTEM", payload: {}, status: "PROCESSING", lockedAt: new Date(), lockedBy: "dead-worker", attempts: EVENT_MAX_ATTEMPTS },
    });
    const handled: string[] = [];
    const later = new Date(Date.now() + (EVENT_STALE_CLAIM_MINUTES + 1) * 60_000);
    const summary = await processEvents({ "application.submitted": [async (event) => void handled.push(event.id)] }, { limit: 500, now: later });
    expect(summary.dead).toBeGreaterThanOrEqual(1);
    expect(handled).not.toContain(poison.id);
    expect(await t.prisma.domainEvent.findUniqueOrThrow({ where: { id: poison.id } })).toMatchObject({ status: "DEAD", lastError: "INTERRUPTED" });
  });
});

describe("management alerts", () => {
  it("leave no alert behind when its deliveries cannot be queued, so a retry sends it", async () => {
    await t.prisma.managementRecipient.create({ data: { name: "Folake", email: uniqueEmail("mgmt"), alerts: ["ESCALATED"] } });
    const dedupeKey = `test:${randomUUID()}`;
    faults.emails = true;
    await expect(raiseAlert({ type: "ESCALATED", reason: "Waited too long.", dedupeKey })).rejects.toThrow("queue broke");
    expect(await t.prisma.managementAlert.count({ where: { dedupeKey } })).toBe(0);

    faults.emails = false;
    const raised = await raiseAlert({ type: "ESCALATED", reason: "Waited too long.", dedupeKey });
    expect(raised).toMatchObject({ created: true });
    expect(await t.prisma.managementAlert.findUniqueOrThrow({ where: { dedupeKey } })).toMatchObject({ status: "SENT", recipients: 1 });
  });
});
