import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { SessionState } from "../../support/api";

const session = vi.hoisted(() => ({ customer: null, admin: null }) as SessionState);
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { OPERATIONS, type Operation } from "@/lib/openapi/document";
import { type Permission, SYSTEM_ROLES } from "@/lib/rbac/permissions";
import { loadAdminPermissions } from "@/modules/administration/staff.service";

import { createApiKey, createCustomer, createStaff, ORIGIN } from "../../support/api";
import { setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();

type Handler = (request: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ROUTES = import.meta.glob<Record<string, Handler>>("/src/app/api/v1/**/route.ts");

/** The handler behind a documented operation. */
async function handlerFor(op: Operation): Promise<Handler> {
  const file = `/src/app/api/v1${op.path.replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;
  const load = ROUTES[file];
  if (!load) throw new Error(`No route file for ${op.path}`);
  const handler = (await load())[op.method.toUpperCase()];
  if (!handler) throw new Error(`${file} does not export ${op.method.toUpperCase()}`);
  return handler;
}

/** Calls an operation with placeholder input: authorisation is decided before input is read. */
async function invoke(op: Operation, headers: Record<string, string> = {}) {
  const params = Object.fromEntries([...op.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => [name!, name === "slug" ? "trademark" : randomUUID()]));
  const hasBody = ["post", "put", "patch"].includes(op.method);
  const request = new Request(`${ORIGIN}/api/v1${op.path}`, {
    method: op.method.toUpperCase(),
    headers: { origin: ORIGIN, ...(hasBody ? { "content-type": "application/json" } : {}), ...headers },
    body: hasBody ? "{}" : undefined,
  });
  const response = await (await handlerFor(op))(request, { params: Promise.resolve(params) });
  const text = await response.text();
  const code = response.headers.get("content-type")?.includes("json") && text ? (JSON.parse(text) as { code?: string }).code : undefined;
  return { status: response.status, code };
}

const STAFF_OPERATIONS = OPERATIONS.filter((op) => op.auth !== "public" && op.auth.includes("admin") && op.permission);

describe("staff permission matrix", () => {
  it("covers every staff endpoint", () => {
    expect(STAFF_OPERATIONS.length).toBeGreaterThan(25);
  });

  for (const role of SYSTEM_ROLES) {
    it(`${role.key}: allowed exactly where the role grants the permission`, async () => {
      const staff = await createStaff(t.prisma, role.key);
      session.customer = null;
      session.admin = staff;
      const outcome: string[] = [];
      for (const op of STAFF_OPERATIONS) {
        const allowed = role.permissions.includes(op.permission as Permission);
        const { status, code } = await invoke(op);
        const refused = status === 403 && code === "FORBIDDEN";
        if (refused === allowed) outcome.push(`${op.method} ${op.path}: ${allowed ? "refused but allowed" : `allowed (${status}) but refused`}`);
      }
      expect(outcome).toEqual([]);
    }, 60_000);
  }

  it("a denied permission wins over the role", async () => {
    const staff = await createStaff(t.prisma, "SUPER_ADMIN");
    const permission = await t.prisma.adminPermission.findUniqueOrThrow({ where: { key: "registrations.export" } });
    await t.prisma.adminPermissionOverride.create({ data: { adminUserId: staff.adminId, permissionId: permission.id, effect: "DENY" } });
    const effective = await loadAdminPermissions(staff.adminId);
    expect(effective.has("registrations.export")).toBe(false);
    expect(effective.has("registrations.read")).toBe(true);

    session.admin = { ...staff, permissions: effective };
    const exportOp = OPERATIONS.find((op) => op.path === "/admin/registrations/export")!;
    expect(await invoke(exportOp)).toEqual({ status: 403, code: "FORBIDDEN" });
  });

  it("customers and API keys never reach staff endpoints", async () => {
    const customer = await createCustomer(t.prisma);
    const { key } = await createApiKey(t.prisma, ["SERVICES_READ", "REGISTRATIONS_READ", "REGISTRATIONS_WRITE", "UPLOADS_WRITE"]);
    const problems: string[] = [];
    for (const op of OPERATIONS.filter((o) => o.path.startsWith("/admin"))) {
      session.admin = null;
      session.customer = customer;
      const asCustomer = await invoke(op);
      if (asCustomer.status !== 401) problems.push(`${op.method} ${op.path} as customer: ${asCustomer.status}`);
      session.customer = null;
      const withKey = await invoke(op, { authorization: `Bearer ${key}` });
      if (withKey.code !== "API_KEY_NOT_ALLOWED") problems.push(`${op.method} ${op.path} with API key: ${withKey.status} ${withKey.code}`);
    }
    expect(problems).toEqual([]);
  }, 60_000);
});
