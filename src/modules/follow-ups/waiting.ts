import "server-only";

import type { Prisma, WaitingOn } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";

/**
 * Whose move it is, with a separate clock for each party: staff, the customer and an
 * agency. Every change closes the open period and opens the next one, in the caller's
 * transaction, so staff are never measured on time the customer or an agency held.
 */

type Tx = Prisma.TransactionClient;

/** Moves an application to a party; false when it already was theirs (the clock keeps running). */
export async function setWaitingOn(
  tx: Tx,
  applicationId: string,
  party: WaitingOn,
  now = new Date(),
  authority?: { name: string | null; expectedAt: Date | null },
): Promise<boolean> {
  const { count } = await tx.registrationApplication.updateMany({
    where: { id: applicationId, waitingOn: { not: party } },
    data: {
      waitingOn: party,
      waitingOnSince: party === "NONE" ? null : now,
      authorityName: party === "AUTHORITY" ? (authority?.name ?? null) : null,
      authorityExpectedAt: party === "AUTHORITY" ? (authority?.expectedAt ?? null) : null,
    },
  });
  if (count === 0) return false;
  await tx.waitingPeriod.updateMany({ where: { applicationId, endedAt: null }, data: { endedAt: now } });
  if (party !== "NONE") await tx.waitingPeriod.create({ data: { applicationId, party, startedAt: now } });
  return true;
}

export type Clocks = Record<"STAFF" | "CUSTOMER" | "AUTHORITY", number> & { current: WaitingOn; since: Date | null };

/** Minutes each party has held the application so far (the open period counts to now). */
export async function applicationClocks(applicationId: string, now = new Date()): Promise<Clocks> {
  const db = getDb();
  const [periods, app] = await Promise.all([
    db.waitingPeriod.findMany({ where: { applicationId }, select: { party: true, startedAt: true, endedAt: true } }),
    db.registrationApplication.findUnique({ where: { id: applicationId }, select: { waitingOn: true, waitingOnSince: true } }),
  ]);
  const clocks: Clocks = { STAFF: 0, CUSTOMER: 0, AUTHORITY: 0, current: app?.waitingOn ?? "NONE", since: app?.waitingOnSince ?? null };
  for (const p of periods) {
    if (p.party === "NONE") continue;
    clocks[p.party] += Math.max(0, Math.round(((p.endedAt ?? now).getTime() - p.startedAt.getTime()) / 60_000));
  }
  return clocks;
}
