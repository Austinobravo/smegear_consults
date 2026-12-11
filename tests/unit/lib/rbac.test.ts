import { describe, expect, it } from "vitest";

import { buildSeedData } from "@/lib/db/seed-data";
import { ALL_PERMISSIONS, effectivePermissions, PERMISSIONS, SYSTEM_ROLES } from "@/lib/rbac/permissions";
import { serviceCatalogue } from "@/registration-engine/catalogue";

describe("RBAC catalogue", () => {
  it("defines each system role once, with known permissions only", () => {
    const keys = SYSTEM_ROLES.map((role) => role.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const role of SYSTEM_ROLES) {
      for (const permission of role.permissions) expect(PERMISSIONS).toHaveProperty(permission);
      expect(new Set(role.permissions).size).toBe(role.permissions.length);
    }
  });

  it("reserves staff management for super admins", () => {
    const holders = SYSTEM_ROLES.filter((role) => role.permissions.includes("staff.manage")).map((r) => r.key);
    expect(holders).toEqual(["SUPER_ADMIN"]);
    expect(SYSTEM_ROLES.find((r) => r.key === "SUPER_ADMIN")!.permissions).toEqual(ALL_PERMISSIONS);
  });

  it("keeps support staff away from identity documents", () => {
    expect(SYSTEM_ROLES.find((r) => r.key === "SUPPORT")!.permissions).not.toContain("documents.read");
  });

  it("applies grants and lets denies win", () => {
    const result = effectivePermissions(
      ["registrations.read", "notes.write"],
      [
        { permission: "documents.read", effect: "GRANT" },
        { permission: "notes.write", effect: "DENY" },
        { permission: "notes.write", effect: "GRANT" },
        { permission: "made.up", effect: "GRANT" },
      ],
    );
    expect([...result].sort()).toEqual(["documents.read", "registrations.read"]);
  });
});

describe("seed data", () => {
  const data = buildSeedData();

  it("seeds every permission and system role, and no accounts", () => {
    expect(data.permissions.map((p) => p.key)).toEqual(ALL_PERMISSIONS);
    expect(data.roles.every((r) => r.isSystem)).toBe(true);
    expect(Object.keys(data)).toEqual(["permissions", "roles", "services"]);
  });

  it("seeds every catalogue service with a unique three-letter code", () => {
    expect(data.services.map((s) => s.slug)).toEqual(serviceCatalogue.map((s) => s.slug));
    const codes = data.services.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{3}$/);
    expect(data.services.map((s) => s.displayOrder)).toEqual(data.services.map((_, i) => i + 1));
  });
});
