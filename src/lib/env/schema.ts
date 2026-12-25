import { z } from "@/lib/zod";

/**
 * Environment contract for SME GEAR.
 *
 * This module is intentionally free of `server-only` so the pure parser can be
 * unit tested. Application code must read configuration through
 * `@/lib/env` (which is server-only), never from `process.env` directly.
 */

/** A base64-encoded 32-byte key (AES-256 / HMAC-SHA256 key material). */
const key32 = z
  .string()
  .trim()
  .refine((value) => {
    try {
      return Buffer.from(value, "base64").length === 32;
    } catch {
      return false;
    }
  }, "must be a base64-encoded 32-byte key (generate with: openssl rand -base64 32)");

/** A high-entropy secret used for signing (Auth.js, cron). */
const secret = z.string().trim().min(32, "must be at least 32 characters");

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/**
 * Previous encryption keys kept for decryption during key rotation.
 * Format: "keyId:base64key,keyId:base64key".
 */
const previousKeys = z
  .string()
  .trim()
  .optional()
  .transform((value, ctx) => {
    if (!value) return [] as { id: string; key: string }[];
    const entries = value.split(",").map((pair) => pair.trim()).filter(Boolean);
    const parsed: { id: string; key: string }[] = [];
    for (const entry of entries) {
      const separator = entry.indexOf(":");
      const id = entry.slice(0, separator);
      const key = entry.slice(separator + 1);
      if (separator < 1 || !/^[a-z0-9-]{1,32}$/i.test(id) || !key32.safeParse(key).success) {
        ctx.addIssue({
          code: "custom",
          message: 'each entry must be "keyId:base64-32-byte-key"',
        });
        return z.NEVER;
      }
      parsed.push({ id, key });
    }
    return parsed;
  });

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    // Application
    APP_BASE_URL: z.url(),
    /** `staging` labels the site and every email as a test environment and stops search engines indexing it. */
    APP_ENVIRONMENT: z.enum(["production", "staging"]).default("production"),
    NEXTAUTH_URL: z.url().optional(),

    // Database
    DATABASE_URL: z
      .string()
      .trim()
      .refine((v) => /^postgres(ql)?:\/\//.test(v), "must be a postgresql:// connection string"),
    /** Connections per server instance. Lower it on serverless hosts or small databases. */
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    // Authentication: separate secrets so customer and admin tokens can never be swapped.
    AUTH_SECRET: secret,
    ADMIN_AUTH_SECRET: secret,

    // Cryptography
    ENCRYPTION_KEY: key32,
    ENCRYPTION_KEY_ID: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{1,32}$/i, "letters, digits and dashes only")
      .default("k1"),
    ENCRYPTION_KEYS_PREVIOUS: previousKeys,
    BLIND_INDEX_KEY: key32,
    TOKEN_PEPPER: key32,
    API_KEY_PEPPER: key32,

    // Background jobs (outbox, cleanup) are triggered by a scheduler presenting this secret.
    CRON_SECRET: secret,

    // SMTP (Nodemailer)
    SMTP_HOST: optionalString,
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z.stringbool().default(false),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    // A bare address, or the common `"Name" <address>` form (only the address is kept; the name comes from MAIL_FROM_NAME).
    MAIL_FROM: z.preprocess(
      (value) => (typeof value === "string" ? (/<([^<>]+)>\s*$/.exec(value)?.[1] ?? value).trim() : value),
      z.email().optional(),
    ),
    MAIL_FROM_NAME: z.string().trim().min(1).default("SME GEAR"),

    // Cloudinary (private document storage)
    CLOUDINARY_CLOUD_NAME: optionalString,
    CLOUDINARY_API_KEY: optionalString,
    CLOUDINARY_API_SECRET: optionalString,
    CLOUDINARY_FOLDER: z
      .string()
      .trim()
      .regex(/^[a-z0-9_-]+$/i)
      .default("smegear"),

    // Uploads. Kept below the 10MB body buffer Next.js applies when proxy runs.
    UPLOAD_MAX_FILE_BYTES: z.coerce
      .number()
      .int()
      .min(100 * 1024)
      .max(9 * 1024 * 1024)
      .default(8 * 1024 * 1024),
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    STAGED_UPLOAD_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),

    // Breached-password check (Have I Been Pwned "Pwned Passwords", k-anonymity range API):
    // only the first 5 characters of the password's SHA-1 hash leave the server. Free, no key.
    PASSWORD_BREACH_CHECK: z.stringbool().default(true),
    PASSWORD_BREACH_API_URL: z.url().default("https://api.pwnedpasswords.com"),

    // WhatsApp (Meta Cloud API, direct). Off unless enabled; the site works the same without it.
    WHATSAPP_ENABLED: z.stringbool().default(false),
    /** `mock`: nothing reaches Meta; sends succeed with made-up ids (development and tests only). */
    WHATSAPP_MODE: z.enum(["live", "mock"]).default("live"),
    WHATSAPP_ACCESS_TOKEN: optionalString,
    WHATSAPP_PHONE_NUMBER_ID: optionalString,
    WHATSAPP_BUSINESS_ACCOUNT_ID: optionalString,
    WHATSAPP_APP_SECRET: optionalString,
    WHATSAPP_VERIFY_TOKEN: optionalString,
    WHATSAPP_API_VERSION: z
      .string()
      .trim()
      .regex(/^v\d+\.\d+$/, 'must look like "v26.0"')
      .default("v26.0"),
    /** The business's WhatsApp number in international form (+234…), for the "message us" link customers use to connect. */
    WHATSAPP_BUSINESS_NUMBER: z.preprocess(
      (value) => (typeof value === "string" ? value.replace(/[\s\-().]/g, "") : value),
      z.string().regex(/^\+[1-9]\d{7,14}$/, "must be an international number such as +2348031234567").optional(),
    ),
    WHATSAPP_GRAPH_URL: z.url().default("https://graph.facebook.com"),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_SECRET === env.ADMIN_AUTH_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["ADMIN_AUTH_SECRET"],
        message: "must differ from AUTH_SECRET",
      });
    }
    const keys = [env.ENCRYPTION_KEY, env.BLIND_INDEX_KEY, env.TOKEN_PEPPER, env.API_KEY_PEPPER];
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({
        code: "custom",
        path: ["ENCRYPTION_KEY"],
        message: "ENCRYPTION_KEY, BLIND_INDEX_KEY, TOKEN_PEPPER and API_KEY_PEPPER must all differ",
      });
    }

    if (env.NODE_ENV !== "production") return;

    if (env.WHATSAPP_MODE === "mock") {
      ctx.addIssue({ code: "custom", path: ["WHATSAPP_MODE"], message: "must be live in production" });
    }

    // Production: integrations are mandatory and transport must be secure.
    const required = [
      "SMTP_HOST",
      "SMTP_USER",
      "SMTP_PASS",
      "MAIL_FROM",
      "CLOUDINARY_CLOUD_NAME",
      "CLOUDINARY_API_KEY",
      "CLOUDINARY_API_SECRET",
    ] as const;
    for (const name of required) {
      if (!env[name]) {
        ctx.addIssue({ code: "custom", path: [name], message: "is required in production" });
      }
    }
    // Plain http is allowed only for loopback, so the production build can be tested locally.
    const base = new URL(env.APP_BASE_URL);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    if (base.protocol !== "https:" && !loopback) {
      ctx.addIssue({
        code: "custom",
        path: ["APP_BASE_URL"],
        message: "must use https in production",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "EnvValidationError";
  }
}

/**
 * Parses an environment record. Error messages name the variable and the
 * rule only; they never echo values, so secrets cannot leak into logs.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // Dotenv files commonly contain `KEY=` lines; an empty value means "unset",
  // so defaults apply and optional values stay undefined.
  const normalized = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value.trim() !== ""),
  );
  const result = envSchema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const name = issue.path.join(".") || "(root)";
      const message =
        issue.code === "invalid_type" && issue.input === undefined ? "is required" : issue.message;
      return `${name} ${message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}

/** Integration availability helpers (non-production may run without them). */
export function isSmtpConfigured(env: Env): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM);
}

export function isCloudinaryConfigured(env: Env): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}
