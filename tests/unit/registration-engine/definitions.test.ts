import { describe, expect, it } from "vitest";

import { SERVICE_SLUGS } from "@/registration-engine/catalogue";
import { topLevelFields, walkFields } from "@/registration-engine/conditions";
import { serviceDefinitions } from "@/registration-engine/definitions";
import type { Condition, Field } from "@/registration-engine/types";

function conditionKeys(condition: Condition): string[] {
  if ("all" in condition) return condition.all.flatMap(conditionKeys);
  if ("any" in condition) return condition.any.flatMap(conditionKeys);
  if ("not" in condition) return conditionKeys(condition.not);
  return [condition.field];
}

function checkScope(fields: readonly Field[], outer: readonly Field[], where: string) {
  const keys = fields.map((f) => f.key);
  expect(new Set(keys).size, `duplicate keys in ${where}`).toBe(keys.length);
  for (const field of fields) {
    expect(field.key, where).toMatch(/^[a-z][A-Za-z0-9]*$/);
    expect(field.label.trim(), `${where}.${field.key}`).not.toBe("");
    for (const key of field.visibleWhen ? conditionKeys(field.visibleWhen) : []) {
      expect([...keys, ...outer.map((f) => f.key)], `${where}.${field.key} depends on ${key}`).toContain(key);
      expect(key, "a field cannot depend on itself").not.toBe(field.key);
    }
    if (field.type === "date" && field.after) {
      expect(fields.find((f) => f.key === field.after)?.type, `${where}.${field.key}.after`).toBe("date");
    }
    if (field.type === "file") {
      expect(field.documentType).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(field.kinds.length).toBeGreaterThan(0);
      expect(field.maxFiles ?? 1).toBeGreaterThanOrEqual(1);
    }
    if (field.type === "text" || field.type === "textarea") {
      expect(field.maxLength).toBeGreaterThanOrEqual(field.minLength ?? 1);
    }
    if (field.type === "select" || field.type === "radio") expect(field.options.length).toBeGreaterThan(0);
    if (field.type === "group") {
      if (field.repeat) expect(field.repeat.max).toBeGreaterThanOrEqual(Math.max(field.repeat.min, 1));
      checkScope(field.fields, fields, `${where}.${field.key}`);
    }
  }
}

describe("service definitions", () => {
  it("defines every catalogue service under its own slug", () => {
    expect(Object.keys(serviceDefinitions).sort()).toEqual([...SERVICE_SLUGS].sort());
    for (const [slug, definition] of Object.entries(serviceDefinitions)) {
      expect(definition.slug).toBe(slug);
      expect(definition.version).toBeGreaterThanOrEqual(1);
      expect(definition.steps.length).toBeGreaterThan(0);
    }
  });

  it("uses unique keys and only valid references within each scope", () => {
    for (const definition of Object.values(serviceDefinitions)) {
      const steps = definition.steps.map((s) => s.key);
      expect(new Set(steps).size).toBe(steps.length);
      checkScope(topLevelFields(definition), [], definition.slug);
    }
  });

  it("marks identity numbers, dates of birth and bank numbers as sensitive", () => {
    for (const definition of Object.values(serviceDefinitions)) {
      walkFields(topLevelFields(definition), (field, path) => {
        if (["nin", "bvn", "dateOfBirth", "accountNumber", "idNumber", "tin"].includes(field.key)) {
          expect(field.sensitive, `${definition.slug}.${path}`).toBe(true);
        }
      });
    }
  });

  it("copies items only between top-level repeating groups, field for field, and never files", () => {
    let checked = 0;
    for (const definition of Object.values(serviceDefinitions)) {
      const top = topLevelFields(definition);
      for (const target of top) {
        if (target.type !== "group" || !target.copyFrom) continue;
        checked++;
        const where = `${definition.slug}.${target.key}`;
        expect(target.repeat, where).toBeDefined();
        const source = top.find((f) => f.key === target.copyFrom!.group);
        expect(source?.type === "group" && source.repeat, `${where} copies from a repeating group`).toBeTruthy();
        if (source?.type !== "group") continue;
        for (const key of target.copyFrom.fields) {
          const to = target.fields.find((f) => f.key === key);
          const from = source.fields.find((f) => f.key === key);
          expect(to, `${where}.${key}`).toBeDefined();
          expect(from?.type, `${where}.${key} in ${source.key}`).toBe(to?.type);
          expect(to?.type, `${where}.${key}: files are never copied`).not.toBe("file");
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("is plain JSON, so it can be published as a definition version", () => {
    for (const definition of Object.values(serviceDefinitions)) {
      expect(JSON.parse(JSON.stringify(definition))).toEqual(definition);
    }
  });
});
