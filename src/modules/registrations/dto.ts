import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { fieldContext, getCipher } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";
import { documentLabel, fieldLabel } from "@/registration-engine/labels";
import { STATUS_META } from "@/registration-engine/status";

/**
 * Response shapes for applications. Prisma rows are never returned directly:
 * identity numbers, tax and bank numbers are shown only as their last four
 * characters, dates of birth only as the year, and staff-only notes only to staff.
 */

export function mask(value: string | null | undefined, visible = 4): string | null {
  if (!value) return null;
  return `${"•".repeat(Math.max(0, value.length - visible))}${value.slice(-visible)}`;
}

function decryptMasked(table: string, column: string, rowId: string, envelope: string | null, visible = 4) {
  if (!envelope) return null;
  return mask(getCipher().decrypt(envelope, fieldContext(table, column, rowId)), visible);
}

function birthYear(personId: string, envelope: string | null): number | null {
  if (!envelope) return null;
  return Number(getCipher().decrypt(envelope, fieldContext("persons", "date_of_birth", personId)).slice(0, 4));
}

export const summarySelect = {
  id: true,
  reference: true,
  status: true,
  version: true,
  externalReference: true,
  createdAt: true,
  updatedAt: true,
  submittedAt: true,
  decidedAt: true,
  completedAt: true,
  registrationNumber: true,
  service: { select: { slug: true, name: true } },
} satisfies Prisma.RegistrationApplicationSelect;

type SummaryRow = Prisma.RegistrationApplicationGetPayload<{ select: typeof summarySelect }>;

export function toSummary(row: SummaryRow) {
  return {
    id: row.id,
    reference: row.reference,
    service: { slug: row.service.slug, name: row.service.name },
    status: row.status,
    statusLabel: STATUS_META[row.status].label,
    version: row.version,
    externalReference: row.externalReference,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    registrationNumber: row.registrationNumber,
  };
}

export type ApplicationSummary = ReturnType<typeof toSummary>;

export const staffSummarySelect = {
  ...summarySelect,
  apiClientId: true,
  createdByAdminId: true,
  applicant: { select: { fullName: true, email: true } },
  guestApplicant: { select: { fullName: true, email: true } },
  businessDetail: { select: { organizationName: true, trademarkName: true } },
  assignedAdmin: { select: { id: true, fullName: true } },
  waitingOn: true,
} satisfies Prisma.RegistrationApplicationSelect;

type StaffSummaryRow = Prisma.RegistrationApplicationGetPayload<{ select: typeof staffSummarySelect }>;

/** A list row for staff: the summary plus who applied, how, and for which business. */
export function toStaffSummary(row: StaffSummaryRow) {
  const person = row.applicant ?? row.guestApplicant;
  return {
    ...toSummary(row),
    applicant: person ? { fullName: person.fullName, email: person.email } : null,
    businessName: row.businessDetail?.organizationName ?? row.businessDetail?.trademarkName ?? null,
    channel: row.createdByAdminId ? ("staff" as const) : row.apiClientId ? ("partner" as const) : ("customer" as const),
    assignee: row.assignedAdmin ? { id: row.assignedAdmin.id, fullName: row.assignedAdmin.fullName } : null,
    waitingOn: row.waitingOn,
  };
}

export type StaffApplicationSummary = ReturnType<typeof toStaffSummary>;

export const detailSelect = {
  ...summarySelect,
  applicant: { select: { fullName: true, email: true } },
  guestApplicant: { select: { fullName: true, email: true, phone: true } },
  onBehalfOfName: true,
  onBehalfOfEmail: true,
  businessDetail: { include: { proposedNames: { orderBy: { rank: "asc" } } } },
  bankAccount: true,
  addresses: { orderBy: { createdAt: "asc" } },
  persons: {
    orderBy: { position: "asc" },
    include: { trustee: true, director: true, shareholder: true, witness: true },
  },
  products: { orderBy: { position: "asc" }, include: { ingredients: { orderBy: { position: "asc" } } } },
  responses: { where: { isEncrypted: false }, orderBy: { fieldKey: "asc" } },
  correctionRequests: {
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      message: true,
      status: true,
      createdAt: true,
      resolvedAt: true,
      items: { orderBy: { createdAt: "asc" }, select: { kind: true, target: true, note: true } },
    },
  },
} satisfies Prisma.RegistrationApplicationSelect;

type DetailRow = Prisma.RegistrationApplicationGetPayload<{ select: typeof detailSelect }>;

const isoDate = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

function personRoles(person: DetailRow["persons"][number]): string[] {
  const roles: string[] = [];
  if (person.partyRole) roles.push(person.partyRole.toLowerCase());
  if (person.director) roles.push("director");
  if (person.shareholder) roles.push("shareholder");
  if (person.witness) roles.push("witness");
  if (person.trustee) roles.push(`trustee:${person.trustee.role.toLowerCase()}`);
  return roles;
}

export function toDetail(row: DetailRow) {
  const business = row.businessDetail;
  return {
    ...toSummary(row),
    // An account comes first: staff-filed applications move into the applicant's account once
    // they confirm the same email, and the phone staff took down is still worth showing.
    applicant: row.applicant
      ? { kind: "customer" as const, fullName: row.applicant.fullName, email: row.applicant.email, phone: row.guestApplicant?.phone ?? null }
      : row.guestApplicant
        ? { kind: "guest" as const, ...row.guestApplicant }
        : row.onBehalfOfName
          ? { kind: "on_behalf" as const, fullName: row.onBehalfOfName, email: row.onBehalfOfEmail, phone: null }
          : null,
    business: business
      ? {
          organizationName: business.organizationName,
          rcNumber: business.rcNumber,
          tin: decryptMasked("business_details", "tin", business.id, business.tin),
          natureOfBusiness: business.natureOfBusiness,
          objectives: business.objectives,
          functionalEmail: business.functionalEmail,
          trademarkName: business.trademarkName,
          companyPhone: business.companyPhone,
          companyEmail: business.companyEmail,
          proposedNames: business.proposedNames.map((n) => ({ rank: n.rank, name: n.name })),
        }
      : null,
    bankAccount: row.bankAccount
      ? {
          bankName: row.bankAccount.bankName,
          accountName: row.bankAccount.accountName,
          accountNumber: `••••••${row.bankAccount.accountNumberLast4}`,
        }
      : null,
    addresses: row.addresses.map((a) => ({
      id: a.id,
      kind: a.kind,
      houseNumber: a.houseNumber,
      streetName: a.streetName,
      city: a.city,
      lga: a.lga,
      state: a.state,
      country: a.country,
      freeform: a.freeform,
    })),
    persons: row.persons.map((p) => ({
      id: p.id,
      position: p.position,
      roles: personRoles(p),
      surname: p.surname,
      firstName: p.firstName,
      otherName: p.otherName,
      fullName: p.fullName,
      gender: p.gender,
      nationality: p.nationality,
      birthYear: birthYear(p.id, p.dateOfBirth),
      nin: decryptMasked("persons", "nin", p.id, p.nin),
      bvn: decryptMasked("persons", "bvn", p.id, p.bvn),
      idNumber: decryptMasked("persons", "id_number", p.id, p.idNumber, 3),
      phone: p.phone,
      email: p.email,
      residentialAddressId: p.residentialAddressId,
      sharesAllotted: p.shareholder?.sharesAllotted ?? null,
    })),
    products: row.products.map((p) => ({
      id: p.id,
      position: p.position,
      name: p.name,
      manufacturerName: p.manufacturerName,
      factoryAddressId: p.factoryAddressId,
      netContent: p.netContent,
      batchNumber: p.batchNumber,
      directionsForUse: p.directionsForUse,
      manufacturingDate: isoDate(p.manufacturingDate),
      bestBeforeDate: isoDate(p.bestBeforeDate),
      nafdacNumber: p.nafdacNumber,
      storageConditions: p.storageConditions,
      wasteDisposalInfo: p.wasteDisposalInfo,
      ingredients: p.ingredients.map((i) => ({
        position: i.position,
        name: i.name,
        proportion: i.proportion === null ? null : Number(i.proportion),
      })),
    })),
    answers: Object.fromEntries(row.responses.map((r) => [r.fieldKey, r.value])),
    corrections: row.correctionRequests.map((request) => {
      const definition = getServiceDefinition(row.service.slug as ServiceSlug);
      return {
        id: request.id,
        status: request.status,
        message: request.message,
        createdAt: request.createdAt.toISOString(),
        resolvedAt: request.resolvedAt?.toISOString() ?? null,
        items: request.items.map((item) => ({
          kind: item.kind,
          target: item.target,
          label: item.kind === "DOCUMENT" ? documentLabel(definition, item.target) : fieldLabel(definition, item.target),
          note: item.note,
        })),
      };
    }),
  };
}

export type ApplicationDetail = ReturnType<typeof toDetail>;

export const documentSelect = {
  id: true,
  documentType: true,
  source: true,
  personId: true,
  productId: true,
  reviewStatus: true,
  reviewNote: true,
  createdAt: true,
  upload: { select: { originalFilename: true, detectedMime: true, bytes: true } },
} satisfies Prisma.RegistrationDocumentSelect;

type DocumentRow = Prisma.RegistrationDocumentGetPayload<{ select: typeof documentSelect }>;

/** The site-relative download path, for links in our own pages (same host as the page, so the session cookie applies). */
export const documentDownloadPath = (documentId: string) => `/api/v1/documents/${documentId}/download`;

export function toDocument(row: DocumentRow) {
  return {
    id: row.id,
    documentType: row.documentType,
    source: row.source === "ISSUED" ? ("issued" as const) : ("applicant" as const),
    filename: row.upload.originalFilename,
    mime: row.upload.detectedMime,
    bytes: row.upload.bytes,
    personId: row.personId,
    productId: row.productId,
    reviewStatus: row.reviewStatus,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt.toISOString(),
    // Absolute, so API clients use it as given; each environment builds it from its own APP_BASE_URL.
    downloadUrl: new URL(documentDownloadPath(row.id), getEnv().APP_BASE_URL).toString(),
  };
}

export const historySelect = {
  id: true,
  fromStatus: true,
  toStatus: true,
  reason: true,
  internalNote: true,
  createdAt: true,
  changedByUserId: true,
  changedByAdminId: true,
  changedByApiClientId: true,
} satisfies Prisma.RegistrationStatusHistorySelect;

type HistoryRow = Prisma.RegistrationStatusHistoryGetPayload<{ select: typeof historySelect }>;

/** A status change; the internal note is included for staff only. */
export function toHistory(row: HistoryRow, { staff }: { staff: boolean }) {
  return {
    id: row.id,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    reason: row.reason,
    changedBy: row.changedByAdminId
      ? ("staff" as const)
      : row.changedByUserId
        ? ("customer" as const)
        : row.changedByApiClientId
          ? ("api_client" as const)
          : ("system" as const),
    createdAt: row.createdAt.toISOString(),
    ...(staff ? { internalNote: row.internalNote } : {}),
  };
}
