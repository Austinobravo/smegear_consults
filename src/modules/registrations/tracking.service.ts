import "server-only";

import { keyed } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { RequestMeta } from "@/lib/security/request-meta";
import { recordAudit } from "@/modules/audit/audit.service";
import type { ApplicationStatus } from "@/registration-engine/status";

import { REFERENCE_PATTERN } from "./reference";

/**
 * Public tracking: anyone with an application's reference AND the applicant's email sees
 * where it stands, without signing in. The reference alone is not enough (it is printed on
 * emails and documents), and the answer stays deliberately small: the service, the status
 * and when it changed. No names, business details, staff notes or documents, which stay
 * behind sign-in. A wrong reference and a wrong email give the same answer.
 *
 * Partner (API) applications are not tracked here: partners keep their own customers
 * informed. Drafts are not tracked: nothing has been submitted yet.
 */

export type TrackedApplication = {
  reference: string;
  serviceName: string;
  status: ApplicationStatus;
  submittedAt: string | null;
  updatedAt: string;
  /** Oldest first; the statuses it has been through since submission. */
  timeline: { status: ApplicationStatus; at: string }[];
  /** The applicant has an account, so signing in shows the full detail. */
  hasAccount: boolean;
};

export type TrackResult = { ok: true; application: TrackedApplication } | { ok: false; reason: "not_found" | "rate_limited" };

export async function trackApplication(rawReference: string, rawEmail: string, meta: RequestMeta): Promise<TrackResult> {
  const reference = rawReference.trim().toUpperCase();
  const email = rawEmail.trim().toLowerCase();

  const ipKey = meta.ip ? keyed.hashIp(meta.ip) : "unknown";
  const [ipLimit, referenceLimit] = await Promise.all([
    consumeRateLimit(`track:ip:${ipKey}`, RATE_LIMITS.trackIp),
    consumeRateLimit(`track:ref:${keyed.hashToken(reference)}`, RATE_LIMITS.trackReference),
  ]);
  if (!ipLimit.allowed || !referenceLimit.allowed) return { ok: false, reason: "rate_limited" };
  if (!REFERENCE_PATTERN.test(reference) || !email) return { ok: false, reason: "not_found" };

  const insensitive = { equals: email, mode: "insensitive" as const };
  const application = await getDb().registrationApplication.findFirst({
    where: {
      reference,
      deletedAt: null,
      apiClientId: null,
      status: { not: "DRAFT" },
      OR: [
        { applicant: { is: { email: insensitive, deletedAt: null } } },
        { applicantUserId: null, guestApplicant: { is: { email: insensitive } } },
      ],
    },
    select: {
      id: true,
      reference: true,
      status: true,
      submittedAt: true,
      updatedAt: true,
      applicantUserId: true,
      service: { select: { name: true } },
      statusHistory: { orderBy: { createdAt: "asc" }, select: { toStatus: true, createdAt: true } },
    },
  });
  if (!application) return { ok: false, reason: "not_found" };

  await recordAudit({ actorType: "SYSTEM", action: "registration.tracked_publicly", entityType: "RegistrationApplication", entityId: application.id, meta });

  return {
    ok: true,
    application: {
      reference: application.reference,
      serviceName: application.service.name,
      status: application.status,
      submittedAt: application.submittedAt?.toISOString() ?? null,
      updatedAt: application.updatedAt.toISOString(),
      timeline: application.statusHistory
        .filter((entry) => entry.toStatus !== "DRAFT")
        .map((entry) => ({ status: entry.toStatus, at: entry.createdAt.toISOString() })),
      hasAccount: Boolean(application.applicantUserId),
    },
  };
}
