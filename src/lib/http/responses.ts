import { randomUUID } from "node:crypto";

/**
 * The API response envelope: `{ success, message, data?, errors?, requestId }`.
 * Errors carry a stable `code`; nothing internal (stack traces, Prisma
 * messages) is ever included. Every response is private and uncacheable.
 */

export type FieldError = { path: string; message: string };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" } as const;

/** A request id from a well-formed incoming header, or a new one. */
export function requestIdFrom(request: Request): string {
  const incoming = request.headers.get("x-request-id");
  return incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
}

export function success<T>(
  requestId: string,
  data: T,
  {
    status = 200,
    message = "OK",
    headers = {},
    meta,
  }: { status?: number; message?: string; headers?: Record<string, string>; meta?: Record<string, unknown> } = {},
): Response {
  return Response.json(
    { success: true, message, data, ...(meta ? { meta } : {}), requestId },
    { status, headers: { ...PRIVATE_HEADERS, "X-Request-Id": requestId, ...headers } },
  );
}

export function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
  { errors, headers = {} }: { errors?: FieldError[]; headers?: Record<string, string> } = {},
): Response {
  return Response.json(
    { success: false, message, code, ...(errors ? { errors } : {}), requestId },
    { status, headers: { ...PRIVATE_HEADERS, "X-Request-Id": requestId, ...headers } },
  );
}

export function noContent(requestId: string): Response {
  return new Response(null, { status: 204, headers: { ...PRIVATE_HEADERS, "X-Request-Id": requestId } });
}

/** Sends the browser to a signed, short-lived link without letting it be cached or leak via Referer. */
export function redirectToSignedUrl(requestId: string, url: string): Response {
  return new Response(null, {
    status: 303,
    headers: { ...PRIVATE_HEADERS, Location: url, "Referrer-Policy": "no-referrer", "X-Request-Id": requestId },
  });
}
