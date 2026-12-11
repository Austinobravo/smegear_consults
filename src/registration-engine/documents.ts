/**
 * Document requirements derived from the definitions (isomorphic).
 */

import { topLevelFields, walkFields } from "./conditions";
import type { ServiceDefinition } from "./types";
import type { FileKind } from "./uploads";

/** Each document type a definition asks for, with every file format any of its fields accepts. */
export function documentTypesOf(definition: ServiceDefinition): Map<string, readonly FileKind[]> {
  const types = new Map<string, Set<FileKind>>();
  walkFields(topLevelFields(definition), (field) => {
    if (field.type !== "file") return;
    const kinds = types.get(field.documentType) ?? new Set<FileKind>();
    field.kinds.forEach((kind) => kinds.add(kind));
    types.set(field.documentType, kinds);
  });
  return new Map([...types].map(([type, kinds]) => [type, [...kinds]]));
}

/** The same, across several definitions (for uploads not yet tied to an application). */
export function documentTypesOfAll(definitions: readonly ServiceDefinition[]): Map<string, readonly FileKind[]> {
  const merged = new Map<string, Set<FileKind>>();
  for (const definition of definitions) {
    for (const [type, kinds] of documentTypesOf(definition)) {
      const set = merged.get(type) ?? new Set<FileKind>();
      kinds.forEach((kind) => set.add(kind));
      merged.set(type, set);
    }
  }
  return new Map([...merged].map(([type, kinds]) => [type, [...kinds]]));
}
