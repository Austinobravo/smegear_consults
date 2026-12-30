/**
 * Registration service definitions (isomorphic: used by the form renderer in
 * the browser and by the server).
 *
 * A definition describes what a service asks for: steps, sections, fields,
 * repeating groups, documents and conditional rules. It drives the UI and
 * progress; it is NOT the validation authority. Each service also has a
 * hand-written server schema (src/modules/registrations/schemas), and a drift
 * test keeps the two in step.
 */

import type { ServiceSlug } from "./catalogue";
import type { FileKind } from "./uploads";

/** Conditions are data, so the browser (visibility) and server (requiredness) evaluate the same rule. */
export type Condition =
  | { field: string; equals: string | boolean }
  | { field: string; in: readonly string[] }
  | { field: string; filled: boolean }
  | { all: readonly Condition[] }
  | { any: readonly Condition[] }
  | { not: Condition };

type FieldBase = {
  /** Unique within its scope (the service, or the group it belongs to). */
  key: string;
  label: string;
  description?: string;
  /** Shown as "Example: …" under the control. */
  example?: string;
  /** Required whenever the field is visible. */
  required?: boolean;
  /** Hidden (and therefore never required, and discarded on submit) unless this holds. */
  visibleWhen?: Condition;
  /** Personal data that is encrypted at rest and masked in staff views. */
  sensitive?: boolean;
};

export type TextField = FieldBase & {
  type: "text" | "textarea";
  minLength?: number;
  maxLength: number;
  /** Displayed in capitals and stored in capitals (CAC names). */
  uppercase?: boolean;
  /** Input hint for mobile keyboards. */
  inputMode?: "text" | "numeric";
  autoComplete?: string;
};

export type EmailField = FieldBase & { type: "email"; autoComplete?: string };
export type PhoneField = FieldBase & { type: "phone"; autoComplete?: string };

export type NumberField = FieldBase & {
  type: "number";
  min?: number;
  max?: number;
  integer?: boolean;
  /** Shown with thousands separators (500,000); commas typed or pasted are accepted. */
  grouping?: boolean;
  /** In a repeating group: each item's share of the total across the items (shareholders' shares). */
  shareOfTotal?: boolean;
};

export type DateField = FieldBase & {
  type: "date";
  /** Date of birth: the person must be at least this old today. */
  minAgeYears?: number;
  maxAgeYears?: number;
  /** Must not be in the future (e.g. a manufacturing date). */
  notFuture?: boolean;
  /** Must be after another date field in the same scope. */
  after?: string;
};

export type Option = { value: string; label: string };

export type ChoiceField = FieldBase & {
  type: "select" | "radio";
  options: readonly Option[];
};

/** A single yes/no tick box. */
export type CheckboxField = FieldBase & { type: "checkbox" };

/**
 * A document. The value is a list of upload ids (files are uploaded first and
 * referenced here). `documentType` is stored on each RegistrationDocument.
 */
export type FileField = FieldBase & {
  type: "file";
  documentType: string;
  kinds: readonly FileKind[];
  /** Defaults to 1. */
  maxFiles?: number;
};

/** A set of fields: either one block (a person) or a repeating list (directors, products). */
export type GroupField = FieldBase & {
  type: "group";
  fields: readonly Field[];
  repeat?: { min: number; max: number; itemLabel: string; addLabel: string };
  /**
   * Repeating groups only: items can be filled in from another top-level
   * repeating group (a shareholder from a director). Only the listed fields are
   * copied, and never files: an upload is tied to one document and is attached once.
   */
  copyFrom?: { group: string; itemLabel: string; fields: readonly string[] };
};

export type Field =
  | TextField
  | EmailField
  | PhoneField
  | NumberField
  | DateField
  | ChoiceField
  | CheckboxField
  | FileField
  | GroupField;

export type FieldType = Field["type"];

export type Section = { key: string; title: string; description?: string; fields: readonly Field[] };

export type Step = { key: string; title: string; description?: string; sections: readonly Section[] };

export type ServiceDefinition = {
  slug: ServiceSlug;
  /** Bumped whenever fields change; stored immutably as ServiceDefinitionVersion. */
  version: number;
  title: string;
  /** Shown before the form starts. */
  intro: string;
  steps: readonly Step[];
};

/** Form values: scalars, upload-id lists, nested groups and lists of groups. */
export type FormValue = string | boolean | number | readonly string[] | FormValues | readonly FormValues[] | undefined;
export type FormValues = { [key: string]: FormValue };
