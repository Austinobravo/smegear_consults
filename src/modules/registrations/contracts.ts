/**
 * Request and response contracts of the registrations API. Routes validate
 * with the request schemas; the OpenAPI document is generated from all of
 * them; integration tests parse real responses with the response schemas, so
 * the documentation cannot drift from what the API returns.
 */

import { z } from "@/lib/zod";

import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { PRIVACY_POLICY_VERSION } from "@/modules/authentication/policy";
import { SERVICE_SLUGS } from "@/registration-engine/catalogue";
import { APPLICATION_STATUSES } from "@/registration-engine/status";

import { STAFF_TARGET_STATUSES } from "./staff-statuses";

const SORT_FIELDS = ["createdAt", "updatedAt", "submittedAt", "reference"] as const;

export const formData = z
  .record(z.string(), z.unknown())
  .meta({
    description:
      "Answers keyed by the service definition's field keys (see GET /services/{slug} and the per-service schemas). Files are referenced by upload id.",
  });

const version = z.number().int().min(0).meta({ description: "The application version you last saw (optimistic concurrency)." });

export const createRegistrationBody = z
  .strictObject({
    serviceSlug: z.enum(SERVICE_SLUGS),
    data: formData.optional(),
    submit: z
      .boolean()
      .default(false)
      .meta({ description: "Submit immediately. If the answers are invalid, nothing is created and 422 lists the problems." }),
    externalReference: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_\-.:/]+$/, "Use letters, digits and - _ . : / only.")
      .optional()
      .meta({ description: "API clients only: your own identifier, unique per client." }),
    applicant: z
      .strictObject({
        fullName: z.string().trim().min(2).max(160),
        email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
        phone: z.string().trim().max(30).optional(),
      })
      .optional()
      .meta({ description: "API clients only (required for them): the person applying, who needs no SME GEAR account." }),
    consent: z
      .strictObject({
        accepted: z.literal(true),
        policyVersion: z.literal(PRIVACY_POLICY_VERSION),
      })
      .meta({ description: `Confirmation that the applicant accepted privacy policy version ${PRIVACY_POLICY_VERSION}.` }),
  })
  .meta({ id: "CreateRegistrationRequest" });

export const saveDraftBody = z.strictObject({ version, data: formData }).meta({ id: "SaveDraftRequest" });
export const submitBody = z
  .strictObject({ version, data: formData.optional().meta({ description: "Optional final answers; the saved draft is used when omitted." }) })
  .meta({ id: "SubmitRequest" });
export const cancelBody = z.strictObject({ version, reason: z.string().trim().max(500).optional() }).meta({ id: "CancelRequest" });
export const staffUpdateBody = z
  .strictObject({
    version,
    status: z.enum(STAFF_TARGET_STATUSES),
    reason: z.string().trim().max(1000).optional().meta({ description: "Shown to the applicant." }),
    internalNote: z.string().trim().max(2000).optional().meta({ description: "Staff only; never shown to the applicant." }),
    corrections: z
      .array(
        z.strictObject({
          kind: z.enum(["FIELD", "DOCUMENT"]),
          target: z.string().trim().min(1).max(120),
          note: z.string().trim().max(500).optional(),
        }),
      )
      .max(50)
      .optional()
      .meta({ description: "With ACTION_REQUIRED: the fields (by path) and document types to correct. `reason` is required then." }),
    registrationNumber: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .optional()
      .meta({ description: "Required with COMPLETED: the number the agency assigned (BN, RC, IT, …).", example: "BN1234567" }),
  })
  .meta({ id: "StaffUpdateRequest" });

const statusList = z
  .union([z.enum(APPLICATION_STATUSES), z.array(z.enum(APPLICATION_STATUSES))])
  .transform((value) => (Array.isArray(value) ? value : [value]))
  .optional()
  .meta({ description: "Filter by status; repeat the parameter for several." });

export const listQuery = z.strictObject({
  ...paginationQuery,
  sort: sortQuery(SORT_FIELDS, "createdAt"),
  status: statusList,
  service: z.enum(SERVICE_SLUGS).optional(),
  q: z.string().trim().max(100).optional().meta({ description: "Searches the reference and external reference." }),
  createdFrom: z.iso.date().optional().meta({ description: "Created on or after this date (YYYY-MM-DD)." }),
  createdTo: z.iso.date().optional().meta({ description: "Created before this date (YYYY-MM-DD)." }),
});

export const idParams = z.object({ id: z.uuid().meta({ description: "Application id." }) });
export const issuedDocumentParams = idParams.extend({ documentId: z.uuid().meta({ description: "Issued document id." }) });
export const formFileParams = idParams.extend({ uploadId: z.uuid().meta({ description: "Upload id, as it appears in the answers." }) });

/** `source=issued` lists only what SME GEAR delivered on completion. */
export const documentsQuery = z.strictObject({
  source: z.enum(["applicant", "issued"]).optional().meta({ description: "Only the applicant's documents, or only those SME GEAR issued." }),
});

export const registrationNumberBody = z
  .strictObject({
    registrationNumber: z.string().trim().min(2).max(40).meta({ description: "As the agency wrote it, e.g. BN1234567 or RC1234567.", example: "BN1234567" }),
  })
  .meta({ id: "RegistrationNumberRequest" });

// ─── Responses ───────────────────────────────────────────────────────────────

const timestamp = z.iso.datetime();
const nullableTimestamp = timestamp.nullable();

export const applicationSummary = z
  .strictObject({
    id: z.uuid(),
    reference: z.string().meta({ example: "SMG-COY-2612-7KQ4M9" }),
    service: z.strictObject({ slug: z.enum(SERVICE_SLUGS), name: z.string() }),
    status: z.enum(APPLICATION_STATUSES),
    statusLabel: z.string(),
    version: z.number().int(),
    externalReference: z.string().nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
    submittedAt: nullableTimestamp,
    decidedAt: nullableTimestamp,
    completedAt: nullableTimestamp,
    registrationNumber: z
      .string()
      .nullable()
      .meta({ description: "The number the agency assigned (BN, RC, IT, …). Set when the registration is completed.", example: "BN1234567" }),
  })
  .meta({ id: "ApplicationSummary" });

export const correctionRequestSchema = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(["OPEN", "RESOLVED", "CANCELLED"]),
    message: z.string(),
    createdAt: timestamp,
    resolvedAt: nullableTimestamp,
    items: z.array(
      z.strictObject({
        kind: z.enum(["FIELD", "DOCUMENT"]),
        target: z.string().meta({ description: "Field path (e.g. directors.1.nin) or document type." }),
        label: z.string(),
        note: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: "CorrectionRequest" });

const masked = z.string().nullable().meta({ description: "Only the last characters are shown, e.g. •••••••8901." });

export const applicationDetail = applicationSummary
  .extend({
    applicant: z
      .strictObject({
        kind: z.enum(["customer", "guest", "on_behalf"]),
        fullName: z.string(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
      })
      .nullable(),
    business: z
      .strictObject({
        organizationName: z.string().nullable(),
        rcNumber: z.string().nullable(),
        tin: masked,
        natureOfBusiness: z.string().nullable(),
        objectives: z.string().nullable(),
        functionalEmail: z.string().nullable(),
        trademarkName: z.string().nullable(),
        companyPhone: z.string().nullable(),
        companyEmail: z.string().nullable(),
        proposedNames: z.array(z.strictObject({ rank: z.number().int(), name: z.string() })),
      })
      .nullable(),
    bankAccount: z.strictObject({ bankName: z.string(), accountName: z.string(), accountNumber: masked }).nullable(),
    addresses: z.array(
      z.strictObject({
        id: z.uuid(),
        kind: z.enum(["BUSINESS", "OFFICE", "COMPANY", "FACTORY", "RESIDENTIAL", "CONTACT"]),
        houseNumber: z.string().nullable(),
        streetName: z.string().nullable(),
        city: z.string().nullable(),
        lga: z.string().nullable(),
        state: z.string().nullable(),
        country: z.string(),
        freeform: z.string().nullable(),
      }),
    ),
    persons: z.array(
      z.strictObject({
        id: z.uuid(),
        position: z.number().int(),
        roles: z.array(z.string()).meta({ description: "e.g. director, shareholder, witness, proprietor, signatory, trustee:chairman." }),
        surname: z.string().nullable(),
        firstName: z.string().nullable(),
        otherName: z.string().nullable(),
        fullName: z.string().nullable(),
        gender: z.enum(["MALE", "FEMALE"]).nullable(),
        nationality: z.string().nullable(),
        birthYear: z.number().int().nullable().meta({ description: "Dates of birth are not returned in full." }),
        nin: masked,
        bvn: masked,
        idNumber: masked,
        phone: z.string().nullable(),
        email: z.string().nullable(),
        residentialAddressId: z.uuid().nullable(),
        sharesAllotted: z.number().int().nullable(),
      }),
    ),
    products: z.array(
      z.strictObject({
        id: z.uuid(),
        position: z.number().int(),
        name: z.string(),
        manufacturerName: z.string().nullable(),
        factoryAddressId: z.uuid().nullable(),
        netContent: z.string().nullable(),
        batchNumber: z.string().nullable(),
        directionsForUse: z.string().nullable(),
        manufacturingDate: z.iso.date().nullable(),
        bestBeforeDate: z.iso.date().nullable(),
        nafdacNumber: z.string().nullable(),
        storageConditions: z.string().nullable(),
        wasteDisposalInfo: z.string().nullable(),
        ingredients: z.array(z.strictObject({ position: z.number().int(), name: z.string(), proportion: z.number().nullable() })),
      }),
    ),
    answers: z.record(z.string(), z.string()).meta({ description: "Choices with no column of their own, e.g. hasLogo." }),
    corrections: z
      .array(correctionRequestSchema)
      .meta({ description: "Correction requests from staff, newest first. An OPEN one means the applicant should edit the draft and submit again." }),
  })
  .meta({ id: "ApplicationDetail" });

export const registrationDocument = z
  .strictObject({
    id: z.uuid(),
    documentType: z.string().meta({ description: "For applicant documents, a type from the service form; for issued documents, e.g. cac_certificate or status_report." }),
    source: z
      .enum(["applicant", "issued"])
      .meta({ description: "`applicant`: sent with the application. `issued`: the result SME GEAR delivers on completion (certificates, status report)." }),
    filename: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    personId: z.uuid().nullable(),
    productId: z.uuid().nullable(),
    reviewStatus: z.enum(["PENDING", "ACCEPTED", "REJECTED"]),
    reviewNote: z.string().nullable(),
    createdAt: timestamp,
    downloadUrl: z.url().meta({
      description:
        "Full URL. Call it with your API key: it answers 303 with a link to the file, valid for a few minutes. Follow the redirect (the file link needs no key) and store the file, not the link.",
      example: "https://www.smegear.com/api/v1/documents/0194f3a2-7c1e-7d4b-9a6f-000000000001/download",
    }),
  })
  .meta({ id: "RegistrationDocument" });

export const historyEntry = z
  .strictObject({
    id: z.uuid(),
    fromStatus: z.enum(APPLICATION_STATUSES).nullable(),
    toStatus: z.enum(APPLICATION_STATUSES),
    reason: z.string().nullable(),
    changedBy: z.enum(["staff", "customer", "api_client", "system"]),
    createdAt: timestamp,
    internalNote: z.string().nullable().optional().meta({ description: "Staff only." }),
  })
  .meta({ id: "HistoryEntry" });

export const progressSchema = z
  .strictObject({
    completed: z.number().int(),
    total: z.number().int(),
    percent: z.number().int(),
    steps: z.array(z.strictObject({ key: z.string(), title: z.string(), completed: z.number().int(), total: z.number().int() })),
  })
  .meta({ id: "FormProgress" });

export const draftView = z
  .strictObject({
    applicationId: z.uuid(),
    reference: z.string(),
    serviceSlug: z.enum(SERVICE_SLUGS),
    status: z.enum(APPLICATION_STATUSES),
    version: z.number().int(),
    savedAt: nullableTimestamp,
    data: formData,
    progress: progressSchema,
  })
  .meta({ id: "Draft" });

export const draftSaved = z
  .strictObject({ version: z.number().int(), savedAt: timestamp, progress: progressSchema })
  .meta({ id: "DraftSaved" });

export const versionResult = z.strictObject({ version: z.number().int(), status: z.enum(APPLICATION_STATUSES) }).meta({ id: "VersionResult" });

// ─── Staff workspace ─────────────────────────────────────────────────────────

const person = z.strictObject({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(30).optional(),
});

export const staffCreateBody = z
  .strictObject({
    serviceSlug: z.enum(SERVICE_SLUGS),
    customerId: z.uuid().optional().meta({ description: "The customer account this application is for." }),
    applicant: person.optional().meta({ description: "Someone without an account. Send this or customerId." }),
    data: formData.optional(),
    submit: z.boolean().default(false).meta({ description: "Submit immediately. Validation is the same as for applicants." }),
    consent: z
      .strictObject({ accepted: z.literal(true), policyVersion: z.literal(PRIVACY_POLICY_VERSION) })
      .meta({ description: "Confirms the applicant accepted the privacy policy and asked us to apply for them." }),
  })
  .refine((v) => Boolean(v.customerId) !== Boolean(v.applicant), { path: ["customerId"], message: "Send either customerId or applicant." })
  .meta({ id: "StaffCreateRegistrationRequest" });

/** Whose move it is on an application (see src/modules/events/waiting-on.ts). */
export const WAITING_ON = ["NONE", "STAFF", "CUSTOMER", "AUTHORITY"] as const;

export const staffApplicationSummary = applicationSummary
  .extend({
    applicant: z.strictObject({ fullName: z.string(), email: z.string() }).nullable(),
    businessName: z.string().nullable(),
    channel: z.enum(["customer", "partner", "staff"]).meta({ description: "Who started it: the customer, an API partner, or staff." }),
    assignee: z.strictObject({ id: z.uuid(), fullName: z.string() }).nullable().meta({ description: "The staff member responsible; null when unassigned." }),
    waitingOn: z.enum(WAITING_ON).meta({ description: "Whose move it is: STAFF, CUSTOMER, AUTHORITY (an agency) or NONE." }),
  })
  .meta({ id: "StaffApplicationSummary" });

export const APPLICATION_CHANNELS = ["customer", "partner", "staff"] as const;
export type ApplicationChannel = (typeof APPLICATION_CHANNELS)[number];

/** Staff lists also filter by who started the application, and by API partner. */
export const staffListQuery = listQuery.extend({
  channel: z.enum(APPLICATION_CHANNELS).optional().meta({ description: "Who started it: the customer, an API partner, or staff." }),
  partner: z.uuid("Invalid partner id.").optional().meta({ description: "Only applications created by this API partner (an API client id)." }),
  assignee: z
    .union([z.literal("me"), z.literal("unassigned"), z.uuid("Invalid staff id.")])
    .optional()
    .meta({ description: "`me`, `unassigned`, or a staff member's id." }),
  waitingOn: z.enum(WAITING_ON).optional().meta({ description: "Only applications waiting on STAFF, CUSTOMER, AUTHORITY or NONE." }),
});

/** Turns the `assignee` filter into the column value it matches (undefined: no filter). */
export function assigneeFilter(value: string | undefined, viewerAdminId: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === "me") return viewerAdminId;
  if (value === "unassigned") return null;
  return value;
}

export const exportQuery = staffListQuery.omit({ page: true, pageSize: true });

export const noteBody = z.strictObject({ body: z.string().trim().min(1).max(4000) }).meta({ id: "NoteRequest" });
export const noteSchema = z
  .strictObject({ id: z.uuid(), body: z.string(), author: z.string().nullable(), createdAt: z.iso.datetime() })
  .meta({ id: "InternalNote" });

export const answersView = z
  .strictObject({
    values: formData,
    source: z.enum(["submitted", "draft", "none"]).meta({ description: "The submitted answers, or the draft while one is open." }),
    status: z.enum(APPLICATION_STATUSES),
    version: z.number().int(),
  })
  .meta({ id: "StaffAnswers", description: "Identity numbers are masked to their last four characters." });

export const revealedAnswersView = z
  .strictObject({
    values: formData.meta({ description: "The answers in full, identity and bank numbers included." }),
    sensitive: z
      .array(
        z.strictObject({
          path: z.string().meta({ example: "proprietors.0.nin" }),
          label: z.string().meta({ example: "Proprietor 1 › NIN (National Identification Number)" }),
          value: z.string(),
        }),
      )
      .meta({ description: "Each answered sensitive field, for copying into an agency's portal." }),
    source: z.enum(["submitted", "draft", "none"]),
  })
  .meta({ id: "RevealedAnswers" });

export const amendBody = z.strictObject({ version, data: formData }).meta({ id: "AmendAnswersRequest" });
export const amendResult = z
  .strictObject({ version: z.number().int(), changed: z.array(z.string()).meta({ description: "Paths of the answers that changed." }) })
  .meta({ id: "AmendAnswersResult" });

export const documentReviewBody = z
  .strictObject({
    status: z.enum(["ACCEPTED", "REJECTED", "PENDING"]),
    note: z.string().trim().max(1000).optional().meta({ description: "Staff only. To tell the applicant, request a correction." }),
  })
  .meta({ id: "DocumentReviewRequest" });
export const reviewedDocumentSchema = z
  .strictObject({
    id: z.uuid(),
    applicationId: z.uuid(),
    reviewStatus: z.enum(["ACCEPTED", "REJECTED", "PENDING"]),
    reviewNote: z.string().nullable(),
    reviewedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "ReviewedDocument" });
export const documentIdParam = z.object({ id: z.uuid().meta({ description: "Document id." }) });
