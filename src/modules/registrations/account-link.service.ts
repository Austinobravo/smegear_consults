import "server-only";

import { getDb } from "@/lib/db/client";
import { log } from "@/lib/log";
import { recordAudit } from "@/modules/audit/audit.service";

/**
 * Staff often apply for someone who has no SME GEAR account yet; the application then
 * carries that person's name and email as a guest applicant. Once they have an account
 * with the same email, and have proved they own that address, the applications move into
 * their account so they can follow them, answer corrections and download documents.
 *
 * Proving the address is what makes this safe: anyone can sign up with someone else's
 * email, but only its owner can confirm it. Partner (API) applications are never moved:
 * partners keep their own customers.
 */
export async function linkStaffFiledApplications(userId: string): Promise<number> {
  const db = getDb();
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true, deletedAt: true } });
  if (!user || user.deletedAt || !user.emailVerifiedAt) return 0;

  const candidates = await db.registrationApplication.findMany({
    where: {
      applicantUserId: null,
      createdByAdminId: { not: null },
      apiClientId: null,
      deletedAt: null,
      guestApplicant: { is: { email: { equals: user.email, mode: "insensitive" } } },
    },
    select: { id: true, reference: true },
  });

  let linked = 0;
  for (const application of candidates) {
    const moved = await db.$transaction(async (tx) => {
      // Conditional, so two sign-ins at once cannot both claim it.
      const { count } = await tx.registrationApplication.updateMany({
        where: { id: application.id, applicantUserId: null },
        data: { applicantUserId: userId },
      });
      if (count === 0) return false;
      await tx.consentRecord.updateMany({ where: { applicationId: application.id, userId: null }, data: { userId } });
      await recordAudit(
        {
          actorType: "SYSTEM",
          action: "registration.linked_to_account",
          entityType: "RegistrationApplication",
          entityId: application.id,
          metadata: { reference: application.reference, userId, reason: "verified_email_match" },
        },
        tx,
      );
      return true;
    });
    if (moved) linked += 1;
  }
  return linked;
}

/** The same, for paths where a failure must not stop the customer (sign-in, confirming an email). */
export async function linkStaffFiledApplicationsSafely(userId: string): Promise<void> {
  try {
    const linked = await linkStaffFiledApplications(userId);
    if (linked > 0) log.info("registration.linked_to_account", { count: linked });
  } catch (error) {
    log.error("registration.link_to_account_failed", { error: error instanceof Error ? error.name : "unknown" });
  }
}
