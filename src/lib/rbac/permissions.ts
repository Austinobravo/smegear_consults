/**
 * Staff permissions and system roles. Single source of truth for the seed,
 * the admin policy checks and the staff management screens.
 */

export const PERMISSIONS = {
  "registrations.read": "View applications and their details",
  "registrations.update": "Edit application details",
  "registrations.reveal_sensitive": "See full NIN, BVN, ID and bank numbers, TIN and dates of birth (for filing with agencies)",
  "registrations.delete": "Delete (soft-delete) applications",
  "registrations.transition": "Change application status",
  "registrations.assign": "Assign applications to staff and move them to the unassigned queue",
  "registrations.issue_documents": "Attach issued certificates and record registration numbers",
  "registrations.create_on_behalf": "Create applications on behalf of a customer",
  "registrations.export": "Export application data",
  "documents.read": "View and download uploaded documents",
  "documents.review": "Accept or reject uploaded documents",
  "notes.write": "Write internal notes on applications",
  "conversations.reply": "Message applicants about the applications they can open",
  "conversations.read_all": "See every conversation, not only those assigned to them",
  "staff.manage": "Invite staff, change roles and revoke sessions",
  "api_keys.manage": "Create and revoke API clients and keys",
  "services.manage": "Enable, disable and reorder services",
  "audit.read": "View the audit log",
  "analytics.read": "View dashboards and reports",
  "notifications.manage": "View email delivery and retry failed emails",
  "notifications.settings": "Choose which events email applicants and the team mailbox",
  "privacy.manage": "Handle customers' data deletion requests",
  "followups.manage": "See every follow-up, receive escalations of overdue work and acknowledge them",
  "followups.settings": "Change follow-up timings, reminders and the business calendar",
  "management.alerts": "Register management alert recipients (WhatsApp numbers and emails) and choose what they receive",
  "management.approve": "Approve or reject escalations staff write to management, before they are sent",
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type RoleKey = "SUPER_ADMIN" | "ADMIN" | "REGISTRATION_OFFICER" | "REVIEWER" | "SUPPORT";

export type RoleDefinition = { key: RoleKey; name: string; description: string; permissions: readonly Permission[] };

export const SYSTEM_ROLES: readonly RoleDefinition[] = [
  {
    key: "SUPER_ADMIN",
    name: "Super admin",
    description: "Full access, including staff management.",
    permissions: ALL_PERMISSIONS,
  },
  {
    key: "ADMIN",
    name: "Admin",
    description: "Runs day-to-day operations. Cannot manage staff, delete applications or choose who receives management alerts.",
    permissions: ALL_PERMISSIONS.filter((p) => p !== "staff.manage" && p !== "registrations.delete" && p !== "management.alerts"),
  },
  {
    key: "REGISTRATION_OFFICER",
    name: "Registration officer",
    description: "Prepares and files applications with the agencies.",
    permissions: [
      "registrations.read",
      "registrations.update",
      "registrations.reveal_sensitive",
      "registrations.transition",
      "registrations.issue_documents",
      "registrations.create_on_behalf",
      "documents.read",
      "documents.review",
      "notes.write",
      "conversations.reply",
    ],
  },
  {
    key: "REVIEWER",
    name: "Reviewer",
    description: "Checks submissions and requests corrections.",
    permissions: [
      "registrations.read",
      "registrations.transition",
      "documents.read",
      "documents.review",
      "notes.write",
      "conversations.reply",
    ],
  },
  {
    key: "SUPPORT",
    name: "Support",
    description: "Answers customer questions. Cannot open identity documents.",
    permissions: ["registrations.read", "notes.write", "conversations.reply", "conversations.read_all"],
  },
];

/** Role permissions, plus explicit grants, minus explicit denies (a deny always wins). */
export function effectivePermissions(
  rolePermissions: Iterable<string>,
  overrides: Iterable<{ permission: string; effect: "GRANT" | "DENY" }> = [],
): Set<Permission> {
  const result = new Set<string>(rolePermissions);
  const denied = new Set<string>();
  for (const { permission, effect } of overrides) {
    if (effect === "GRANT") result.add(permission);
    else denied.add(permission);
  }
  for (const permission of denied) result.delete(permission);
  return new Set([...result].filter((p): p is Permission => p in PERMISSIONS));
}
