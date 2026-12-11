import { describe, expect, it } from "vitest";

import { evaluate, isFilled, missingRequired, progress, pruneHidden } from "@/registration-engine/conditions";
import type { ServiceDefinition } from "@/registration-engine/types";

const definition = {
  slug: "trademark",
  version: 1,
  title: "Test",
  intro: "Test",
  steps: [
    {
      key: "one",
      title: "One",
      sections: [
        {
          key: "s",
          title: "S",
          fields: [
            { type: "text", key: "name", label: "Name", required: true, maxLength: 10 },
            { type: "radio", key: "hasLogo", label: "Logo?", required: true, options: [] },
            {
              type: "file",
              key: "logo",
              label: "Logo",
              required: true,
              documentType: "logo",
              kinds: ["png"],
              visibleWhen: { field: "hasLogo", equals: "yes" },
            },
          ],
        },
      ],
    },
    {
      key: "two",
      title: "Two",
      sections: [
        {
          key: "s",
          title: "S",
          fields: [
            {
              type: "group",
              key: "people",
              label: "People",
              repeat: { min: 2, max: 3, itemLabel: "Person", addLabel: "Add" },
              fields: [
                { type: "text", key: "nin", label: "NIN", required: true, maxLength: 11 },
                { type: "text", key: "nickname", label: "Nickname", maxLength: 11 },
                {
                  type: "text",
                  key: "reason",
                  label: "Reason",
                  required: true,
                  maxLength: 50,
                  visibleWhen: { field: "nickname", filled: true },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const satisfies ServiceDefinition;

describe("conditions", () => {
  it("evaluates equals, in, filled, all, any and not", () => {
    const values = { a: "yes", b: "", c: ["x"] };
    expect(evaluate({ field: "a", equals: "yes" }, values)).toBe(true);
    expect(evaluate({ field: "a", in: ["no", "yes"] }, values)).toBe(true);
    expect(evaluate({ field: "b", filled: false }, values)).toBe(true);
    expect(evaluate({ field: "c", filled: true }, values)).toBe(true);
    expect(evaluate({ all: [{ field: "a", equals: "yes" }, { field: "b", filled: true }] }, values)).toBe(false);
    expect(evaluate({ any: [{ field: "a", equals: "no" }, { field: "c", filled: true }] }, values)).toBe(true);
    expect(evaluate({ not: { field: "a", equals: "yes" } }, values)).toBe(false);
  });

  it("looks a key up in the group item before the top level", () => {
    expect(evaluate({ field: "x", equals: "item" }, { x: "item" }, { x: "root" })).toBe(true);
    expect(evaluate({ field: "y", equals: "root" }, {}, { y: "root" })).toBe(true);
  });

  it("treats blank strings, empty lists and false as unfilled", () => {
    expect([isFilled(""), isFilled("  "), isFilled([]), isFilled(false), isFilled(undefined)]).toEqual([
      false, false, false, false, false,
    ]);
    expect([isFilled("a"), isFilled(["id"]), isFilled(0), isFilled(true)]).toEqual([true, true, true, true]);
  });

  it("drops hidden answers and unknown keys, inside groups too", () => {
    const pruned = pruneHidden(definition, {
      name: "Acme",
      hasLogo: "no",
      logo: ["smuggled"],
      extra: "unknown",
      people: [{ nin: "1", reason: "hidden because no nickname", junk: 1 }],
    });
    expect(pruned).toEqual({ name: "Acme", hasLogo: "no", people: [{ nin: "1" }] });
  });

  it("requires a conditional field only while it is visible", () => {
    const base = { name: "Acme", people: [{ nin: "1" }, { nin: "2" }] };
    expect(missingRequired(definition, { ...base, hasLogo: "no" })).toEqual([]);
    expect(missingRequired(definition, { ...base, hasLogo: "yes" })).toEqual(["logo"]);
  });

  it("reports missing fields in repeat items by index, and too few items", () => {
    expect(missingRequired(definition, { name: "A", hasLogo: "no", people: [{ nin: "1", nickname: "Bee" }] })).toEqual([
      "people.0.reason",
      "people",
    ]);
  });

  it("counts progress over visible required fields, including repeat items not yet added", () => {
    const empty = progress(definition, {});
    // name + hasLogo, plus 2 people x 1 unconditional required field.
    expect(empty).toMatchObject({ completed: 0, total: 4, percent: 0 });
    const partial = progress(definition, { name: "A", hasLogo: "yes", people: [{ nin: "1" }] });
    expect(partial.steps).toEqual([
      { key: "one", title: "One", completed: 2, total: 3 },
      { key: "two", title: "Two", completed: 1, total: 2 },
    ]);
    expect(partial.percent).toBe(60);
  });
});
