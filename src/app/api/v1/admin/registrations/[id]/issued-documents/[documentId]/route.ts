import { defineRoute } from "@/lib/api/route";
import { noContent } from "@/lib/http/responses";
import { issuedDocumentParams } from "@/modules/registrations/contracts";
import { issueError } from "@/modules/registrations/issued-errors";
import { withdrawIssuedDocument } from "@/modules/registrations/issued.service";

/** Withdraws an issued document attached by mistake (registrations.issue_documents). Audited. */
export const DELETE = defineRoute(
  { auth: ["admin"], permission: "registrations.issue_documents", params: issuedDocumentParams },
  async ({ requestId, actor, params, meta }) => {
    const result = await withdrawIssuedDocument({ adminId: actor.adminId }, { applicationId: params.id, documentId: params.documentId, meta, requestId });
    if (!result.ok) throw issueError(result);
    return noContent(requestId);
  },
);
