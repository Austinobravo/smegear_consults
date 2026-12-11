import type { FormValue, FormValues } from "@/registration-engine/types";

/** A location in the answers: object keys and list indexes (`["directors", 0, "surname"]`). */
export type Path = readonly (string | number)[];

export const pathKey = (path: Path) => path.join(".");

export function getAt(values: FormValues, path: Path): FormValue {
  let current: unknown = values;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[segment];
  }
  return current as FormValue;
}

/** Returns new answers with `value` at `path`; `undefined` removes the answer. Inputs are never mutated. */
export function setAt(values: FormValues, path: Path, value: FormValue): FormValues {
  const [head, ...rest] = path;
  if (head === undefined) return values;
  if (rest.length === 0) {
    const copy = { ...values };
    if (value === undefined) delete copy[head as string];
    else copy[head as string] = value;
    return copy;
  }
  const child = values[head as string];
  return { ...values, [head as string]: setIn(child, rest, value) };
}

function setIn(container: unknown, path: Path, value: FormValue): FormValue {
  const [head, ...rest] = path;
  if (typeof head === "number") {
    const list = Array.isArray(container) ? [...(container as FormValues[])] : [];
    list[head] = (rest.length === 0 ? value : setIn(list[head], rest, value)) as FormValues;
    return list;
  }
  const object = container && typeof container === "object" && !Array.isArray(container) ? (container as FormValues) : {};
  return setAt(object, path, value);
}

/** Errors whose path is this field or inside it (`directors.0` matches `directors.0.nin`). */
export function hasErrorWithin(errors: Record<string, string>, prefix: string): boolean {
  return Object.keys(errors).some((key) => key === prefix || key.startsWith(`${prefix}.`));
}
