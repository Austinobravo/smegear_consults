/**
 * Sent by browser pages to say which of the browser's sessions a request is
 * for, so someone signed in to both portals saves as the right person. It
 * only chooses between sessions the browser already holds, so it grants
 * nothing; without it, a staff session wins where both are allowed.
 */
export const SESSION_HEADER = "x-smegear-session";
/** The same choice for requests that cannot carry headers (an image or a link): `?session=customer`. */
export const SESSION_QUERY = "session";

export type SessionKind = "customer" | "staff";

/** Staff pages live under /admin; every other page belongs to the customer. */
export function sessionKindForPath(pathname: string): SessionKind {
  return pathname === "/admin" || pathname.startsWith("/admin/") ? "staff" : "customer";
}
