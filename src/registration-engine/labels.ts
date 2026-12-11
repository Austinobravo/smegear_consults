/**
 * Human labels for field paths and document types (isomorphic), used for
 * correction requests and validation messages.
 */

import { topLevelFields, walkFields } from "./conditions";
import type { Field, ServiceDefinition } from "./types";

/** `directors.1.surname` → "Director 2 › Surname"; unknown paths are returned unchanged. */
export function fieldLabel(definition: ServiceDefinition, path: string): string {
  const parts: string[] = [];
  let fields: readonly Field[] = topLevelFields(definition);
  const segments = path.split(".");
  for (let i = 0; i < segments.length; i++) {
    const field = fields.find((f) => f.key === segments[i]);
    if (!field) return path;
    const next = segments[i + 1];
    if (field.type === "group" && field.repeat && next !== undefined && /^\d+$/.test(next)) {
      parts.push(`${field.repeat.itemLabel} ${Number(next) + 1}`);
      i++;
    } else {
      parts.push(field.label);
    }
    if (field.type === "group") fields = field.fields;
    else if (i < segments.length - 1) return path;
  }
  return parts.join(" › ");
}

/** The label of the (first) upload field asking for this document type. */
export function documentLabel(definition: ServiceDefinition, documentType: string): string {
  let label: string | undefined;
  walkFields(topLevelFields(definition), (field) => {
    if (!label && field.type === "file" && field.documentType === documentType) label = field.label;
  });
  return label ?? documentType.replace(/_/g, " ");
}

/** The index of the step that holds a top-level field (the first segment of a path), or -1. */
export function stepOfPath(definition: ServiceDefinition, path: string): number {
  const key = path.split(".")[0];
  return definition.steps.findIndex((step) => step.sections.some((section) => section.fields.some((field) => field.key === key)));
}

/** The step holding the first upload field for a document type, or -1. */
export function stepOfDocument(definition: ServiceDefinition, documentType: string): number {
  return definition.steps.findIndex((step) => {
    let found = false;
    walkFields(
      step.sections.flatMap((section) => [...section.fields]),
      (field) => {
        if (field.type === "file" && field.documentType === documentType) found = true;
      },
    );
    return found;
  });
}
