import { describe, expect, it } from "vitest";

import { addAllFrom, copyFields, isBlank, personKey } from "@/components/registration/group-tools";
import { answerNumber, cleanNumberInput, groupDigits, parseGroupedNumber, shareSummary } from "@/registration-engine/numbers";
import type { FormValues } from "@/registration-engine/types";

describe("number answers", () => {
  it("reads numbers with or without thousands separators, and refuses misplaced commas", () => {
    expect(parseGroupedNumber("1,500,000")).toBe(1_500_000);
    expect(parseGroupedNumber(" 1500000 ")).toBe(1_500_000);
    expect(parseGroupedNumber("12.5")).toBe(12.5);
    expect(parseGroupedNumber(".5")).toBe(0.5);
    expect(parseGroupedNumber("1,234.75")).toBe(1234.75);
    for (const bad of ["1,50,0", "1,5000", ",500", "500,", "1e3", "0x10", "abc", ""]) expect(parseGroupedNumber(bad), bad).toBeNull();
    expect(answerNumber("500000")).toBe(500_000);
    expect(answerNumber(42)).toBe(42);
    expect(answerNumber(undefined)).toBeNull();
  });

  it("groups digits for display and keeps only what a number field accepts", () => {
    expect(groupDigits("1500000")).toBe("1,500,000");
    expect(groupDigits("999")).toBe("999");
    expect(groupDigits("1234.5")).toBe("1,234.5");
    expect(groupDigits("")).toBe("");
    expect(cleanNumberInput("1,500,000", true)).toBe("1500000");
    // A pasted "500,000.00" is 500000 shares, not 50000000.
    expect(cleanNumberInput("500,000.00", true)).toBe("500000");
    expect(cleanNumberInput("₦ 2,000 shares", true)).toBe("2000");
    expect(cleanNumberInput("12.5.6", false)).toBe("12.56");
  });

  it("works out each holder's percentage, counting a missing number as none", () => {
    expect(shareSummary([600_000, 400_000])).toEqual({ total: 1_000_000, percentages: [60, 40] });
    expect(shareSummary([1, 1, 1])).toEqual({ total: 3, percentages: [33.33, 33.33, 33.33] });
    expect(shareSummary([500, null])).toEqual({ total: 500, percentages: [100, 0] });
    expect(shareSummary([])).toEqual({ total: 0, percentages: [] });
  });
});

const COPIED = ["surname", "firstName", "otherName", "dateOfBirth", "homeAddress"];
const ada: FormValues = { surname: "OBI", firstName: "ADA", dateOfBirth: "1990-01-02", homeAddress: { city: "Lagos" }, idCard: ["file-1"] };
const tunde: FormValues = { surname: "BELLO", firstName: "TUNDE", otherName: "K", dateOfBirth: "1985-05-05" };

describe("filling shareholders in from directors", () => {
  it("copies only the listed fields, empties those the source left blank, and keeps shares and files", () => {
    const shareholder: FormValues = { surname: "OLD", otherName: "X", sharesAllotted: "1000", meansOfIdentification: ["file-9"] };
    const copied = copyFields(shareholder, ada, COPIED);
    expect(copied).toEqual({
      surname: "OBI",
      firstName: "ADA",
      dateOfBirth: "1990-01-02",
      homeAddress: { city: "Lagos" },
      sharesAllotted: "1000",
      meansOfIdentification: ["file-9"],
    });
    expect(copied).not.toHaveProperty("idCard");
    // A copy, not a link: changing it later leaves the director alone.
    (copied.homeAddress as FormValues).city = "Abuja";
    expect((ada.homeAddress as FormValues).city).toBe("Lagos");
  });

  it("recognises the same person whatever the spacing or case, once both names are in", () => {
    expect(personKey({ surname: " obi ", firstName: "Ada", dateOfBirth: "1990-01-02" })).toBe(personKey(ada));
    expect(personKey({ surname: "OBI" })).toBeNull();
    expect(isBlank({ homeAddress: { city: "" }, files: [] })).toBe(true);
    expect(isBlank({ sharesAllotted: "5" })).toBe(false);
  });

  it("adds everyone not yet listed, filling the blank first item before adding more", () => {
    const result = addAllFrom([{}], [ada, tunde, { surname: "NO FIRST NAME" }], COPIED, 50);
    expect(result.added).toBe(2);
    expect(result.list.map((s) => s.surname)).toEqual(["OBI", "BELLO"]);
    // Already a shareholder: not added twice.
    const again = addAllFrom(result.list, [ada, tunde], COPIED, 50);
    expect(again).toMatchObject({ added: 0, tooMany: 0 });
    expect(again.list).toHaveLength(2);
  });

  it("stops at the group's limit and says how many were left out", () => {
    const result = addAllFrom([{ surname: "SOMEONE", firstName: "ELSE", sharesAllotted: "1" }], [ada, tunde], COPIED, 2);
    expect(result).toMatchObject({ added: 1, tooMany: 1 });
    expect(result.list).toHaveLength(2);
  });
});
