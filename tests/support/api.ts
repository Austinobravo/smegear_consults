import { createHash } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { SYSTEM_ROLES, type Permission, type RoleKey } from "@/lib/rbac/permissions";
import { type ApiScope, createApiClient, issueApiKey } from "@/modules/api-keys/api-keys.service";

import type { FixtureUpload } from "./registration-fixtures";
import { uniqueEmail } from "./test-db";

export const ORIGIN = "http://localhost:3000";

/** The mocked session state (see vi.mock of @/lib/auth/session in each API test file). */
export type SessionState = {
  customer: null | { kind: "customer"; userId: string; sessionId: string };
  admin: null | { kind: "admin"; adminId: string; sessionId: string; permissions: ReadonlySet<Permission> };
};

type Handler = (request: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;

export type ApiResponse = {
  status: number;
  headers: Headers;
  // Tests read arbitrary response fields; each response is checked against its contract schema where it matters.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: { success: boolean; message: string; code?: string; data?: any; meta?: any; errors?: { path: string; message: string }[] } | null;
};

/** Calls a route handler like Next.js would: a real Request, awaited params, parsed JSON response. */
export async function call(
  handler: Handler,
  {
    method = "GET",
    path = "/api/v1/test",
    params,
    json,
    body,
    headers = {},
    key,
    sameOrigin = true,
  }: {
    method?: string;
    path?: string;
    params?: Record<string, string>;
    json?: unknown;
    body?: BodyInit;
    headers?: Record<string, string>;
    key?: string;
    sameOrigin?: boolean;
  } = {},
): Promise<ApiResponse> {
  const allHeaders: Record<string, string> = { ...headers };
  if (sameOrigin) allHeaders.origin = ORIGIN;
  if (key) allHeaders.authorization = `Bearer ${key}`;
  if (json !== undefined) allHeaders["content-type"] = "application/json";
  const request = new Request(`${ORIGIN}${path}`, {
    method,
    headers: allHeaders,
    body: json !== undefined ? JSON.stringify(json) : body,
  });
  const response = await handler(request, params ? { params: Promise.resolve(params) } : undefined);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

export async function createCustomer(prisma: PrismaClient) {
  const user = await prisma.user.create({ data: { email: uniqueEmail("api"), passwordHash: "x", fullName: "API Tester", emailVerifiedAt: new Date() } });
  return { kind: "customer" as const, userId: user.id, sessionId: `s-${user.id}` };
}

export async function createStaff(prisma: PrismaClient, roleKey: RoleKey = "SUPER_ADMIN") {
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { key: roleKey } });
  const admin = await prisma.adminUser.create({
    data: { email: uniqueEmail("staff"), passwordHash: "x", fullName: "Staff Tester", roleId: role.id },
  });
  const permissions = new Set(SYSTEM_ROLES.find((r) => r.key === roleKey)!.permissions);
  return { kind: "admin" as const, adminId: admin.id, sessionId: `a-${admin.id}`, permissions: permissions as ReadonlySet<Permission> };
}

/** A new API client with one key; returns the full key. */
export async function createApiKey(prisma: PrismaClient, scopes: ApiScope[], extra: { ipAllowlist?: string[] } = {}) {
  const staff = await createStaff(prisma);
  const client = await createApiClient({ name: "Partner Ltd", contactEmail: uniqueEmail("partner") }, staff.adminId);
  const issued = await issueApiKey({ apiClientId: client.id, name: "test", scopes, ...extra }, staff.adminId);
  return { clientId: client.id, keyId: issued.id, key: issued.key };
}

/** Stages Upload rows for fixture files, owned by a user, an API client or a staff member. */
export async function stageFixtureUploads(
  prisma: PrismaClient,
  owner: { userId?: string; apiClientId?: string; adminId?: string },
  uploads: readonly FixtureUpload[],
) {
  await prisma.upload.createMany({
    data: uploads.map((u) => ({
      id: u.id,
      cloudinaryPublicId: `test/${u.id}`,
      resourceType: u.mime.startsWith("image/") ? ("IMAGE" as const) : ("RAW" as const),
      format: u.mime.split("/")[1]!,
      bytes: 1024,
      sha256: createHash("sha256").update(u.id).digest("hex"),
      detectedMime: u.mime,
      originalFilename: "file",
      ownerUserId: owner.userId ?? null,
      ownerApiClientId: owner.apiClientId ?? null,
      ownerAdminId: owner.adminId ?? null,
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
  });
}
