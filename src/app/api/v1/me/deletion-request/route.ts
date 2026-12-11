import { ApiError, notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { latestDeletionRequest, requestDeletion } from "@/modules/privacy/privacy.service";

/** The signed-in customer's latest account deletion request, or null. */
export const GET = defineRoute({ auth: ["customer"] }, async ({ requestId, actor }) => {
  return success(requestId, await latestDeletionRequest(actor.userId));
});

/** Asks us to delete the account. Staff complete or decline it; the customer is emailed either way. */
export const POST = defineRoute({ auth: ["customer"] }, async ({ requestId, actor, meta }) => {
  const result = await requestDeletion(actor.userId, meta);
  if (!result.ok) {
    if (result.reason === "already_open") throw new ApiError(409, "REQUEST_ALREADY_OPEN", "You already have a deletion request in progress.");
    throw notFound();
  }
  return success(requestId, result.request, { status: 201, message: "Request received. We will email you within 30 days." });
});
