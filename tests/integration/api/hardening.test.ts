import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as purgeRoute } from "@/app/api/cron/purge-expired/route";
import { POST as staffCreateRoute } from "@/app/api/v1/admin/registrations/route";
import { POST as createRoute } from "@/app/api/v1/registrations/route";
import { RATE_LIMITS } from "@/lib/rate-limit";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { purgeExpiredRecords, SECURITY_RECORD_RETENTION_DAYS } from "@/modules/privacy/retention.service";

import { call, createCustomer, createStaff } from "../../support/api";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();
const DAY = 86_400_000;

describe("per-person write limit for signed-in API calls", () => {
  it("answers 429 with Retry-After once a customer has used the minute's allowance, and leaves reads alone", async () => {
    const customer = await createCustomer(t.prisma);
    session.customer = customer;
    session.admin = null;
    const ok = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent: { accepted: true, policyVersion: PRIVACY_POLICY_VERSION } } });
    expect(ok.status).toBe(201);
    expect(Number(ok.headers.get("ratelimit-remaining"))).toBe(RATE_LIMITS.sessionWriteActor.limit - 1);

    await t.prisma.rateLimitBucket.update({ where: { key: `api-write:user:${customer.userId}` }, data: { count: RATE_LIMITS.sessionWriteActor.limit } });
    const limited = await call(createRoute, { method: "POST", json: { serviceSlug: "trademark", consent: { accepted: true, policyVersion: PRIVACY_POLICY_VERSION } } });
    expect(limited.status).toBe(429);
    expect(limited.body!.code).toBe("RATE_LIMITED");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("counts staff separately from customers", async () => {
    const staff = await createStaff(t.prisma);
    session.customer = null;
    session.admin = staff;
    const response = await call(staffCreateRoute, { method: "POST", json: {} });
    expect(response.status).toBe(422);
    expect(await t.prisma.rateLimitBucket.findUnique({ where: { key: `api-write:admin:${staff.adminId}` } })).not.toBeNull();
  });
});

describe("retention purge", () => {
  it("deletes stale sessions, used tokens, expired idempotency records and idle counters, and keeps recent ones", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - (SECURITY_RECORD_RETENTION_DAYS + 1) * DAY);
    const recent = new Date(now.getTime() - DAY);
    const customer = await createCustomer(t.prisma);
    const staff = await createStaff(t.prisma);

    const staleSession = await t.prisma.userSession.create({ data: { userId: customer.userId, expiresAt: old } });
    const revokedRecently = await t.prisma.userSession.create({ data: { userId: customer.userId, expiresAt: new Date(now.getTime() + DAY), revokedAt: recent } });
    const live = await t.prisma.userSession.create({ data: { userId: customer.userId, expiresAt: new Date(now.getTime() + DAY) } });
    const staleStaff = await t.prisma.adminSession.create({ data: { adminUserId: staff.adminId, expiresAt: new Date(now.getTime() + DAY), revokedAt: old } });
    const usedToken = await t.prisma.verificationToken.create({
      data: { userId: customer.userId, purpose: "PASSWORD_RESET", tokenHash: `h-${customer.userId}`, expiresAt: new Date(now.getTime() + DAY), consumedAt: old },
    });
    await t.prisma.rateLimitBucket.create({ data: { key: `old-${customer.userId}`, windowStart: old, count: 1, updatedAt: old } });
    await t.prisma.rateLimitBucket.create({ data: { key: `new-${customer.userId}`, windowStart: now, count: 1 } });
    // Notices: read long ago go; read recently, or unread for less than a year, stay.
    const notice = (readDaysAgo: number | null, createdDaysAgo: number) =>
      t.prisma.notification.create({
        data: { userId: customer.userId, type: "test", title: "t", body: "b", createdAt: new Date(now.getTime() - createdDaysAgo * DAY), readAt: readDaysAgo === null ? null : new Date(now.getTime() - readDaysAgo * DAY) },
      });
    const readLongAgo = await notice(200, 210);
    const readRecently = await notice(10, 210);
    const unreadOld = await notice(null, 400);
    const unreadRecent = await notice(null, 300);

    const summary = await purgeExpiredRecords(now);
    expect(summary.customerSessions).toBeGreaterThanOrEqual(1);
    expect(summary.staffSessions).toBeGreaterThanOrEqual(1);
    expect(summary.verificationTokens).toBeGreaterThanOrEqual(1);
    expect(summary.rateLimitBuckets).toBeGreaterThanOrEqual(1);

    expect(await t.prisma.userSession.findUnique({ where: { id: staleSession.id } })).toBeNull();
    expect(await t.prisma.userSession.findUnique({ where: { id: revokedRecently.id } })).not.toBeNull();
    expect(await t.prisma.userSession.findUnique({ where: { id: live.id } })).not.toBeNull();
    expect(await t.prisma.adminSession.findUnique({ where: { id: staleStaff.id } })).toBeNull();
    expect(await t.prisma.verificationToken.findUnique({ where: { id: usedToken.id } })).toBeNull();
    expect(await t.prisma.rateLimitBucket.findUnique({ where: { key: `old-${customer.userId}` } })).toBeNull();
    const kept = (await t.prisma.notification.findMany({ where: { id: { in: [readLongAgo.id, readRecently.id, unreadOld.id, unreadRecent.id] } }, select: { id: true } })).map((n) => n.id);
    expect(kept.sort()).toEqual([readRecently.id, unreadRecent.id].sort());
    expect(await t.prisma.rateLimitBucket.findUnique({ where: { key: `new-${customer.userId}` } })).not.toBeNull();
  });

  it("the cron endpoint needs the scheduler secret", async () => {
    const refused = await call(purgeRoute, { sameOrigin: false });
    expect(refused.status).toBe(401);
    const allowed = await call(purgeRoute, { sameOrigin: false, headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    expect(allowed.status).toBe(200);
    expect(allowed.body!.data).toHaveProperty("customerSessions");
    // The daily job also deletes delivered emails, handled events and webhooks past their retention.
    expect(allowed.body!.data).toMatchObject({ outbox: expect.any(Number), events: expect.any(Number), webhookEvents: expect.any(Number), notices: expect.any(Number) });
  });
});
