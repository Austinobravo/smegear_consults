import { missingRequired, pruneHidden } from "@/registration-engine/conditions";
import type { ServiceSlug } from "@/registration-engine/catalogue";
import { getServiceDefinition } from "@/registration-engine/definitions";
import type { FormValue, FormValues } from "@/registration-engine/types";

import { type SubmissionData, submissionSchemas } from "./schemas";

export type FieldIssue = { path: string; message: string };

const DRAFT_LIMITS = { depth: 6, keys: 200, items: 100, stringLength: 10_000 } as const;

/** Largest draft accepted, as serialised JSON. */
export const MAX_DRAFT_BYTES = 256 * 1024;

function isFormValue(value: unknown, depth: number): value is FormValue {
  if (typeof value === "string") return value.length <= DRAFT_LIMITS.stringLength;
  if (typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (depth > DRAFT_LIMITS.depth) return false;
  if (Array.isArray(value)) {
    return value.length <= DRAFT_LIMITS.items && value.every((item) => isFormValue(item, depth + 1));
  }
  return isFormValues(value, depth + 1);
}

function isFormValues(value: unknown, depth = 0): value is FormValues {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  const entries = Object.entries(value);
  return entries.length <= DRAFT_LIMITS.keys && entries.every(([, v]) => v === null || isFormValue(v, depth));
}

/**
 * Lenient check for a draft: any partial answers of sane shape and size, with
 * answers to hidden or unknown questions dropped. Nothing is required yet.
 */
export function cleanDraft(
  slug: ServiceSlug,
  raw: unknown,
): { ok: true; values: FormValues } | { ok: false; reason: "invalid_draft" | "too_large" } {
  if (!isFormValues(raw)) return { ok: false, reason: "invalid_draft" };
  const values = pruneHidden(getServiceDefinition(slug), raw);
  if (Buffer.byteLength(JSON.stringify(values), "utf8") > MAX_DRAFT_BYTES) return { ok: false, reason: "too_large" };
  return { ok: true, values };
}

/**
 * Full validation for submission: hidden answers are dropped, every visible
 * required field must be present, then the service's strict schema decides.
 */
export function validateSubmission<S extends ServiceSlug>(
  slug: S,
  raw: unknown,
): { ok: true; data: SubmissionData<S> } | { ok: false; issues: FieldIssue[] } {
  if (!isFormValues(raw)) return { ok: false, issues: [{ path: "", message: "The form data is not valid." }] };
  const definition = getServiceDefinition(slug);
  const values = pruneHidden(definition, raw);

  const issues = new Map<string, string>();
  for (const path of missingRequired(definition, values)) issues.set(path, "This field is required.");

  const result = submissionSchemas[slug].safeParse(values);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const path = issue.path.map(String).join(".");
      if (!issues.has(path)) issues.set(path, issue.message);
    }
  }
  if (issues.size > 0 || !result.success) {
    return { ok: false, issues: [...issues].map(([path, message]) => ({ path, message })) };
  }
  return { ok: true, data: result.data as SubmissionData<S> };
}
