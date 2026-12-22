import { failure, requestIdFrom, success } from "@/lib/http/responses";
import { hasCronSecret } from "@/lib/http/security";
import { recordJobRun } from "@/modules/operations/jobs";
import { cleanupUploads } from "@/modules/uploads/uploads.service";

/**
 * Deletes expired staged files, failed uploads and pending deletions from
 * storage. Called by a scheduler with `Authorization: Bearer <CRON_SECRET>`
 * (GET for Vercel Cron, POST for other schedulers).
 */
/** Seconds the platform may run this request. */
export const maxDuration = 60;

async function handle(request: Request) {
  const requestId = requestIdFrom(request);
  if (!hasCronSecret(request)) return failure(requestId, 401, "UNAUTHENTICATED", "Not authorised.");
  const result = await recordJobRun("cleanup-uploads", () => cleanupUploads({ limit: 200 }));
  return success(requestId, result, { message: "Cleanup finished." });
}

export const GET = handle;
export const POST = handle;
