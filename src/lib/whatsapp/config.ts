import type { Env } from "@/lib/env/schema";

/**
 * Whether WhatsApp can be used, and what is missing when it cannot. Pure, so the
 * status page and tests can check any configuration. Problems name variables only,
 * never their values.
 */

export type WhatsAppConfigStatus = {
  enabled: boolean;
  mode: "live" | "mock";
  /** Enabled and nothing missing: messages may be queued and sent. */
  ready: boolean;
  problems: string[];
  apiVersion: string;
  businessNumber: string | null;
};

const ALWAYS = ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_BUSINESS_NUMBER"] as const;
const LIVE = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID"] as const;

export function checkWhatsAppConfig(env: Env): WhatsAppConfigStatus {
  const problems: string[] = [];
  if (env.WHATSAPP_ENABLED) {
    const required = env.WHATSAPP_MODE === "live" ? [...ALWAYS, ...LIVE] : [...ALWAYS];
    for (const name of required) if (!env[name]) problems.push(`${name} is not set`);
    if (env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_VERIFY_TOKEN.length < 16) problems.push("WHATSAPP_VERIFY_TOKEN must be at least 16 characters");
    if (env.WHATSAPP_PHONE_NUMBER_ID && !/^\d+$/.test(env.WHATSAPP_PHONE_NUMBER_ID)) problems.push("WHATSAPP_PHONE_NUMBER_ID must be digits only");
    if (env.WHATSAPP_BUSINESS_ACCOUNT_ID && !/^\d+$/.test(env.WHATSAPP_BUSINESS_ACCOUNT_ID)) problems.push("WHATSAPP_BUSINESS_ACCOUNT_ID must be digits only");
  }
  return {
    enabled: env.WHATSAPP_ENABLED,
    mode: env.WHATSAPP_MODE,
    ready: env.WHATSAPP_ENABLED && problems.length === 0,
    problems,
    apiVersion: env.WHATSAPP_API_VERSION,
    businessNumber: env.WHATSAPP_BUSINESS_NUMBER ?? null,
  };
}
