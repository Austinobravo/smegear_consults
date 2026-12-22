import type { ServiceSlug } from "./catalogue";

/**
 * What SME GEAR delivers when a registration is completed: the number the
 * agency assigns, and the documents staff attach for the applicant (and the
 * partner who applied for them) to download. Document types are stable API
 * values; partners identify the final documents by them, e.g. `cac_certificate`.
 */

export type IssuedDocumentType = { type: string; label: string };

export type IssuedOutputs = {
  /** What the agency calls the number, e.g. "BN number". */
  numberLabel: string;
  /** A format example shown to staff. */
  numberExample: string;
  documents: readonly IssuedDocumentType[];
};

const OTHER: IssuedDocumentType = { type: "other_document", label: "Other issued document" };
const STATUS_REPORT: IssuedDocumentType = { type: "status_report", label: "Status report" };

export const ISSUED_OUTPUTS: Record<ServiceSlug, IssuedOutputs> = {
  "cac-business-name": {
    numberLabel: "BN number",
    numberExample: "BN1234567",
    documents: [{ type: "cac_certificate", label: "CAC certificate of registration" }, STATUS_REPORT, OTHER],
  },
  "cac-company": {
    numberLabel: "RC number",
    numberExample: "RC1234567",
    documents: [
      { type: "cac_certificate", label: "Certificate of incorporation" },
      STATUS_REPORT,
      { type: "memorandum_and_articles", label: "Memorandum and articles of association" },
      OTHER,
    ],
  },
  "ngo-church-mosque-association": {
    numberLabel: "IT number",
    numberExample: "IT123456",
    documents: [
      { type: "cac_certificate", label: "Certificate of incorporation (trustees)" },
      { type: "constitution", label: "Constitution (certified true copy)" },
      OTHER,
    ],
  },
  scuml: {
    numberLabel: "SCUML registration number",
    numberExample: "SC123456789",
    documents: [{ type: "scuml_certificate", label: "SCUML certificate" }, OTHER],
  },
  trademark: {
    numberLabel: "Trademark application number",
    numberExample: "NG/TM/O/2026/12345",
    documents: [
      { type: "trademark_acknowledgement", label: "Acknowledgement / acceptance letter" },
      { type: "trademark_certificate", label: "Certificate of registration" },
      OTHER,
    ],
  },
  nafdac: {
    numberLabel: "NAFDAC registration number",
    numberExample: "A1-1234",
    documents: [{ type: "nafdac_certificate", label: "NAFDAC certificate of registration" }, OTHER],
  },
  "export-license": {
    numberLabel: "NEPC registration number",
    numberExample: "NEPC/12345",
    documents: [{ type: "export_certificate", label: "Exporter's registration certificate" }, OTHER],
  },
  "tin-registration": {
    numberLabel: "TIN",
    numberExample: "12345678-0001",
    documents: [{ type: "tin_certificate", label: "TIN certificate or confirmation" }, OTHER],
  },
};

export function issuedDocumentLabel(slug: ServiceSlug, type: string): string {
  return ISSUED_OUTPUTS[slug].documents.find((d) => d.type === type)?.label ?? type.replace(/_/g, " ");
}

export const isIssuedDocumentType = (slug: ServiceSlug, type: string) => ISSUED_OUTPUTS[slug].documents.some((d) => d.type === type);

/** Agencies' numbers: letters, digits and / - . and spaces; stored upper-case without surrounding space. */
export const REGISTRATION_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ./-]{1,39}$/;

export function normalizeRegistrationNumber(value: string): string | null {
  const trimmed = value.trim().replace(/\s+/g, " ");
  return REGISTRATION_NUMBER_PATTERN.test(trimmed) ? trimmed.toUpperCase() : null;
}

/** Statuses in which staff may attach or withdraw issued documents and record the number. */
export const ISSUING_STATUSES = ["APPROVED", "COMPLETED"] as const;
