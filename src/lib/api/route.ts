import "server-only";

import type { z } from "@/lib/zod";

import { Prisma } from "@/generated/prisma/client";
import { getAdmin, getCustomer } from "@/lib/auth/session";
import { failure, requestIdFrom } from "@/lib/http/responses";
import { isSameOrigin } from "@/lib/http/security";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { Permission } from "@/lib/rbac/permissions";
import { type RequestMeta, requestMetaFromHeaders } from "@/lib/security/request-meta";
import { type ApiScope, authenticateApiKey, QUERY_KEY_PARAMS } from "@/modules/api-keys/api-keys.service";
import { loggablePath, recordApiRequest } from "@/modules/api-keys/request-log";
import type { RegistrationActor } from "@/modules/registrations/actor";

import { ApiError } from "./errors";
import { SESSION_HEADER, SESSION_QUERY } from "./session-header";
import { log } from "@/lib/log";

/** Who is calling an API route, resolved by `defineRoute`. */
export type ApiActor =
  | { kind: "customer"; userId: string }
  | { kind: "apiClient"; clientId: string; keyId: string; scopes: ReadonlySet<ApiScope> }
  | { kind: "admin"; adminId: string; permissions: ReadonlySet<Permission> };

type ActorKind = ApiActor["kind"];

export type RouteConfig = {
  /** Path parameters; anything that does not match is a 404. */
  params?: z.ZodType;
  /** Who may call. API keys are only accepted where "apiClient" is listed, and never grant staff access. */
  auth: "public" | readonly ActorKind[];
  /** Required API-key scope. */
  scope?: ApiScope;
  /** Required staff permission. */
  permission?: Permission;
};

export type RouteContext<P, A> = {
  request: Request;
  requestId: string;
  meta: RequestMeta;
  params: P;
  actor: A;
};

type ParamsFor<C extends RouteConfig> = C["params"] extends z.ZodType ? z.output<C["params"]> : Record<string, never>;

type ActorFor<C extends RouteConfig> = C["auth"] extends readonly (infer K)[] ? Extract<ApiActor, { kind: K }> : null;

const API_KEY_FAILURES = {
  missing: [401, "UNAUTHENTICATED", "Authentication is required."],
  key_in_query: [400, "API_KEY_IN_QUERY", "Send the API key in the Authorization header, never in the URL."],
  malformed: [401, "INVALID_API_KEY", "The API key is not valid."],
  invalid: [401, "INVALID_API_KEY", "The API key is not valid."],
  revoked: [401, "API_KEY_REVOKED", "This API key has been revoked."],
  expired: [401, "API_KEY_EXPIRED", "This API key has expired."],
  client_inactive: [401, "API_CLIENT_INACTIVE", "This API client is inactive."],
  ip_not_allowed: [403, "IP_NOT_ALLOWED", "Requests from this address are not allowed for this key."],
  rate_limited: [429, "RATE_LIMITED", "Too many requests. Please wait and try again."],
} as const;

/** The registration-layer identity of an API actor. */
export function registrationActor(actor: ApiActor): RegistrationActor {
  switch (actor.kind) {
    case "customer":
      return { type: "USER", id: actor.userId };
    case "apiClient":
      return { type: "API_CLIENT", id: actor.clientId };
    case "admin":
      return { type: "ADMIN", id: actor.adminId };
  }
}

/** The API key behind a request, once recognised; filled in by resolveActor for the request log. */
type KeyTrace = { key?: { clientId: string; keyId: string } };

async function resolveActor(
  request: Request,
  config: RouteConfig,
  meta: RequestMeta,
  trace: KeyTrace,
): Promise<{ actor: ApiActor; headers: Record<string, string> }> {
  const allowed = config.auth as readonly ActorKind[];
  const url = new URL(request.url);
  if (QUERY_KEY_PARAMS.some((param) => url.searchParams.has(param))) {
    const [status, code, message] = API_KEY_FAILURES.key_in_query;
    throw new ApiError(status, code, message);
  }

  if (request.headers.has("authorization")) {
    if (!allowed.includes("apiClient")) {
      throw new ApiError(403, "API_KEY_NOT_ALLOWED", "API keys cannot be used for this endpoint.");
    }
    const result = await authenticateApiKey(request, meta);
    trace.key = result.ok ? { clientId: result.actor.clientId, keyId: result.actor.keyId } : result.key;
    if (!result.ok) {
      const [status, code, message] = API_KEY_FAILURES[result.failure];
      throw new ApiError(status, code, message, {
        headers: result.retryAfterSeconds ? { "Retry-After": String(result.retryAfterSeconds) } : {},
      });
    }
    if (config.scope && !result.actor.scopes.has(config.scope)) {
      throw new ApiError(403, "INSUFFICIENT_SCOPE", `This API key needs the ${config.scope} scope.`);
    }
    const { clientId, keyId, scopes } = result.actor;
    return {
      actor: { kind: "apiClient", clientId, keyId, scopes },
      headers: { "RateLimit-Remaining": String(result.rateLimit.remaining) },
    };
  }

  // Cookie sessions. A browser signed in to both portals says which one a page
  // belongs to (SESSION_HEADER); it only chooses between sessions it already
  // holds. Without the header, a staff session wins where both are allowed.
  // Images and links cannot send headers, so the same choice may come as `?session=`.
  const preferred = request.headers.get(SESSION_HEADER) ?? new URL(request.url).searchParams.get(SESSION_QUERY);
  let actor: ApiActor | null = null;
  if (allowed.includes("admin") && preferred !== "customer") {
    const admin = await getAdmin();
    if (admin) actor = { kind: "admin", adminId: admin.adminId, permissions: admin.permissions };
  }
  if (!actor && allowed.includes("customer") && preferred !== "staff") {
    const customer = await getCustomer();
    if (customer) actor = { kind: "customer", userId: customer.userId };
  }
  if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "Authentication is required.");

  if (!["GET", "HEAD"].includes(request.method) && !isSameOrigin(request)) {
    throw new ApiError(403, "INVALID_ORIGIN", "Cross-site requests are not allowed.");
  }
  if (actor.kind === "admin" && config.permission && !actor.permissions.has(config.permission)) {
    throw new ApiError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
  if (!["GET", "HEAD"].includes(request.method)) {
    const who = actor.kind === "admin" ? `admin:${actor.adminId}` : `user:${actor.userId}`;
    const limit = await consumeRateLimit(`api-write:${who}`, RATE_LIMITS.sessionWriteActor);
    if (!limit.allowed) {
      const [status, code, message] = API_KEY_FAILURES.rate_limited;
      throw new ApiError(status, code, message, { headers: { "Retry-After": String(limit.retryAfterSeconds) } });
    }
    return { actor, headers: { "RateLimit-Remaining": String(limit.remaining) } };
  }
  return { actor, headers: {} };
}

function errorResponse(requestId: string, error: unknown): Response {
  if (error instanceof ApiError) {
    return failure(requestId, error.status, error.code, error.message, error.options);
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return failure(requestId, 409, "CONFLICT", "This conflicts with an existing record.");
    if (error.code === "P2025") return failure(requestId, 404, "NOT_FOUND", "Not found.");
  }
  // Only the error's class and the request id are logged: messages can contain request data.
  log.error("api.unhandled_error", { requestId, errorClass: error instanceof Error ? error.name : typeof error });
  return failure(requestId, 500, "INTERNAL_ERROR", "Something went wrong. Please try again.");
}

type Failure = { code: string | null; fields: string[] };

const fieldPaths = (errors: unknown): string[] =>
  Array.isArray(errors) ? errors.map((e: unknown) => (e && typeof e === "object" && "path" in e ? String(e.path) : "")).filter(Boolean) : [];

/** The code and field paths of an error envelope a handler returned without throwing (for example an idempotent replay). */
async function failureFromBody(response: Response): Promise<Failure> {
  try {
    const body: unknown = await response.clone().json();
    if (!body || typeof body !== "object") return { code: null, fields: [] };
    const code = "code" in body && typeof body.code === "string" ? body.code.slice(0, 64) : null;
    return { code, fields: fieldPaths("errors" in body ? body.errors : undefined) };
  } catch {
    return { code: null, fields: [] };
  }
}

/** The stable code (and invalid field paths) a failed request answered with, as the caller saw it. */
function failureOf(error: unknown): Failure {
  if (error instanceof ApiError) return { code: error.code, fields: fieldPaths(error.options.errors) };
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return { code: "CONFLICT", fields: [] };
    if (error.code === "P2025") return { code: "NOT_FOUND", fields: [] };
  }
  return { code: "INTERNAL_ERROR", fields: [] };
}

/**
 * Wraps an API route handler: request id, authentication (API key or session),
 * scope and permission checks, CSRF origin check for cookie sessions, and error
 * mapping. Handlers only ever see an authorised actor.
 */
export function defineRoute<const C extends RouteConfig>(
  config: C,
  handler: (ctx: RouteContext<ParamsFor<C>, ActorFor<C>>) => Promise<Response>,
) {
  return async (request: Request, routeContext?: { params: Promise<Record<string, string | string[]>> }): Promise<Response> => {
    const startedAt = performance.now();
    const requestId = requestIdFrom(request);
    const meta = requestMetaFromHeaders(request.headers);
    const trace: KeyTrace = {};
    let failed: Failure | null = null;
    let extraHeaders: Record<string, string> = {};
    let response: Response;
    try {
      let params = {} as ParamsFor<C>;
      if (config.params) {
        const parsed = config.params.safeParse(routeContext ? await routeContext.params : {});
        if (!parsed.success) throw new ApiError(404, "NOT_FOUND", "Not found.");
        params = parsed.data as ParamsFor<C>;
      }
      let actor: ApiActor | null = null;
      if (config.auth !== "public") {
        const resolved = await resolveActor(request, config, meta, trace);
        actor = resolved.actor;
        extraHeaders = resolved.headers;
      }
      response = await handler({ request, requestId, meta, params, actor: actor as ActorFor<C> });
    } catch (error) {
      response = errorResponse(requestId, error);
      failed = failureOf(error);
    }
    for (const [name, value] of Object.entries(extraHeaders)) {
      try {
        response.headers.set(name, value);
      } catch {
        // Immutable headers (redirect responses): the extra header is informational only.
      }
    }
    if (trace.key) {
      const outcome = response.status >= 400 ? (failed ?? (await failureFromBody(response))) : { code: null, fields: [] };
      await recordApiRequest({
        apiClientId: trace.key.clientId,
        apiKeyId: trace.key.keyId,
        method: request.method,
        path: loggablePath(request.url),
        status: response.status,
        errorCode: outcome.code,
        errorFields: outcome.fields,
        requestId,
        durationMs: performance.now() - startedAt,
      });
    }
    return response;
  };
}
