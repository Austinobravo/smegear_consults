import { describe, expect, it } from "vitest";

import { addDays, dateBounds, dateProblem, shiftYears } from "@/registration-engine/dates";
import { dateOfBirthField } from "@/registration-engine/fields";
import type { DateField } from "@/registration-engine/types";

const adult = dateOfBirthField() as DateField;
const anyAge = dateOfBirthField({ minAgeYears: 0 }) as DateField;
const made: DateField = { type: "date", key: "manufacturingDate", label: "Manufacturing date", notFuture: true };
const bestBefore: DateField = { type: "date", key: "bestBeforeDate", label: "Best-before date", after: "manufacturingDate" };
const TODAY = "2026-12-29";

describe("date limits", () => {
  it("moves whole years, turning 29 February into 28 February", () => {
    expect(shiftYears("2026-12-29", -18)).toBe("2008-12-29");
    expect(shiftYears("2028-02-29", -18)).toBe("2010-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("only offers birth dates of people at least 18 (and at most 120) years old", () => {
    expect(dateBounds(adult, TODAY)).toEqual({ max: "2008-12-29", min: "1905-12-30" });
    // Exactly 18 today is fine; a day younger is not.
    expect(dateProblem(adult, "2008-12-29", TODAY)).toBeNull();
    expect(dateProblem(adult, "2008-12-30", TODAY)).toBe("Must be at least 18 years old.");
    expect(dateProblem(adult, "1905-12-30", TODAY)).toBeNull();
    expect(dateProblem(adult, "1905-12-29", TODAY)).toBe("Check the year of birth.");
    // Born on 29 February: 18 on 28 February in a non-leap year, never before.
    expect(dateProblem(adult, "2008-02-29", "2026-02-28")).toBe("Must be at least 18 years old.");
    expect(dateProblem(adult, "2008-02-29", "2026-03-01")).toBeNull();
  });

  it("lets a shareholder of any age be picked, but never a future birth date", () => {
    expect(dateBounds(anyAge, TODAY).max).toBe(TODAY);
    expect(dateProblem(anyAge, "2026-12-30", TODAY)).toBe("A date of birth cannot be in the future.");
    expect(dateProblem(anyAge, "2020-01-01", TODAY)).toBeNull();
  });

  it("keeps product dates in order and out of the future", () => {
    expect(dateBounds(made, TODAY)).toEqual({ max: TODAY, min: undefined });
    expect(dateProblem(made, "2027-01-01", TODAY)).toBe("This date cannot be in the future.");
    const scope = { manufacturingDate: "2026-06-01" };
    expect(dateBounds(bestBefore, TODAY, scope)).toEqual({ min: "2026-06-02", max: undefined });
    expect(dateProblem(bestBefore, "2026-06-01", TODAY, scope, "Manufacturing date")).toBe(
      "The best-before date must be after the manufacturing date.",
    );
    // Nothing to compare with yet, or nothing chosen: no complaint.
    expect(dateProblem(bestBefore, "2026-06-01", TODAY, {})).toBeNull();
    expect(dateProblem(adult, undefined, TODAY)).toBeNull();
  });
});
