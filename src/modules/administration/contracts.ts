import { z } from "@/lib/zod";

import { paginationQuery } from "@/lib/api/pagination";
import { ALL_PERMISSIONS, type Permission } from "@/lib/rbac/permissions";
import { APPLICATION_STATUSES } from "@/registration-engine/status";

const API_SCOPE_VALUES = ["SERVICES_READ", "REGISTRATIONS_READ", "REGISTRATIONS_WRITE", "UPLOADS_WRITE"] as const;
const ACTOR_TYPES = ["USER", "ADMIN", "API_CLIENT", "SYSTEM"] as const;

export const customersQuery = z.strictObject({
  ...paginationQuery,
  q: z.string().trim().max(100).optional().meta({ description: "Searches name and email." }),
});

export const customerSchema = z
  .strictObject({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    emailVerified: z.boolean(),
    lastLoginAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    applications: z.number().int(),
  })
  .meta({ id: "Customer" });

export const apiClientsQuery = z.strictObject({ ...paginationQuery });

/** A partner's request log: every request, or only failures or successes. */
export const apiActivityQuery = z.strictObject({
  ...paginationQuery,
  outcome: z.enum(["errors", "success"]).optional(),
});

export const apiKeySchema = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    display: z.string().meta({ description: "Masked key, e.g. smg_live_ab12cd34…" }),
    scopes: z.array(z.enum(API_SCOPE_VALUES)),
    ipAllowlist: z.array(z.string()),
    rateLimitPerMinute: z.number().int(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    usageCount: z.number().int(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ApiKey" });

export const apiClientSchema = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    contactEmail: z.string(),
    isActive: z.boolean(),
    createdAt: z.iso.datetime(),
    keys: z.array(apiKeySchema),
  })
  .meta({ id: "ApiClient" });

export const issueKeyBody = z
  .strictObject({
    apiClientId: z.uuid().optional().meta({ description: "An existing client; omit and send `client` to create one." }),
    client: z
      .strictObject({ name: z.string().trim().min(2).max(120), contactEmail: z.string().trim().toLowerCase().max(254).pipe(z.email()) })
      .optional(),
    name: z.string().trim().min(2).max(80).meta({ description: "What this key is for, e.g. 'Production server'." }),
    scopes: z.array(z.enum(API_SCOPE_VALUES)).min(1),
    expiresAt: z.iso.datetime().optional(),
    ipAllowlist: z.array(z.string().trim().max(64)).max(50).optional().meta({ description: "IP addresses or CIDR blocks." }),
    rateLimitPerMinute: z.number().int().min(1).max(6000).optional(),
  })
  .refine((v) => Boolean(v.apiClientId) !== Boolean(v.client), "Send either apiClientId or client.")
  .meta({ id: "IssueApiKeyRequest" });

export const issuedKeySchema = z
  .strictObject({
    apiClientId: z.uuid(),
    keyId: z.uuid(),
    key: z.string().meta({ description: "The full key. Shown once: it cannot be retrieved again." }),
    display: z.string(),
  })
  .meta({ id: "IssuedApiKey" });

export const keyIdParams = z.object({ id: z.uuid().meta({ description: "API key id." }) });

export const analyticsSchema = z
  .strictObject({
    total: z.number().int(),
    byStatus: z.record(z.enum(APPLICATION_STATUSES), z.number().int()),
    pending: z.number().int().meta({ description: "Submitted or resubmitted, waiting for review." }),
    byService: z.array(z.strictObject({ slug: z.string(), name: z.string(), count: z.number().int() })),
    submissionsLast30Days: z.array(z.strictObject({ date: z.iso.date(), count: z.number().int() })),
  })
  .meta({ id: "Analytics" });

export const auditQuery = z.strictObject({
  ...paginationQuery,
  actorType: z.enum(ACTOR_TYPES).optional(),
  actorId: z.uuid().optional(),
  action: z.string().trim().max(100).optional().meta({ description: "Matches actions starting with this, e.g. registration." }),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(64).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const auditEntrySchema = z
  .strictObject({
    id: z.uuid(),
    actorType: z.enum(ACTOR_TYPES),
    actorId: z.string().nullable(),
    action: z.string(),
    entityType: z.string().nullable(),
    entityId: z.string().nullable(),
    requestId: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AuditEntry" });

// ─── Staff management ────────────────────────────────────────────────────────

const ROLE_KEYS = ["SUPER_ADMIN", "ADMIN", "REGISTRATION_OFFICER", "REVIEWER", "SUPPORT"] as const;
const permission = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);
const override = z.strictObject({ permission, effect: z.enum(["GRANT", "DENY"]) });

export const staffQuery = z.strictObject({
  ...paginationQuery,
  q: z.string().trim().max(100).optional().meta({ description: "Searches name and email." }),
});

export const staffMemberSchema = z
  .strictObject({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    role: z.strictObject({ key: z.enum(ROLE_KEYS), name: z.string() }),
    isActive: z.boolean(),
    invitePending: z.boolean().meta({ description: "Invited, and has not set a password and signed in yet." }),
    passwordLinkExpiresAt: z.iso.datetime().nullable(),
    locked: z.boolean().meta({ description: "Temporarily locked after failed sign-ins." }),
    lastLoginAt: z.iso.datetime().nullable(),
    sessions: z.number().int().meta({ description: "Sessions not revoked (some may have expired)." }),
    overrides: z.array(override),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "StaffMember" });

export const inviteStaffBody = z
  .strictObject({
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    fullName: z.string().trim().min(2).max(120),
    roleKey: z.enum(ROLE_KEYS),
  })
  .meta({ id: "InviteStaffRequest" });

export const invitedStaffSchema = z
  .strictObject({
    staff: staffMemberSchema,
    delivered: z.boolean().meta({ description: "Whether the set-password email was accepted for delivery. If not, send a new link." }),
  })
  .meta({ id: "InvitedStaff" });

export const updateStaffBody = z
  .strictObject({
    roleKey: z.enum(ROLE_KEYS).optional(),
    isActive: z.boolean().optional().meta({ description: "false deactivates the account and signs it out everywhere." }),
    overrides: z.array(override).max(ALL_PERMISSIONS.length * 2).optional().meta({ description: "Replaces every override. A deny always wins." }),
  })
  .refine((v) => v.roleKey !== undefined || v.isActive !== undefined || v.overrides !== undefined, "Send at least one change.")
  .meta({ id: "UpdateStaffRequest" });

export const staffIdParams = z.object({ id: z.uuid().meta({ description: "Staff member id." }) });

export const passwordLinkSchema = z.strictObject({ delivered: z.boolean() }).meta({ id: "PasswordLinkResult" });
export const revokedSessionsSchema = z.strictObject({ revoked: z.number().int() }).meta({ id: "RevokedSessions" });

export const roleSchema = z
  .strictObject({ key: z.enum(ROLE_KEYS), name: z.string(), description: z.string(), permissions: z.array(permission) })
  .meta({ id: "StaffRole" });
