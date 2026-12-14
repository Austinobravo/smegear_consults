import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import nodemailer, { type Transporter } from "nodemailer";

import { getEnv, isSmtpConfigured } from "@/lib/env";
import { log } from "@/lib/log";

/**
 * Sends email over SMTP (Nodemailer).
 *
 * Without SMTP settings, and only outside production, messages are written to
 * `.mail/` as HTML files instead, so sign-up and admin login can be tried
 * locally. The environment schema refuses to start production without SMTP.
 * Message contents are never logged.
 */

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where replies go, e.g. the visitor who sent a contact-form message. */
  replyTo?: string;
};
export type MailTransport = {
  send(message: MailMessage & { from: string }): Promise<{ messageId?: string }>;
  /** Checks the connection and credentials without sending anything. */
  verify?(): Promise<void>;
};

let override: MailTransport | null = null;
let smtp: Transporter | null = null;

/** Replaces the transport (tests). Pass null to restore the default. */
export function setMailTransport(transport: MailTransport | null): void {
  override = transport;
}

function smtpTransport(): MailTransport {
  const env = getEnv();
  smtp ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USER!, pass: env.SMTP_PASS! },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message) {
      const info = await smtp!.sendMail(message);
      return { messageId: info.messageId };
    },
    async verify() {
      await smtp!.verify();
    },
  };
}

const DEV_MAIL_DIR = path.join(process.cwd(), ".mail");

const devFileTransport: MailTransport = {
  async verify() {},
  async send(message) {
    await mkdir(DEV_MAIL_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const slug = message.subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    const file = path.join(DEV_MAIL_DIR, `${stamp}-${slug}.html`);
    const header = `<!-- To: ${message.to} | From: ${message.from} | Subject: ${message.subject} -->\n`;
    await writeFile(file, header + message.html, "utf8");
    log.info("mail.saved_locally", { file: `.mail/${path.basename(file)}`, reason: "smtp_not_configured" });
    return { messageId: `dev-${stamp}` };
  },
};

function transport(): MailTransport {
  if (override) return override;
  const env = getEnv();
  if (isSmtpConfigured(env)) return smtpTransport();
  if (env.NODE_ENV === "production") throw new Error("SMTP is not configured");
  return devFileTransport;
}

export async function sendMail(message: MailMessage): Promise<{ messageId?: string }> {
  const env = getEnv();
  const fromAddress = env.MAIL_FROM ?? "no-reply@localhost";
  // A staging copy of the site says so in every subject line, so nobody mistakes a test for a real registration.
  const subject = env.APP_ENVIRONMENT === "staging" ? `[Staging] ${message.subject}` : message.subject;
  return transport().send({ ...message, subject, from: `"${env.MAIL_FROM_NAME.replace(/"/g, "")}" <${fromAddress}>` });
}

// ─── Failure handling ────────────────────────────────────────────────────────

/**
 * What went wrong, without the message text: SMTP errors quote addresses and
 * server replies, so only the error code and SMTP status are ever kept or logged.
 */
export type MailErrorInfo = { code: string; permanent: boolean };

/** Nodemailer codes that will not succeed on retry with the same message. */
const PERMANENT_CODES = new Set(["EENVELOPE", "EMESSAGE"]);

export function classifyMailError(error: unknown): MailErrorInfo {
  const e = (error ?? {}) as { code?: unknown; responseCode?: unknown; name?: unknown };
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : undefined;
  const base = typeof e.code === "string" && /^[A-Z_]{2,32}$/.test(e.code) ? e.code : typeof e.name === "string" ? e.name.slice(0, 40) : "Error";
  const code = responseCode ? `${base} ${responseCode}` : base;
  // The SMTP status decides when there is one: 5xx is a permanent rejection (unknown mailbox, policy),
  // except a failed login, which an operator can fix; 4xx is temporary. Without one, the error code decides.
  const permanent = responseCode !== undefined ? responseCode >= 500 && base !== "EAUTH" : PERMANENT_CODES.has(base);
  return { code, permanent };
}

export type DeliveryResult = { ok: true; messageId?: string } | { ok: false; error: MailErrorInfo };

const RETRY_DELAYS_MS = [400, 1_500];

/**
 * Sends straight away with up to two quick retries for transient failures.
 * For messages that carry a one-time code or link: those must not be stored in
 * the outbox, and the person is waiting for them. Never throws.
 */
export async function deliverNow(message: MailMessage, { label }: { label: string }): Promise<DeliveryResult> {
  let last: MailErrorInfo = { code: "Error", permanent: false };
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const { messageId } = await sendMail(message);
      return { ok: true, messageId };
    } catch (error) {
      last = classifyMailError(error);
      if (last.permanent || attempt === RETRY_DELAYS_MS.length) break;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
  log.warn("mail.delivery_failed", { label, code: last.code });
  return { ok: false, error: last };
}

/** Checks the SMTP connection and login (`npm run mail:verify`, admin mail status). */
export async function verifyMailTransport(): Promise<{ ok: true; mode: "smtp" | "file" } | { ok: false; error: MailErrorInfo }> {
  try {
    const env = getEnv();
    const active = transport();
    await active.verify?.();
    return { ok: true, mode: !override && !isSmtpConfigured(env) ? "file" : "smtp" };
  } catch (error) {
    return { ok: false, error: classifyMailError(error) };
  }
}
