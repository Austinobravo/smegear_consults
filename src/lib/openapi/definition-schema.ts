import type { Condition, Field, ServiceDefinition } from "@/registration-engine/types";
import { describeKinds } from "@/registration-engine/uploads";

/**
 * JSON Schema for a service's `data` payload, derived from its definition.
 * The definition and the server's Zod schema are kept in step by the drift
 * test, so this documents exactly the keys, limits and requiredness the API
 * enforces. Conditional requirements are described in words.
 */

type JsonSchema = Record<string, unknown>;

function describeCondition(condition: Condition): string {
  if ("all" in condition) return condition.all.map(describeCondition).join(" and ");
  if ("any" in condition) return condition.any.map(describeCondition).join(" or ");
  if ("not" in condition) return `not (${describeCondition(condition.not)})`;
  if ("equals" in condition) return `${condition.field} is "${String(condition.equals)}"`;
  if ("in" in condition) return `${condition.field} is one of ${condition.in.join(", ")}`;
  return condition.filled ? `${condition.field} is filled in` : `${condition.field} is empty`;
}

function describe(field: Field, extra: string[] = []): string {
  const parts = [field.label + "."];
  if (field.description) parts.push(field.description);
  if (field.visibleWhen) {
    parts.push(`Only when ${describeCondition(field.visibleWhen)}${field.required ? " (then required)" : ""}; otherwise ignored.`);
  }
  if (field.sensitive) parts.push("Stored encrypted.");
  parts.push(...extra);
  return parts.join(" ");
}

function fieldSchema(field: Field): JsonSchema {
  const base = (schema: JsonSchema, extra: string[] = []) => ({
    ...schema,
    description: describe(field, extra),
    ...(field.example ? { examples: [field.example] } : {}),
  });
  switch (field.type) {
    case "text":
    case "textarea":
      return base(
        { type: "string", maxLength: field.maxLength, ...(field.minLength ? { minLength: field.minLength } : {}) },
        field.uppercase ? ["Stored in capitals."] : [],
      );
    case "email":
      return base({ type: "string", format: "email", maxLength: 254 });
    case "phone":
      return base({ type: "string", maxLength: 30 }, ["Nigerian (0803 123 4567, +234…) or international (+…) format; stored as E.164."]);
    case "number":
      return base({
        type: field.integer ? "integer" : "number",
        ...(field.min !== undefined ? { minimum: field.min } : {}),
        ...(field.max !== undefined ? { maximum: field.max } : {}),
      });
    case "date": {
      const notes: string[] = [];
      if (field.minAgeYears) notes.push(`At least ${field.minAgeYears} years ago.`);
      if (field.notFuture) notes.push("Not in the future.");
      if (field.after) notes.push(`After ${field.after}.`);
      return base({ type: "string", format: "date" }, notes);
    }
    case "select":
    case "radio":
      return base({ type: "string", enum: field.options.map((o) => o.value) });
    case "checkbox":
      return base({ type: "boolean" });
    case "file":
      return base(
        {
          type: "array",
          items: { type: "string", format: "uuid" },
          minItems: 1,
          maxItems: field.maxFiles ?? 1,
          uniqueItems: true,
        },
        [`Upload ids of ${describeKinds(field.kinds)} files uploaded as documentType "${field.documentType}".`],
      );
    case "group": {
      const object = objectSchema(field.fields);
      if (!field.repeat) return base(object);
      return base({ type: "array", items: object, minItems: field.repeat.min, maxItems: field.repeat.max });
    }
  }
}

function objectSchema(fields: readonly Field[]): JsonSchema {
  return {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(fields.map((field) => [field.key, fieldSchema(field)])),
    required: fields
      .filter((f) => !f.visibleWhen && (f.required || (f.type === "group" && (f.repeat?.min ?? 0) > 0)))
      .map((f) => f.key),
  };
}

export function definitionJsonSchema(definition: ServiceDefinition): JsonSchema {
  return {
    ...objectSchema(definition.steps.flatMap((step) => step.sections.flatMap((section) => [...section.fields]))),
    title: `${definition.title} (definition version ${definition.version})`,
    description: definition.intro,
  };
}
