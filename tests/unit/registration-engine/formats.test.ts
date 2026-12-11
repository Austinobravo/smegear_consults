import { describe, expect, it } from "vitest";

import {
  ageInYears,
  isIsoDate,
  normalizePhone,
  normalizeRcNumber,
  normalizeTin,
  squish,
} from "@/registration-engine/formats";

describe("formats", () => {
  it("normalises Nigerian and international phone numbers to E.164", () => {
    expect(normalizePhone("0803 123 4567")).toBe("+2348031234567");
    expect(normalizePhone("234-803-123-4567")).toBe("+2348031234567");
    expect(normalizePhone("+234 (803) 123 4567")).toBe("+2348031234567");
    expect(normalizePhone("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhone("0603 123 4567")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("+234 803 123")).toBeNull();
  });

  it("accepts the two TIN formats", () => {
    expect(normalizeTin("12345678-0001")).toBe("12345678-0001");
    expect(normalizeTin(" 1234567890 ")).toBe("1234567890");
    expect(normalizeTin("1234-5678")).toBeNull();
  });

  it("normalises RC numbers", () => {
    expect(normalizeRcNumber("rc 1234567")).toBe("RC1234567");
    expect(normalizeRcNumber("BN-998877")).toBe("BN998877");
    expect(normalizeRcNumber("1234567")).toBe("1234567");
    expect(normalizeRcNumber("XX1234")).toBeNull();
  });

  it("validates calendar dates and computes age", () => {
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2023-02-29")).toBe(false);
    expect(isIsoDate("2024-2-1")).toBe(false);
    const today = new Date("2026-06-15T12:00:00Z");
    expect(ageInYears("2008-06-15", today)).toBe(18);
    expect(ageInYears("2008-06-16", today)).toBe(17);
  });

  it("collapses whitespace", () => {
    expect(squish("  ACME   FOODS ")).toBe("ACME FOODS");
  });
});
