import "server-only";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { cache } from "react";

import type { Permission } from "@/lib/rbac/permissions";
import { validateAdminSession } from "@/modules/authentication/admin-auth.service";

import { adminAuth } from "./admin";
import { customerAuth } from "./customer";

/**
 * Data access layer for the signed-in actor. Every page, Server Action and
 * route handler goes through these; nothing trusts identity or roles sent by
 * the browser. Results are memoised per request with React `cache`.
 * They read cookies, so callers must render inside a Suspense boundary.
 *
 * `await io()` keeps session lookups out of every prerender, including the
 * runtime prerenders used for prefetching: after reading the cookie, Auth.js
 * re-encrypts the session token with a random IV, and a session check hits the
 * database, so it must only ever run for a real request.
 */

export type CustomerActor = { kind: "customer"; userId: string; sessionId: string };
export type AdminActor = {
  kind: "admin";
  adminId: string;
  sessionId: string;
  permissions: ReadonlySet<Permission>;
};

export const getCustomer = cache(async (): Promise<CustomerActor | null> => {
  await io();
  const session = await customerAuth();
  // The jwt callback has already re-validated the UserSession row.
  if (!session?.user?.id || !session.sid) return null;
  return { kind: "customer", userId: session.user.id, sessionId: session.sid };
});

export async function requireCustomer(returnTo = "/account"): Promise<CustomerActor> {
  const customer = await getCustomer();
  if (!customer) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  return customer;
}

export const getAdmin = cache(async (): Promise<AdminActor | null> => {
  await io();
  const session = await adminAuth();
  if (!session?.sid) return null;
  const valid = await validateAdminSession(session.sid);
  if (!valid) return null;
  return { kind: "admin", adminId: valid.adminId, sessionId: valid.sessionId, permissions: valid.permissions };
});

export async function requireAdmin(): Promise<AdminActor> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

/** For Server Actions and route handlers: throws instead of rendering a page. */
export class PermissionDeniedError extends Error {
  constructor(public readonly permission: Permission) {
    super(`Missing permission: ${permission}`);
    this.name = "PermissionDeniedError";
  }
}

export async function requirePermission(permission: Permission): Promise<AdminActor> {
  const admin = await requireAdmin();
  if (!admin.permissions.has(permission)) throw new PermissionDeniedError(permission);
  return admin;
}
