/**
 * Pure functions over a definition and form values (isomorphic).
 *
 * The browser uses them to show or hide fields and to compute progress; the
 * server uses the same functions to discard answers to hidden questions and to
 * enforce conditional requiredness. One implementation, so the two can never
 * disagree.
 */

import type { Condition, Field, FormValue, FormValues, GroupField, ServiceDefinition } from "./types";

/** A field key is looked up in its own group item first, then at the top level of the form. */
function resolve(key: string, scope: FormValues, root: FormValues): FormValue {
  return key in scope ? scope[key] : root[key];
}

export function isFilled(value: FormValue): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

export function evaluate(condition: Condition, scope: FormValues, root: FormValues = scope): boolean {
  if ("all" in condition) return condition.all.every((c) => evaluate(c, scope, root));
  if ("any" in condition) return condition.any.some((c) => evaluate(c, scope, root));
  if ("not" in condition) return !evaluate(condition.not, scope, root);
  const value = resolve(condition.field, scope, root);
  if ("equals" in condition) return value === condition.equals;
  if ("in" in condition) return typeof value === "string" && condition.in.includes(value);
  return isFilled(value) === condition.filled;
}

export function isVisible(field: Field, scope: FormValues, root: FormValues = scope): boolean {
  return !field.visibleWhen || evaluate(field.visibleWhen, scope, root);
}

export function isRequired(field: Field, scope: FormValues, root: FormValues = scope): boolean {
  return Boolean(field.required) && isVisible(field, scope, root);
}

/** Every top-level field of a definition, in form order. */
export function topLevelFields(definition: ServiceDefinition): Field[] {
  return definition.steps.flatMap((step) => step.sections.flatMap((section) => [...section.fields]));
}

/** Visits every field, including those inside groups, with a dotted path (`directors.surname`). */
export function walkFields(
  fields: readonly Field[],
  visit: (field: Field, path: string) => void,
  prefix = "",
): void {
  for (const field of fields) {
    const path = prefix ? `${prefix}.${field.key}` : field.key;
    visit(field, path);
    if (field.type === "group") walkFields(field.fields, visit, path);
  }
}

const asObject = (value: FormValue): FormValues | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as FormValues) : undefined;

const asList = (value: FormValue): FormValues[] =>
  Array.isArray(value) ? (value as unknown[]).filter((v): v is FormValues => Boolean(asObject(v as FormValue))) : [];

function pruneFields(fields: readonly Field[], scope: FormValues, root: FormValues): FormValues {
  const out: FormValues = {};
  for (const field of fields) {
    if (!isVisible(field, scope, root)) continue;
    const value = scope[field.key];
    if (value === undefined) continue;
    if (field.type === "group") {
      if (field.repeat) out[field.key] = asList(value).map((item) => pruneFields(field.fields, item, root));
      else {
        const item = asObject(value);
        if (item) out[field.key] = pruneFields(field.fields, item, root);
      }
    } else {
      out[field.key] = value;
    }
  }
  return out;
}

/**
 * Drops answers to questions that are hidden, and keys the definition does not
 * know. Run on the server before strict validation, so a hidden field can
 * neither be required nor smuggle data in.
 */
export function pruneHidden(definition: ServiceDefinition, values: FormValues): FormValues {
  return pruneFields(topLevelFields(definition), values, values);
}

/** A path for each required, visible field that is empty (`trustees.2.nin`). */
export function missingRequired(definition: ServiceDefinition, values: FormValues): string[] {
  const missing: string[] = [];
  const check = (fields: readonly Field[], scope: FormValues, prefix: string) => {
    for (const field of fields) {
      const path = prefix ? `${prefix}.${field.key}` : field.key;
      if (!isVisible(field, scope, values)) continue;
      const value = scope[field.key];
      if (field.type === "group") {
        if (field.repeat) {
          const items = asList(value);
          items.forEach((item, index) => check(field.fields, item, `${path}.${index}`));
          if (items.length < field.repeat.min) missing.push(path);
        } else {
          const item = asObject(value);
          if (item) check(field.fields, item, path);
          else if (field.required) missing.push(path);
        }
      } else if (field.required && !isFilled(value)) {
        missing.push(path);
      }
    }
  };
  check(topLevelFields(definition), values, "");
  return missing;
}

/** Required leaf fields in a group, for counting progress of items not yet added. */
function requiredLeafCount(group: GroupField): number {
  let count = 0;
  walkFields(group.fields, (field) => {
    if (field.type !== "group" && field.required && !field.visibleWhen) count += 1;
  });
  return count;
}

export type StepProgress = { key: string; title: string; completed: number; total: number };
export type FormProgress = { completed: number; total: number; percent: number; steps: StepProgress[] };

/** How much of the form is done: required, visible fields that are filled in, per step and overall. */
export function progress(definition: ServiceDefinition, values: FormValues): FormProgress {
  const count = (fields: readonly Field[], scope: FormValues): [number, number] => {
    let done = 0;
    let total = 0;
    for (const field of fields) {
      if (!isVisible(field, scope, values)) continue;
      const value = scope[field.key];
      if (field.type === "group") {
        const items = field.repeat ? asList(value) : asObject(value) ? [asObject(value)!] : [];
        for (const item of items) {
          const [d, t] = count(field.fields, item);
          done += d;
          total += t;
        }
        const expected = field.repeat ? field.repeat.min : field.required ? 1 : 0;
        total += Math.max(0, expected - items.length) * requiredLeafCount(field);
      } else if (field.required) {
        total += 1;
        if (isFilled(value)) done += 1;
      }
    }
    return [done, total];
  };

  const steps = definition.steps.map((step) => {
    const [completed, total] = count(
      step.sections.flatMap((s) => [...s.fields]),
      values,
    );
    return { key: step.key, title: step.title, completed, total };
  });
  const completed = steps.reduce((sum, s) => sum + s.completed, 0);
  const total = steps.reduce((sum, s) => sum + s.total, 0);
  return { completed, total, percent: total === 0 ? 100 : Math.round((completed / total) * 100), steps };
}
