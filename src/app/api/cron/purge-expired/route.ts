import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { log } from "@/lib/log";
import { recordJobRun } from "@/modules/operations/jobs";
import { purgeExpiredRecords } from "@/modules/privacy/retention.service";

/**
 * Deletes expired sessions, used or expired one-time tokens, expired
 * idempotency records and idle rate-limit counters (see retention.service.ts).
 * Called daily by a scheduler with `Authorization: Bearer <CRON_SECRET>`
 * (GET for Vercel Cron, POST otherwise).
 */
async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  const purged = await recordJobRun("purge-expired", () => purgeExpiredRecords());
  log.info("retention.purged", { requestId, ...purged });
  return success(requestId, purged, { message: "Expired records deleted." });
}

export const GET = handle;
export const POST = handle;
