import { describe, expect, it } from "vitest";

import { getServiceBySlug, SERVICE_SLUGS, serviceCatalogue } from "@/registration-engine/catalogue";
import { APPLICATION_STATUSES, STATUS_META } from "@/registration-engine/status";

describe("service catalogue", () => {
  it("contains exactly the seven required services", () => {
    expect(serviceCatalogue.map((s) => s.slug).sort()).toEqual([...SERVICE_SLUGS].sort());
    expect(serviceCatalogue).toHaveLength(7);
  });

  it("uses unique, URL-safe slugs and unique three-letter reference codes", () => {
    const slugs = serviceCatalogue.map((s) => s.slug);
    const codes = serviceCatalogue.map((s) => s.code);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(codes).size).toBe(codes.length);
    for (const service of serviceCatalogue) {
      expect(service.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(service.code).toMatch(/^[A-Z]{3}$/);
    }
  });

  it("gives every service complete public content", () => {
    for (const service of serviceCatalogue) {
      expect(service.name.trim()).not.toBe("");
      expect(service.agency.trim()).not.toBe("");
      expect(service.summary.length).toBeGreaterThan(20);
      expect(service.description.length).toBeGreaterThan(0);
      expect(service.idealFor.length).toBeGreaterThan(0);
      expect(service.requirements.length).toBeGreaterThan(0);
      for (const group of service.requirements) {
        expect(group.items.length).toBeGreaterThan(0);
      }
    }
  });

  it("looks services up by slug and rejects unknown slugs", () => {
    expect(getServiceBySlug("scuml")?.code).toBe("SCU");
    expect(getServiceBySlug("unknown")).toBeUndefined();
    expect(getServiceBySlug("__proto__")).toBeUndefined();
  });
});

describe("application statuses", () => {
  it("defines the controlled lifecycle with metadata for every status", () => {
    expect(APPLICATION_STATUSES).toEqual([
      "DRAFT",
      "SUBMITTED",
      "UNDER_REVIEW",
      "ACTION_REQUIRED",
      "RESUBMITTED",
      "APPROVED",
      "REJECTED",
      "COMPLETED",
      "CANCELLED",
    ]);
    for (const status of APPLICATION_STATUSES) {
      expect(STATUS_META[status].label).not.toBe("");
    }
  });
});
