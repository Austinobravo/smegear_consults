import { ApiError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { redirectToSignedUrl } from "@/lib/http/responses";
import { recordAudit } from "@/modules/audit/audit.service";
import { attachmentParams } from "@/modules/conversations/contracts";
import { findAttachment } from "@/modules/conversations/messaging.service";
import { uploadError } from "@/modules/uploads/http";
import { signStoredFile } from "@/modules/uploads/uploads.service";

/**
 * Redirects (303) to a short-lived signed link for a file sent in a conversation: for the
 * applicant (files on messages they can see) or staff who can open the conversation and view
 * documents (`documents.read`). Audited.
 */
// Applicants send identity documents in chat too: staff need the same permission as for uploaded documents.
export const GET = defineRoute(
  { auth: ["customer", "admin"], permission: "documents.read", params: attachmentParams },
  async ({ requestId, actor, params, meta }) => {
    const attachment = await findAttachment(
      actor.kind === "admin" ? { kind: "staff", actor: { adminId: actor.adminId, permissions: actor.permissions } } : { kind: "customer", userId: actor.userId },
      params.id,
    );
    if (!attachment) throw new ApiError(404, "NOT_FOUND", "Not found.");
    const viewerKey = actor.kind === "admin" ? `ADMIN:${actor.adminId}` : `USER:${actor.userId}`;
    const link = await signStoredFile(viewerKey, attachment.upload);
    if (!link.ok) throw uploadError(link);
    await recordAudit({
      actorType: actor.kind === "admin" ? "ADMIN" : "USER",
      actorId: actor.kind === "admin" ? actor.adminId : actor.userId,
      action: "message_attachment.link_issued",
      entityType: "MessageAttachment",
      entityId: attachment.id,
      meta,
      metadata: { applicationId: attachment.message.conversation.applicationId },
    });
    return redirectToSignedUrl(requestId, link.url);
  },
);
