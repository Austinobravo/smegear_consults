import { isIP } from "node:net";

/**
 * Who is calling, as far as security logging and rate limiting are concerned.
 *
 * The client IP comes from the first `X-Forwarded-For` entry, which is what
 * the hosting proxy (Vercel, a load balancer, nginx) sets. Behind no proxy the
 * header can be forged, so IP-based limits are always paired with
 * per-account limits that do not depend on it.
 */
export type RequestMeta = { ip: string | null; userAgent: string | null };

const MAX_USER_AGENT = 300;

export function requestMetaFromHeaders(headers: Headers): RequestMeta {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || headers.get("x-real-ip")?.trim() || "";
  const ip = isIP(candidate) ? candidate : null;
  const userAgent = headers.get("user-agent")?.slice(0, MAX_USER_AGENT) || null;
  return { ip, userAgent };
}
