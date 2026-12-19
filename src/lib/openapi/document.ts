import { extendZodWithOpenApi, OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "@/lib/zod";

import {
  analyticsSchema,
  apiClientSchema,
  apiClientsQuery,
  auditEntrySchema,
  auditQuery,
  customerSchema,
  customersQuery,
  issuedKeySchema,
  issueKeyBody,
  invitedStaffSchema,
  inviteStaffBody,
  keyIdParams,
  passwordLinkSchema,
  revokedSessionsSchema,
  roleSchema,
  staffIdParams,
  staffMemberSchema,
  staffQuery,
  updateStaffBody,
} from "@/modules/administration/contracts";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import {
  completedDeletionSchema,
  completeDeletionBody,
  declineDeletionBody,
  deletionRequestSchema,
  privacyRequestIdParams,
  privacyRequestSchema,
  privacyRequestsQuery,
} from "@/modules/privacy/contracts";
import { emailIdParams, emailsQuery, mailStatusSchema, outboxEntrySchema, retriedEmailSchema } from "@/modules/notifications/contracts";
import {
  amendBody,
  amendResult,
  answersView,
  revealedAnswersView,
  applicationDetail,
  applicationSummary,
  cancelBody,
  createRegistrationBody,
  documentIdParam,
  documentReviewBody,
  draftSaved,
  draftView,
  historyEntry,
  idParams,
  exportQuery,
  listQuery,
  staffListQuery,
  documentsQuery,
  issuedDocumentParams,
  registrationNumberBody,
  noteBody,
  noteSchema,
  registrationDocument,
  reviewedDocumentSchema,
  saveDraftBody,
  staffApplicationSummary,
  staffCreateBody,
  staffUpdateBody,
  submitBody,
  versionResult,
} from "@/modules/registrations/contracts";
import { exampleSubmission } from "@/modules/registrations/examples";
import { serviceDetailSchema, serviceSchema, serviceUpdateBody, slugParams } from "@/modules/services/contracts";
import { ISSUED_OUTPUTS } from "@/registration-engine/issued";
import { documentIdParams, stagedUploadSchema, uploadFormSchema, uploadIdParams } from "@/modules/uploads/contracts";
import { SERVICE_SLUGS, serviceCatalogue } from "@/registration-engine/catalogue";
import { serviceDefinitions } from "@/registration-engine/definitions";

import { definitionJsonSchema } from "./definition-schema";
import { assigneeBody, assigneeResponse, markNoticesReadBody, markNoticesReadResponse } from "@/modules/assignments/contracts";
import {
  eventIdParams,
  failedEventsQuery,
  failedEventView,
  noticesQuery,
  noticeView,
  notificationRulesBody,
  notificationRuleView,
  preferencesBody,
  preferenceView,
} from "@/modules/notifications/settings-contracts";
import {
  attachmentParams,
  conversationParams,
  conversationUpdateBody,
  customerMessageBody,
  inboxItem,
  inboxQuery,
  markedRead,
  messagePage,
  messagesQuery,
  messageView,
  openConversationResponse,
  staffConversationView,
  staffMessageBody,
} from "@/modules/conversations/contracts";

// registry.register() relies on the .openapi() method this adds to zod schemas (prototype patch, idempotent).
extendZodWithOpenApi(z);

type Auth = "public" | readonly ("customer" | "apiClient" | "admin")[];

export type Operation = {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  summary: string;
  description?: string;
  tag: string;
  auth: Auth;
  scope?: string;
  permission?: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: { schema: z.ZodType; multipart?: boolean; examples?: Record<string, { summary: string; value: unknown }> };
  idempotency?: "required for API clients" | "optional";
  success:
    | { status: 200 | 201; description: string; data: z.ZodType; list?: boolean }
    | { status: 204; description: string }
    | { status: 200; description: string; csv: true }
    | { status: 200; description: string; file: "application/json" }
    | { status: 303; description: string };
  errors: readonly number[];
  rateLimit?: string;
};

/** "cac-business-name → cac_certificate, status_report, other_document; …" for the descriptions. */
const ISSUED_TYPES_TEXT = Object.entries(ISSUED_OUTPUTS)
  .map(([slug, outputs]) => `${slug} → ${outputs.documents.map((d) => `\`${d.type}\``).join(", ")}`)
  .join("; ");

/** Shared by both upload operations: what a caller must know about size limits and retries. */
const UPLOAD_NOTES =
  "**Size:** one file per request, up to the configured limit (8 MB by default). Where the site runs on a host that caps request bodies (Vercel allows about 4.5 MB), keep each file under 4 MB; a larger request is refused before it reaches the API. " +
  "**Retries:** uploads take no Idempotency-Key. A retried upload stores a second copy; only the ids you put in the answers are attached, unused copies expire at `expiresAt`, and you can remove them sooner with DELETE /uploads/{id}.";

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: "Malformed request: empty body, invalid JSON, a missing or invalid Idempotency-Key, or an API key in the URL.",
  401: "Missing or invalid authentication (unknown, revoked or expired API key; no session).",
  403: "Authenticated but not allowed: missing scope or permission, cross-site request, IP not allowed, or an API key on a staff endpoint.",
  404: "Not found, or not yours. Other applicants' records are reported as not found.",
  409: "Conflict: stale version, status does not allow this, duplicate external reference, Idempotency-Key reuse, or an email that cannot be retried.",
  413: "Payload too large.",
  415: "Unsupported media type.",
  422: "Semantically invalid input; `errors` lists each field path and message.",
  429: "Rate limit exceeded; see Retry-After.",
  502: "Document storage failed; try again.",
  503: "Dependency unavailable (database or document storage).",
};

const errorEnvelope = z
  .object({
    success: z.literal(false),
    message: z.string(),
    code: z.string().meta({ description: "Stable machine-readable code, e.g. VALIDATION_FAILED." }),
    errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    requestId: z.string(),
  })
  .meta({ id: "Error" });

const pageMetaSchema = z
  .object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int(), totalPages: z.number().int() })
  .meta({ id: "PageMeta" });

function envelope(data: z.ZodType, list = false) {
  return z.object({
    success: z.literal(true),
    message: z.string(),
    data: list ? z.array(data) : data,
    ...(list ? { meta: pageMetaSchema } : {}),
    requestId: z.string(),
  });
}

const consent = { accepted: true, policyVersion: PRIVACY_POLICY_VERSION };

const registrationExamples = Object.fromEntries(
  SERVICE_SLUGS.map((slug) => [
    slug,
    {
      summary: `${serviceCatalogue.find((s) => s.slug === slug)!.name} (API client, submit now)`,
      value: {
        serviceSlug: slug,
        submit: true,
        externalReference: `PARTNER-${slug.toUpperCase().replace(/-/g, "_")}-0001`,
        applicant: { fullName: "Amina Bello", email: "amina.bello@example.com", phone: "+2348031234567" },
        consent,
        data: exampleSubmission(slug),
      },
    },
  ]),
);

const DATA_SCHEMA_NAMES = Object.fromEntries(
  SERVICE_SLUGS.map((slug) => [slug, `${slug.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join("")}Data`]),
);

const OWNER: Auth = ["customer", "apiClient"];
const OWNER_OR_STAFF: Auth = ["customer", "apiClient", "admin"];
/** Owners, and staff working on an application they started for someone (registrations.create_on_behalf). */
const OWNER_OR_CREATOR: Auth = ["customer", "apiClient", "admin"];
const CREATOR_PERMISSION = "registrations.create_on_behalf";

/** Every endpoint of /api/v1. A test checks this list against the route files, both ways. */
export const OPERATIONS: readonly Operation[] = [
  {
    method: "get",
    path: "/health",
    tag: "System",
    summary: "Health check",
    auth: "public",
    success: { status: 200, description: "The API and database are up.", data: z.object({ status: z.literal("ok"), database: z.literal("ok"), checkedAt: z.iso.datetime() }) },
    errors: [503],
  },
  {
    method: "get",
    path: "/services",
    tag: "Services",
    summary: "List active registration services",
    auth: OWNER_OR_STAFF,
    scope: "SERVICES_READ",
    success: { status: 200, description: "Services in display order.", data: z.array(serviceSchema) },
    errors: [400, 401, 403, 429],
  },
  {
    method: "get",
    path: "/services/{slug}",
    tag: "Services",
    summary: "Get a service and its form definition",
    description: `The definition lists every step, field, repeating group, document (with accepted formats) and condition. The \`data\` payload for each service is also documented as a schema: ${Object.values(DATA_SCHEMA_NAMES).join(", ")}.`,
    auth: OWNER_OR_STAFF,
    scope: "SERVICES_READ",
    params: slugParams,
    success: { status: 200, description: "The service.", data: serviceDetailSchema },
    errors: [400, 401, 403, 404, 429],
  },
  {
    method: "get",
    path: "/registrations",
    tag: "Registrations",
    summary: "List your applications",
    description: "Customers see their own applications; API clients see only the applications they created.",
    auth: OWNER,
    scope: "REGISTRATIONS_READ",
    query: listQuery,
    success: { status: 200, description: "A page of applications.", data: applicationSummary, list: true },
    errors: [400, 401, 403, 422, 429],
  },
  {
    method: "post",
    path: "/registrations",
    tag: "Registrations",
    summary: "Create (and optionally submit) an application",
    description: [
      "Creates a draft, optionally with answers in `data`, and with `submit: true` submits it in the same call.",
      "When submitting, every required field must be present and files must already be uploaded (POST /uploads) by the same caller.",
      "If validation or file checks fail, nothing is created and 422 lists each problem by field path.",
      `API clients must send \`applicant\` and an \`Idempotency-Key\`; \`externalReference\` is optional and unique per client. The \`data\` schema per service: ${Object.entries(DATA_SCHEMA_NAMES).map(([slug, name]) => `${slug} → ${name}`).join("; ")}.`,
    ].join("\n\n"),
    auth: OWNER,
    scope: "REGISTRATIONS_WRITE",
    idempotency: "required for API clients",
    body: { schema: createRegistrationBody, examples: registrationExamples },
    success: { status: 201, description: "Created (or submitted). The application, with personal data masked.", data: applicationDetail },
    errors: [400, 401, 403, 409, 413, 415, 422, 429],
  },
  {
    method: "get",
    path: "/registrations/{id}",
    tag: "Registrations",
    summary: "Get an application",
    description: "Identity, tax and bank numbers are shown only by their last characters; dates of birth only as the year.",
    auth: OWNER_OR_STAFF,
    scope: "REGISTRATIONS_READ",
    permission: "registrations.read",
    params: idParams,
    success: { status: 200, description: "The application.", data: applicationDetail },
    errors: [400, 401, 403, 404, 429],
  },
  {
    method: "patch",
    path: "/registrations/{id}",
    tag: "Registrations",
    summary: "Change an application's status (staff only)",
    description:
      "Customers and API clients receive 403. Allowed moves follow the status workflow; the version must match. Moving to COMPLETED needs `registrationNumber`, which is emailed to the applicant and returned on the application from then on.",
    auth: ["admin"],
    permission: "registrations.transition",
    params: idParams,
    body: { schema: staffUpdateBody },
    success: { status: 200, description: "The new version and status.", data: versionResult },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "delete",
    path: "/registrations/{id}",
    tag: "Registrations",
    summary: "Delete an application (staff only)",
    description: "A soft delete: records are kept for audit and retention. Customers and API clients receive 403.",
    auth: ["admin"],
    permission: "registrations.delete",
    params: idParams,
    success: { status: 204, description: "Deleted." },
    errors: [401, 403, 404],
  },
  {
    method: "get",
    path: "/registrations/{id}/draft",
    tag: "Drafts",
    summary: "Get your saved draft answers",
    description: "While corrections are requested (ACTION_REQUIRED) and none are saved yet, this returns the answers last submitted, ready to edit.",
    auth: OWNER_OR_CREATOR,
    scope: "REGISTRATIONS_READ",
    permission: CREATOR_PERMISSION,
    params: idParams,
    success: { status: 200, description: "The draft and its progress.", data: draftView },
    errors: [400, 401, 403, 404, 429],
  },
  {
    method: "put",
    path: "/registrations/{id}/draft",
    tag: "Drafts",
    summary: "Save draft answers",
    description: "Partial answers are fine. Answers to hidden questions and unknown keys are dropped. Version-guarded. Allowed while the application is DRAFT or ACTION_REQUIRED.",
    auth: OWNER_OR_CREATOR,
    scope: "REGISTRATIONS_WRITE",
    permission: CREATOR_PERMISSION,
    params: idParams,
    body: { schema: saveDraftBody },
    success: { status: 200, description: "Saved.", data: draftSaved },
    errors: [400, 401, 403, 404, 409, 413, 415, 422, 429],
  },
  {
    method: "post",
    path: "/registrations/{id}/submit",
    tag: "Drafts",
    summary: "Submit a draft, or resubmit corrections",
    description: [
      "Validates strictly, attaches the uploaded files and moves the status to SUBMITTED, all in one transaction.",
      "When staff have asked for corrections (ACTION_REQUIRED), the same call resubmits: the corrected answers replace the previous ones, replaced documents are kept as superseded, and the status becomes RESUBMITTED.",
      "Customers must have confirmed their email address (403 EMAIL_NOT_VERIFIED).",
    ].join("\n\n"),
    auth: OWNER_OR_CREATOR,
    scope: "REGISTRATIONS_WRITE",
    permission: CREATOR_PERMISSION,
    idempotency: "optional",
    params: idParams,
    body: { schema: submitBody },
    success: { status: 200, description: "Submitted.", data: applicationDetail },
    errors: [400, 401, 403, 404, 409, 415, 422, 429],
  },
  {
    method: "post",
    path: "/registrations/{id}/cancel",
    tag: "Drafts",
    summary: "Cancel your application",
    description: "Allowed while the application is a draft, submitted (not yet in review), or waiting on you.",
    auth: OWNER_OR_CREATOR,
    scope: "REGISTRATIONS_WRITE",
    permission: CREATOR_PERMISSION,
    params: idParams,
    body: { schema: cancelBody },
    success: { status: 200, description: "Cancelled.", data: versionResult },
    errors: [400, 401, 403, 404, 409, 415, 422, 429],
  },
  {
    method: "get",
    path: "/registrations/{id}/documents",
    tag: "Documents",
    summary: "List an application's documents",
    description: [
      "The applicant's documents (`source: applicant`) and, once the registration is completed, the documents SME GEAR issued (`source: issued`).",
      `Issued document types, by service: ${ISSUED_TYPES_TEXT}. A replaced issued document disappears from this list; the current one is always the only one of its type, except \`other_document\`.`,
      "Download any document from its `downloadUrl` (a full URL): it answers 303 with a link to the file valid for a few minutes.",
    ].join("\n\n"),
    auth: OWNER_OR_STAFF,
    scope: "REGISTRATIONS_READ",
    permission: "documents.read",
    params: idParams,
    query: documentsQuery,
    success: { status: 200, description: "Current documents.", data: z.array(registrationDocument) },
    errors: [400, 401, 403, 404, 429],
  },
  {
    method: "post",
    path: "/registrations/{id}/documents",
    tag: "Documents",
    summary: "Upload a document for a draft",
    description: `Multipart upload of one file. Put the returned id in the draft's file field; it is attached on submission. The file's real format is checked from its contents. ${UPLOAD_NOTES}`,
    auth: OWNER_OR_CREATOR,
    scope: "UPLOADS_WRITE",
    permission: CREATOR_PERMISSION,
    params: idParams,
    body: { schema: uploadFormSchema(false), multipart: true },
    success: { status: 201, description: "Uploaded and staged.", data: stagedUploadSchema },
    errors: [400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503],
    rateLimit: "60 uploads per hour per caller; at most 100 unsubmitted files.",
  },
  {
    method: "get",
    path: "/registrations/{id}/history",
    tag: "Registrations",
    summary: "Get an application's status history",
    description: "Staff responses also include internal notes.",
    auth: OWNER_OR_STAFF,
    scope: "REGISTRATIONS_READ",
    permission: "registrations.read",
    params: idParams,
    success: { status: 200, description: "Oldest first.", data: z.array(historyEntry) },
    errors: [400, 401, 403, 404, 429],
  },
  {
    method: "post",
    path: "/uploads",
    tag: "Documents",
    summary: "Upload a document",
    description: `For files needed before an application exists (one-step POST /registrations). Prefer POST /registrations/{id}/documents for drafts. ${UPLOAD_NOTES}`,
    auth: OWNER,
    scope: "UPLOADS_WRITE",
    body: { schema: uploadFormSchema(true), multipart: true },
    success: { status: 201, description: "Uploaded and staged.", data: stagedUploadSchema },
    errors: [400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503],
    rateLimit: "60 uploads per hour per caller; at most 100 unsubmitted files.",
  },
  {
    method: "delete",
    path: "/uploads/{id}",
    tag: "Documents",
    summary: "Delete a staged upload",
    auth: OWNER_OR_CREATOR,
    scope: "UPLOADS_WRITE",
    permission: CREATOR_PERMISSION,
    params: uploadIdParams,
    success: { status: 204, description: "Deleted." },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: "get",
    path: "/uploads/{id}/download",
    tag: "Documents",
    summary: "Download one of your uploads",
    auth: OWNER,
    scope: "UPLOADS_WRITE",
    params: uploadIdParams,
    success: { status: 303, description: "Redirect to a signed link valid for a few minutes." },
    errors: [400, 401, 403, 404, 429, 503],
    rateLimit: "300 links per hour per caller.",
  },
  {
    method: "get",
    path: "/documents/{id}/download",
    tag: "Documents",
    summary: "Download an attached document",
    description: "For the application's owner, or staff with documents.read. Every link issued is audited.",
    auth: OWNER_OR_STAFF,
    scope: "REGISTRATIONS_READ",
    permission: "documents.read",
    params: documentIdParams,
    success: { status: 303, description: "Redirect to a signed link valid for a few minutes." },
    errors: [400, 401, 403, 404, 429, 503],
    rateLimit: "300 links per hour per caller.",
  },
  {
    method: "get",
    path: "/admin/registrations",
    tag: "Admin",
    summary: "List all applications",
    auth: ["admin"],
    permission: "registrations.read",
    description: "`q` also searches the applicant's name and email and the business or trademark name. `channel` and `partner` narrow to who started the application.",
    query: staffListQuery,
    success: { status: 200, description: "A page of applications.", data: staffApplicationSummary, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/registrations",
    tag: "Admin",
    summary: "Start an application on someone's behalf",
    description: [
      "For a customer account (`customerId`) or a person without one (`applicant`). The application belongs to you until it is submitted; continue it with the draft, document and submit endpoints.",
      "Validation is exactly the applicant's. On submission the applicant is emailed that we applied for them.",
    ].join("\n\n"),
    auth: ["admin"],
    permission: "registrations.create_on_behalf",
    body: { schema: staffCreateBody },
    success: { status: 201, description: "Created (and submitted, with `submit: true`).", data: applicationDetail },
    errors: [400, 401, 403, 409, 415, 422],
  },
  {
    method: "get",
    path: "/admin/registrations/export",
    tag: "Admin",
    summary: "Export applications as CSV",
    description: "The list filters apply. At most 5,000 rows (`X-Export-Truncated` says when more matched). No identity, tax or bank numbers. Audited.",
    auth: ["admin"],
    permission: "registrations.export",
    query: exportQuery,
    success: { status: 200, description: "A CSV file (UTF-8 with byte-order mark).", csv: true },
    errors: [401, 403, 422],
  },
  {
    method: "get",
    path: "/admin/registrations/{id}/notes",
    tag: "Admin",
    summary: "List internal notes",
    auth: ["admin"],
    permission: "registrations.read",
    params: idParams,
    success: { status: 200, description: "Newest first. Never shown to applicants.", data: z.array(noteSchema) },
    errors: [401, 403, 404],
  },
  {
    method: "post",
    path: "/admin/registrations/{id}/notes",
    tag: "Admin",
    summary: "Add an internal note",
    auth: ["admin"],
    permission: "notes.write",
    params: idParams,
    body: { schema: noteBody },
    success: { status: 201, description: "Added.", data: noteSchema },
    errors: [400, 401, 403, 404, 415, 422],
  },
  {
    method: "get",
    path: "/admin/registrations/{id}/answers",
    tag: "Admin",
    summary: "Get the submitted answers",
    description: "The answers last submitted, or the open draft. Identity numbers are masked.",
    auth: ["admin"],
    permission: "registrations.read",
    params: idParams,
    success: { status: 200, description: "The answers.", data: answersView },
    errors: [401, 403, 404],
  },
  {
    method: "post",
    path: "/admin/registrations/{id}/reveal",
    tag: "Admin",
    summary: "Reveal identity and bank numbers",
    description:
      "Returns the answers in full, plus a list of the sensitive ones (NIN, BVN, ID and bank numbers, TIN, dates of birth) for filing with an agency. Every call is recorded in the audit log with the fields shown (never their values). Limited to 60 per hour per staff member.",
    auth: ["admin"],
    permission: "registrations.reveal_sensitive",
    params: idParams,
    success: { status: 200, description: "The full answers.", data: revealedAnswersView },
    errors: [401, 403, 404],
  },
  {
    method: "post",
    path: "/admin/registrations/{id}/issued-documents",
    tag: "Admin",
    summary: "Attach an issued document",
    description: `Multipart: one \`file\` (PDF, JPG, PNG or WebP) and its \`documentType\`. Only for approved or completed applications. A new file of the same type replaces the current one (except \`other_document\`). The applicant, or the partner who applied, can then download it. Types by service: ${ISSUED_TYPES_TEXT}. Audited.`,
    auth: ["admin"],
    permission: "registrations.issue_documents",
    params: idParams,
    body: { schema: uploadFormSchema(false), multipart: true },
    success: { status: 201, description: "Attached.", data: registrationDocument },
    errors: [400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503],
  },
  {
    method: "delete",
    path: "/admin/registrations/{id}/issued-documents/{documentId}",
    tag: "Admin",
    summary: "Withdraw an issued document",
    description: "For a document attached by mistake: it disappears from every document list and its file is deleted. Only for approved or completed applications. Audited.",
    auth: ["admin"],
    permission: "registrations.issue_documents",
    params: issuedDocumentParams,
    success: { status: 204, description: "Withdrawn." },
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: "put",
    path: "/admin/registrations/{id}/registration-number",
    tag: "Admin",
    summary: "Record or correct the registration number",
    description: "Normally recorded when completing the application; use this to correct it. Only for approved or completed applications. Audited.",
    auth: ["admin"],
    permission: "registrations.issue_documents",
    params: idParams,
    body: { schema: registrationNumberBody },
    success: { status: 200, description: "Saved.", data: z.strictObject({ registrationNumber: z.string() }) },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "put",
    path: "/admin/registrations/{id}/assignee",
    tag: "Admin",
    summary: "Assign an application to a staff member",
    description:
      "Send a staff member's id, or `null` to move the application to the unassigned queue. The staff member must be active and able to open applications (422 otherwise). Closed applications (completed, rejected, cancelled) keep their last assignee (409 INVALID_STATUS). If someone else changed the assignment at the same moment the request fails with 409 CONFLICT. The new and previous assignee are notified in the staff portal. Audited, with an assignment history.",
    auth: ["admin"],
    permission: "registrations.assign",
    params: idParams,
    body: { schema: assigneeBody },
    success: { status: 200, description: "Assigned, unassigned, or already that way (`changed: false`).", data: assigneeResponse },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "put",
    path: "/admin/registrations/{id}/answers",
    tag: "Admin",
    summary: "Amend the submitted answers",
    description: "While SUBMITTED, UNDER_REVIEW or RESUBMITTED. Validated exactly like a submission; files cannot change (422 INVALID_UPLOADS). Version-guarded. Also needs `registrations.reveal_sensitive`, since the answers are sent in full. The audit lists the changed fields, never their values.",
    auth: ["admin"],
    permission: "registrations.update",
    params: idParams,
    body: { schema: amendBody },
    success: { status: 200, description: "Updated.", data: amendResult },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "patch",
    path: "/admin/documents/{id}",
    tag: "Admin",
    summary: "Review a document",
    description: "Accept, reject, or set back to pending. A replaced (superseded) document cannot be reviewed (409).",
    auth: ["admin"],
    permission: "documents.review",
    params: documentIdParam,
    body: { schema: documentReviewBody },
    success: { status: 200, description: "Saved.", data: reviewedDocumentSchema },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "get",
    path: "/admin/staff",
    tag: "Admin",
    summary: "List staff accounts",
    auth: ["admin"],
    permission: "staff.manage",
    query: staffQuery,
    success: { status: 200, description: "A page of staff.", data: staffMemberSchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/staff",
    tag: "Admin",
    summary: "Invite a staff member",
    description: "Creates the account and emails a one-time link (valid 48 hours) to choose a password. You can only give a role whose permissions you hold yourself.",
    auth: ["admin"],
    permission: "staff.manage",
    body: { schema: inviteStaffBody },
    success: { status: 201, description: "Created.", data: invitedStaffSchema },
    errors: [400, 401, 403, 415, 422],
  },
  {
    method: "get",
    path: "/admin/staff/{id}",
    tag: "Admin",
    summary: "Get a staff account",
    auth: ["admin"],
    permission: "staff.manage",
    params: staffIdParams,
    success: { status: 200, description: "The account.", data: staffMemberSchema },
    errors: [401, 403, 404],
  },
  {
    method: "patch",
    path: "/admin/staff/{id}",
    tag: "Admin",
    summary: "Change a staff member's role, access or permissions",
    description: [
      "Not for your own account (403 SELF_CHANGE_NOT_ALLOWED). You cannot give permissions you do not hold (403 PERMISSION_ESCALATION).",
      "At least one active account must keep `staff.manage` (409 LAST_STAFF_MANAGER). Deactivating signs the account out everywhere.",
    ].join("\n\n"),
    auth: ["admin"],
    permission: "staff.manage",
    params: staffIdParams,
    body: { schema: updateStaffBody },
    success: { status: 200, description: "Updated.", data: staffMemberSchema },
    errors: [400, 401, 403, 404, 409, 415, 422],
  },
  {
    method: "get",
    path: "/me/data-export",
    tag: "Account",
    summary: "Download a copy of my data",
    description: "Everything we hold about the signed-in customer: account, consents, applications with their answers, customer-facing history and notices. Staff notes are excluded. Audited.",
    auth: ["customer"],
    success: { status: 200, description: "A JSON file.", file: "application/json" },
    errors: [401, 429],
    rateLimit: "5 per hour per customer",
  },
  {
    method: "get",
    path: "/me/deletion-request",
    tag: "Account",
    summary: "My latest account deletion request",
    auth: ["customer"],
    success: { status: 200, description: "The latest request, or null.", data: deletionRequestSchema.nullable() },
    errors: [401],
  },
  {
    method: "post",
    path: "/me/deletion-request",
    tag: "Account",
    summary: "Ask for my account to be deleted",
    description: "Staff complete or decline the request; the customer is emailed when it is received and when it is closed. One open request at a time.",
    auth: ["customer"],
    success: { status: 201, description: "Received.", data: deletionRequestSchema },
    errors: [401, 403, 409, 429],
  },
  {
    method: "get",
    path: "/admin/privacy-requests",
    tag: "Admin",
    summary: "List customers' data requests",
    auth: ["admin"],
    permission: "privacy.manage",
    query: privacyRequestsQuery,
    success: { status: 200, description: "Requests, newest first.", data: privacyRequestSchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/privacy-requests/{id}/complete",
    tag: "Admin",
    summary: "Complete a deletion request",
    description:
      "Anonymises the account, erases drafts and their files, ends sessions and deletes notices. Closed applications are kept for the legal retention period. Refused (409 ACTIVE_APPLICATIONS) while any application is in progress. Emails the customer. Audited.",
    auth: ["admin"],
    permission: "privacy.manage",
    params: privacyRequestIdParams,
    body: { schema: completeDeletionBody },
    success: { status: 200, description: "Deleted.", data: completedDeletionSchema },
    errors: [401, 403, 404, 409, 422],
  },
  {
    method: "post",
    path: "/admin/privacy-requests/{id}/decline",
    tag: "Admin",
    summary: "Decline a deletion request",
    description: "With a reason the customer is emailed (digit runs removed), for example a legal hold. Audited.",
    auth: ["admin"],
    permission: "privacy.manage",
    params: privacyRequestIdParams,
    body: { schema: declineDeletionBody },
    success: { status: 204, description: "Declined." },
    errors: [401, 403, 404, 409, 422],
  },
  {
    method: "delete",
    path: "/admin/staff/{id}/sessions",
    tag: "Admin",
    summary: "Sign a staff member out everywhere",
    auth: ["admin"],
    permission: "staff.manage",
    params: staffIdParams,
    success: { status: 200, description: "Revoked.", data: revokedSessionsSchema },
    errors: [401, 403, 404],
  },
  {
    method: "post",
    path: "/admin/staff/{id}/password-link",
    tag: "Admin",
    summary: "Send a new set-password link",
    description: "Replaces any earlier link. Not for your own account.",
    auth: ["admin"],
    permission: "staff.manage",
    params: staffIdParams,
    success: { status: 200, description: "Sent (see `delivered`).", data: passwordLinkSchema },
    errors: [401, 403, 404],
  },
  {
    method: "get",
    path: "/admin/roles",
    tag: "Admin",
    summary: "List staff roles",
    auth: ["admin"],
    permission: "staff.manage",
    success: { status: 200, description: "Roles and their permissions.", data: z.array(roleSchema) },
    errors: [401, 403],
  },
  {
    method: "get",
    path: "/admin/users",
    tag: "Admin",
    summary: "List customer accounts",
    auth: ["admin"],
    permission: "registrations.read",
    query: customersQuery,
    success: { status: 200, description: "A page of customers.", data: customerSchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "get",
    path: "/admin/api-keys",
    tag: "Admin",
    summary: "List API clients and keys",
    auth: ["admin"],
    permission: "api_keys.manage",
    query: apiClientsQuery,
    success: { status: 200, description: "A page of clients with their (masked) keys.", data: apiClientSchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/api-keys",
    tag: "Admin",
    summary: "Issue an API key",
    description: "For an existing client (`apiClientId`) or a new one (`client`). The full key appears in this response only.",
    auth: ["admin"],
    permission: "api_keys.manage",
    body: { schema: issueKeyBody },
    success: { status: 201, description: "Issued.", data: issuedKeySchema },
    errors: [400, 401, 403, 404, 415, 422],
  },
  {
    method: "delete",
    path: "/admin/api-keys/{id}",
    tag: "Admin",
    summary: "Revoke an API key",
    auth: ["admin"],
    permission: "api_keys.manage",
    params: keyIdParams,
    success: { status: 204, description: "Revoked." },
    errors: [401, 403, 404],
  },
  {
    method: "get",
    path: "/admin/services",
    tag: "Admin",
    summary: "List all services, including inactive ones",
    auth: ["admin"],
    permission: "services.manage",
    success: { status: 200, description: "All services.", data: z.array(serviceSchema) },
    errors: [401, 403],
  },
  {
    method: "patch",
    path: "/admin/services/{slug}",
    tag: "Admin",
    summary: "Switch a service on or off, or reorder it",
    auth: ["admin"],
    permission: "services.manage",
    params: slugParams,
    body: { schema: serviceUpdateBody },
    success: { status: 200, description: "The updated service.", data: serviceSchema },
    errors: [400, 401, 403, 404, 415, 422],
  },
  {
    method: "get",
    path: "/admin/analytics",
    tag: "Admin",
    summary: "Dashboard counts",
    auth: ["admin"],
    permission: "analytics.read",
    success: { status: 200, description: "Counts by status and service, and recent submissions.", data: analyticsSchema },
    errors: [401, 403],
  },
  {
    method: "get",
    path: "/admin/audit-logs",
    tag: "Admin",
    summary: "Audit log",
    auth: ["admin"],
    permission: "audit.read",
    query: auditQuery,
    success: { status: 200, description: "A page of audit entries, newest first.", data: auditEntrySchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/notifications/read",
    tag: "Admin",
    summary: "Mark your staff notices read",
    description: "Marks the given notices read, or all of them when `ids` is left out. Only ever the signed-in staff member's own notices.",
    auth: ["admin"],
    body: { schema: markNoticesReadBody },
    success: { status: 200, description: "How many were marked read.", data: markNoticesReadResponse },
    errors: [400, 401, 415, 422],
  },
  {
    method: "get",
    path: "/registrations/{id}/messages",
    tag: "Messages",
    summary: "Read the conversation about your application",
    description:
      "Your messages and our team's replies, newest first. Pass `before` (a page's `nextCursor`) for older messages, or `after` (a response's `latestCursor`) to fetch only new ones. Signed-in customers only: partners talk to their own customers, so API keys cannot use messages.",
    auth: ["customer"],
    params: idParams,
    query: messagesQuery,
    success: { status: 200, description: "A page of messages.", data: messagePage },
    errors: [400, 401, 404, 422],
  },
  {
    method: "post",
    path: "/registrations/{id}/messages",
    tag: "Messages",
    summary: "Send a message to our team",
    description:
      "Plain text, up to 4000 characters. To attach one file (PDF, JPEG, PNG or WebP), send multipart/form-data with `file` and the same fields as text. Not for drafts (409 INVALID_STATUS). A repeated `clientKey` returns the stored message (200) instead of sending it twice.",
    auth: ["customer"],
    params: idParams,
    body: { schema: customerMessageBody },
    success: { status: 201, description: "Sent (200 when the client key was already used for this message).", data: messageView },
    errors: [400, 401, 404, 409, 413, 415, 422, 429, 502, 503],
  },
  {
    method: "post",
    path: "/registrations/{id}/messages/read",
    tag: "Messages",
    summary: "Mark the conversation read",
    auth: ["customer"],
    params: idParams,
    success: { status: 200, description: "Marked read up to now.", data: markedRead },
    errors: [401, 404],
  },
  {
    method: "get",
    path: "/message-attachments/{id}/download",
    tag: "Messages",
    summary: "Download a file sent in a conversation",
    description: "For the applicant (files on messages they can see) or staff who can open the conversation. Every link issued is audited.",
    auth: ["customer", "admin"],
    permission: "registrations.read",
    params: attachmentParams,
    success: { status: 303, description: "Redirect to a signed link valid for a few minutes." },
    errors: [400, 401, 403, 404, 429, 503],
    rateLimit: "300 links per hour per caller.",
  },
  {
    method: "get",
    path: "/admin/conversations",
    tag: "Admin",
    summary: "The staff inbox",
    description:
      "Conversations you can see: those assigned to you, or every conversation with `conversations.read_all`. Only conversations with at least one message are listed. `needs_reply` lists the longest-waiting first.",
    auth: ["admin"],
    permission: "registrations.read",
    query: inboxQuery,
    success: { status: 200, description: "A page of conversations.", data: inboxItem, list: true },
    errors: [400, 401, 403, 422],
  },
  {
    method: "get",
    path: "/admin/conversations/{id}",
    tag: "Admin",
    summary: "One conversation",
    description: "Status, whose turn it is, the assignee and the applicant's contact details. Identity numbers never appear here. 404 when you cannot see it.",
    auth: ["admin"],
    permission: "registrations.read",
    params: conversationParams,
    success: { status: 200, description: "The conversation.", data: staffConversationView },
    errors: [400, 401, 403, 404],
  },
  {
    method: "patch",
    path: "/admin/conversations/{id}",
    tag: "Admin",
    summary: "Resolve, reopen or prioritise a conversation",
    description: "A new message from the applicant reopens a resolved conversation by itself. Audited.",
    auth: ["admin"],
    permission: "conversations.reply",
    params: conversationParams,
    body: { schema: conversationUpdateBody },
    success: { status: 200, description: "Updated.", data: staffConversationView },
    errors: [400, 401, 403, 404, 415, 422],
  },
  {
    method: "get",
    path: "/admin/conversations/{id}/messages",
    tag: "Admin",
    summary: "A conversation's messages, with internal notes",
    auth: ["admin"],
    permission: "registrations.read",
    params: conversationParams,
    query: messagesQuery,
    success: { status: 200, description: "A page of messages, newest first.", data: messagePage },
    errors: [400, 401, 403, 404, 422],
  },
  {
    method: "post",
    path: "/admin/conversations/{id}/messages",
    tag: "Admin",
    summary: "Reply to the applicant, or add an internal note",
    description:
      "`internal: true` adds a note only staff can read (also needs `notes.write`). Replies reach applicants with an SME GEAR account only: partner and guest applications take notes only (409 NO_CUSTOMER_CHANNEL). The applicant gets a dashboard notice and, for the first unread reply, an email without the text. Multipart with one `file` attaches a file. Audited without the text.",
    auth: ["admin"],
    permission: "conversations.reply",
    params: conversationParams,
    body: { schema: staffMessageBody },
    success: { status: 201, description: "Sent (200 when the client key was already used for this message).", data: messageView },
    errors: [400, 401, 403, 404, 409, 413, 415, 422, 429, 502, 503],
  },
  {
    method: "post",
    path: "/admin/conversations/{id}/read",
    tag: "Admin",
    summary: "Mark a conversation read for you",
    auth: ["admin"],
    permission: "registrations.read",
    params: conversationParams,
    success: { status: 200, description: "Marked read up to now.", data: markedRead },
    errors: [401, 403, 404],
  },
  {
    method: "post",
    path: "/admin/registrations/{id}/conversation",
    tag: "Admin",
    summary: "Open an application's conversation",
    description: "Returns the conversation id, creating the conversation if the application has none, so staff can write first. Only for the assignee, or staff with `conversations.read_all` (403 otherwise).",
    auth: ["admin"],
    permission: "registrations.read",
    params: idParams,
    success: { status: 200, description: "The conversation id.", data: openConversationResponse },
    errors: [401, 403, 404],
  },
  {
    method: "get",
    path: "/admin/notification-rules",
    tag: "Admin",
    summary: "Notification rules",
    description: "Which events email applicants and the team mailbox. Applicants' in-app notices are always on and not listed.",
    auth: ["admin"],
    permission: "notifications.settings",
    success: { status: 200, description: "Every rule with its current setting.", data: notificationRuleView, list: true },
    errors: [401, 403],
  },
  {
    method: "put",
    path: "/admin/notification-rules",
    tag: "Admin",
    summary: "Change notification rules",
    description: "Turns rules on or off. Essential service emails (receipt, action needed, not approved, completed, applied on your behalf) are locked on: changing one is a 422 and nothing is saved. Audited.",
    auth: ["admin"],
    permission: "notifications.settings",
    body: { schema: notificationRulesBody },
    success: { status: 200, description: "Every rule after the change.", data: notificationRuleView, list: true },
    errors: [400, 401, 403, 415, 422],
  },
  {
    method: "get",
    path: "/admin/me/notification-preferences",
    tag: "Admin",
    summary: "Your staff notification emails",
    description: "Which of your staff notices you also want by email. In-app notices are always on.",
    auth: ["admin"],
    success: { status: 200, description: "Your choices.", data: preferenceView, list: true },
    errors: [401],
  },
  {
    method: "put",
    path: "/admin/me/notification-preferences",
    tag: "Admin",
    summary: "Change your staff notification emails",
    auth: ["admin"],
    body: { schema: preferencesBody },
    success: { status: 200, description: "Your choices after the change.", data: preferenceView, list: true },
    errors: [400, 401, 415, 422],
  },
  {
    method: "get",
    path: "/admin/events",
    tag: "Admin",
    summary: "Failed notification events",
    description: "Events whose notifications are still retrying (FAILED) or were abandoned after six attempts (DEAD). Errors are the error class only.",
    auth: ["admin"],
    permission: "notifications.manage",
    query: failedEventsQuery,
    success: { status: 200, description: "A page of failed events.", data: failedEventView, list: true },
    errors: [400, 401, 403, 422],
  },
  {
    method: "post",
    path: "/admin/events/{id}/retry",
    tag: "Admin",
    summary: "Retry a failed event",
    description: "Runs it again with a fresh set of attempts. Handlers never notify anyone twice. Audited.",
    auth: ["admin"],
    permission: "notifications.manage",
    params: eventIdParams,
    success: { status: 200, description: "Queued.", data: retriedEmailSchema },
    errors: [401, 403, 404, 409],
  },
  {
    method: "get",
    path: "/me/notifications",
    tag: "Account",
    summary: "Your notifications",
    description: "Updates about your applications and new messages, newest first. `meta.unread` is how many are unread.",
    auth: ["customer"],
    query: noticesQuery,
    success: { status: 200, description: "A page of notices.", data: noticeView, list: true },
    errors: [400, 401, 422],
  },
  {
    method: "post",
    path: "/me/notifications/read",
    tag: "Account",
    summary: "Mark your notifications read",
    description: "The given notices, or all of them when `ids` is left out. Only your own.",
    auth: ["customer"],
    body: { schema: markNoticesReadBody },
    success: { status: 200, description: "How many were marked read.", data: markNoticesReadResponse },
    errors: [400, 401, 415, 422],
  },
  {
    method: "get",
    path: "/me/notification-preferences",
    tag: "Account",
    summary: "Your optional emails",
    description: "Emails you can turn off. Updates about your applications' status are service emails and always sent.",
    auth: ["customer"],
    success: { status: 200, description: "Your choices.", data: preferenceView, list: true },
    errors: [401],
  },
  {
    method: "put",
    path: "/me/notification-preferences",
    tag: "Account",
    summary: "Change your optional emails",
    auth: ["customer"],
    body: { schema: preferencesBody },
    success: { status: 200, description: "Your choices after the change.", data: preferenceView, list: true },
    errors: [400, 401, 415, 422],
  },
  {
    method: "get",
    path: "/admin/emails",
    tag: "Admin",
    summary: "Notification emails and their delivery state",
    description: "Recipients are masked and errors are codes only. Emails that carry sign-in codes or links are never stored, so they do not appear here.",
    auth: ["admin"],
    permission: "notifications.manage",
    query: emailsQuery,
    success: { status: 200, description: "A page of outbox emails, newest first.", data: outboxEntrySchema, list: true },
    errors: [401, 403, 422],
  },
  {
    method: "get",
    path: "/admin/emails/status",
    tag: "Admin",
    summary: "Check the SMTP connection and count emails by state",
    auth: ["admin"],
    permission: "notifications.manage",
    success: { status: 200, description: "Connection check result and counts.", data: mailStatusSchema },
    errors: [401, 403],
  },
  {
    method: "post",
    path: "/admin/emails/{id}/retry",
    tag: "Admin",
    summary: "Retry a failed or abandoned email",
    auth: ["admin"],
    permission: "notifications.manage",
    params: emailIdParams,
    success: { status: 200, description: "Queued again with a fresh set of attempts.", data: retriedEmailSchema },
    errors: [401, 403, 404, 409],
  },
];

const SCHEME_FOR = { customer: "customerSession", apiClient: "apiKey", admin: "staffSession" } as const;

function security(auth: Auth): Record<string, string[]>[] {
  if (auth === "public") return [];
  return auth.map((kind) => ({ [SCHEME_FOR[kind]]: [] }));
}

function describeAccess(op: Operation): string {
  if (op.auth === "public") return "**Access:** public.";
  const who = op.auth.map((kind) =>
    kind === "apiClient"
      ? `API key${op.scope ? ` with \`${op.scope}\`` : ""}`
      : kind === "admin"
        ? `staff session${op.permission ? ` with \`${op.permission}\`` : ""}`
        : "customer session",
  );
  const lines = [`**Access:** ${who.join(", or ")}.`];
  if (op.idempotency) lines.push(`**Idempotency-Key:** ${op.idempotency}.`);
  if (op.auth.includes("apiClient")) lines.push(`**Rate limit:** per API key per minute (default 60; \`RateLimit-Remaining\` header).${op.rateLimit ? ` ${op.rateLimit}` : ""}`);
  else if (op.rateLimit) lines.push(`**Rate limit:** ${op.rateLimit}`);
  return lines.join("\n\n");
}

/** The OpenAPI 3.1 document for /api/v1, generated from the same Zod contracts the routes use. */
export function buildOpenApiDocument(serverUrl: string) {
  const registry = new OpenAPIRegistry();
  registry.registerComponent("securitySchemes", "apiKey", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "smg_live_…",
    description: "`Authorization: Bearer <API key>`. Keys in the URL are rejected. API keys never grant staff access.",
  });
  registry.registerComponent("securitySchemes", "customerSession", {
    type: "apiKey",
    in: "cookie",
    name: "smegear.customer.session-token",
    description: "Signed-in customer (browser). Mutating requests must come from the site's own origin.",
  });
  registry.registerComponent("securitySchemes", "staffSession", {
    type: "apiKey",
    in: "cookie",
    name: "smegear.admin.session-token",
    description: "Signed-in staff member, after the emailed sign-in code. Permissions apply per endpoint.",
  });
  registry.register("Error", errorEnvelope);
  for (const slug of SERVICE_SLUGS) {
    registry.registerComponent("schemas", DATA_SCHEMA_NAMES[slug]!, definitionJsonSchema(serviceDefinitions[slug]) as never);
  }

  for (const op of OPERATIONS) {
    const responses: Record<string, unknown> = {};
    if (op.success.status === 204) responses["204"] = { description: op.success.description };
    else if ("csv" in op.success) {
      responses["200"] = { description: op.success.description, content: { "text/csv": { schema: { type: "string" } } } };
    } else if ("file" in op.success) {
      responses["200"] = {
        description: op.success.description,
        headers: { "Content-Disposition": { schema: { type: "string" }, description: "attachment; filename=…" } },
        content: { [op.success.file]: { schema: { type: "object", additionalProperties: true } } },
      };
    }
    else if (op.success.status === 303) {
      responses["303"] = {
        description: op.success.description,
        headers: { Location: { schema: { type: "string", format: "uri" }, description: "The signed link." } },
      };
    } else {
      responses[String(op.success.status)] = {
        description: op.success.description,
        content: { "application/json": { schema: envelope(op.success.data, op.success.list) } },
      };
    }
    // Every write by a signed-in customer or staff member counts against the per-person write limit.
    const sessionWrite = op.method !== "get" && op.auth !== "public" && (op.auth.includes("customer") || op.auth.includes("admin"));
    const statuses = [...new Set([...op.errors, ...(sessionWrite ? [429] : [])])].sort((a, b) => a - b);
    for (const status of statuses) {
      responses[String(status)] = {
        description: ERROR_DESCRIPTIONS[status],
        content: { "application/json": { schema: errorEnvelope } },
      };
    }
    responses["500"] = { description: "Unexpected server error.", content: { "application/json": { schema: errorEnvelope } } };

    registry.registerPath({
      method: op.method,
      path: op.path,
      tags: [op.tag],
      summary: op.summary,
      description: [op.description, describeAccess(op)].filter(Boolean).join("\n\n"),
      security: security(op.auth),
      ...(op.scope ? { "x-required-scope": op.scope } : {}),
      ...(op.permission ? { "x-required-permission": op.permission } : {}),
      request: {
        ...(op.params ? { params: op.params } : {}),
        ...(op.query ? { query: op.query } : {}),
        ...(op.idempotency
          ? {
              headers: z.object({
                "Idempotency-Key": z
                  .string()
                  .min(8)
                  .max(255)
                  .optional()
                  .meta({ description: `Unique per request you mean once (${op.idempotency}). Replays return the first response for 24 hours.` }),
              }),
            }
          : {}),
        ...(op.body
          ? {
              body: {
                required: true,
                content: {
                  [op.body.multipart ? "multipart/form-data" : "application/json"]: {
                    schema: op.body.schema,
                    ...(op.body.examples ? { examples: op.body.examples } : {}),
                  },
                },
              },
            }
          : {}),
      },
      responses: responses as never,
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "SME GEAR API",
      version: "1.0.0",
      description: [
        "Business registration services for Nigeria: CAC business names and companies, incorporated trustees, SCUML, trademarks, NAFDAC and export licences.",
        "Every response uses the envelope `{ success, message, data, meta?, errors?, requestId }`. Errors carry a stable `code`.",
        "Typical API client flow: upload each document (POST /uploads), then POST /registrations with `submit: true`, the answers and an Idempotency-Key.",
        "Idempotency-Key is required on POST /registrations for API clients and optional on POST /registrations/{id}/submit. Uploads do not take one: a retried upload stores a second copy, and unused copies expire on their own.",
        "Keep each uploaded file under 4 MB when the site is hosted on Vercel, which caps request bodies at about 4.5 MB.",
      ].join("\n\n"),
    },
    servers: [{ url: `${serverUrl}/api/v1` }],
    tags: [
      { name: "Registrations" },
      { name: "Drafts" },
      { name: "Documents" },
      { name: "Services" },
      { name: "Messages", description: "Conversations between applicants with an SME GEAR account and our team. Customer sessions only." },
      { name: "Account", description: "The signed-in customer's own account and data rights. Customer sessions only." },
      { name: "Admin", description: "Staff sessions only. API keys are refused." },
      { name: "System" },
    ],
  });
}
