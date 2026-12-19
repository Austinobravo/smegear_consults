/**
 * Provider failures, classified so the sender knows whether to try again. Codes are
 * Meta's documented error codes; messages never include the response body (it can echo
 * phone numbers) or the access token.
 */

export class WhatsAppProviderError extends Error {
  constructor(
    public readonly code: string,
    public readonly retryable: boolean,
    public readonly providerCode?: number,
  ) {
    super(`WhatsApp provider error: ${code}`);
    this.name = "WhatsAppProviderError";
  }
}

const RATE_LIMIT_CODES = new Set([4, 80007, 130429, 131048, 131056]);

export function classifyProviderError(httpStatus: number, body: unknown): WhatsAppProviderError {
  const error = (body as { error?: { code?: unknown; error_subcode?: unknown } } | null)?.error;
  const code = typeof error?.code === "number" ? error.code : undefined;
  if (httpStatus === 429 || (code !== undefined && RATE_LIMIT_CODES.has(code))) return new WhatsAppProviderError("rate_limited", true, code);
  // A wrong or expired token: fixing it lets the queued messages go, so they wait.
  if (code === 190 || httpStatus === 401) return new WhatsAppProviderError("auth_failed", true, code);
  if (code === 131047) return new WhatsAppProviderError("window_closed", false, code);
  if (code === 131026) return new WhatsAppProviderError("undeliverable", false, code);
  if (code === 131030) return new WhatsAppProviderError("recipient_not_allowed", false, code);
  if (code === 131050) return new WhatsAppProviderError("recipient_stopped_marketing", false, code);
  if (code !== undefined && code >= 132000 && code < 133000) return new WhatsAppProviderError("template_error", false, code);
  if (httpStatus >= 500 || code === 1 || code === 2 || code === 131000 || code === 133004) return new WhatsAppProviderError("provider_unavailable", true, code);
  return new WhatsAppProviderError(`rejected_${code ?? httpStatus}`, false, code);
}
