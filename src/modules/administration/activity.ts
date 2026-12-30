import "server-only";

import { getDb } from "@/lib/db/client";

/** Plain-English labels for the audit actions staff see on the dashboard and audit log. */
const ACTION_LABELS: Record<string, string> = {
  "registration.draft_created": "started an application",
  "registration.submitted": "submitted an application",
  "registration.resubmitted": "resubmitted corrections",
  "registration.status_changed": "changed an application's status",
  "registration.amended": "amended submitted answers",
  "registration.answers_opened": "opened answers for editing",
  "registration.note_added": "added an internal note",
  "registration.exported": "exported applications",
  "registration.cancelled": "cancelled an application",
  "registration.deleted": "deleted an application",
  "document.reviewed": "reviewed a document",
  "document.link_issued": "opened a document",
  "document.viewed": "viewed a document in a form",
  "staff.invited": "invited a staff member",
  "staff.updated": "changed a staff account",
  "staff.sessions_revoked": "signed a staff member out",
  "staff.password_link_sent": "sent a set-password link",
  "staff.password_set": "set their password",
  "staff.created": "created a staff account",
  "api_key.issued": "issued an API key",
  "api_key.revoked": "revoked an API key",
  "service.updated": "changed a service",
  "api_client.created": "added an API client",
  "admin.login.success": "signed in",
  "email.retried": "retried an email",
  "customer.registered": "created an account",
};

export const describeAction = (action: string) => ACTION_LABELS[action] ?? action.replace(/[._]/g, " ");

/** Who did each thing: staff names, or a generic label for other actors. */
export async function actorNames(entries: readonly { actorType: string; actorId: string | null }[]): Promise<Map<string, string>> {
  const adminIds = [...new Set(entries.filter((e) => e.actorType === "ADMIN" && e.actorId).map((e) => e.actorId!))];
  const admins = adminIds.length
    ? await getDb().adminUser.findMany({ where: { id: { in: adminIds } }, select: { id: true, fullName: true } })
    : [];
  return new Map(admins.map((a) => [a.id, a.fullName]));
}

export function actorLabel(entry: { actorType: string; actorId: string | null }, names: Map<string, string>) {
  if (entry.actorType === "ADMIN") return (entry.actorId && names.get(entry.actorId)) ?? "A staff member";
  if (entry.actorType === "USER") return "A customer";
  if (entry.actorType === "API_CLIENT") return "An API partner";
  return "The system";
}
