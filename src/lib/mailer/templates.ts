import { siteConfig } from "@/config/site";

/**
 * Transactional email templates. Rules:
 * - Every interpolated value is HTML-escaped.
 * - No NIN, BVN, bank details or document links ever appear in an email.
 * - Links point only at APP_BASE_URL and expire.
 */

export type RenderedEmail = { subject: string; text: string; html: string };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const BRAND = "#1e2c87";

export function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
        <tr><td style="background:${BRAND};padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold">${escapeHtml(siteConfig.name)}</td></tr>
        <tr><td style="padding:28px;font-size:15px;line-height:1.6">${bodyHtml}</td></tr>
        <tr><td style="padding:16px 28px;background:#f8fafc;color:#64748b;font-size:12px;line-height:1.5">
          ${escapeHtml(siteConfig.name)}: ${escapeHtml(siteConfig.tagline)}.<br>
          We will never ask for your NIN, BVN, bank details or password by email.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function button(url: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:${BRAND};color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:#64748b">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${escapeHtml(url)}</span></p>`;
}

export const greeting = (name: string) => `Hello ${name.split(" ")[0] || "there"},`;

export function verificationEmail({ name, url, expiresHours }: { name: string; url: string; expiresHours: number }): RenderedEmail {
  const subject = `Confirm your email address for ${siteConfig.name}`;
  return {
    subject,
    text: `${greeting(name)}\n\nConfirm your email address to finish setting up your ${siteConfig.name} account:\n${url}\n\nThis link expires in ${expiresHours} hours. If you did not create an account, you can ignore this email.`,
    html: layout(
      subject,
      `<p>${escapeHtml(greeting(name))}</p><p>Confirm your email address to finish setting up your ${escapeHtml(siteConfig.name)} account.</p>${button(url, "Confirm email address")}<p>This link expires in ${expiresHours} hours. If you did not create an account, you can ignore this email.</p>`,
    ),
  };
}

export function passwordResetEmail({ name, url, expiresMinutes }: { name: string; url: string; expiresMinutes: number }): RenderedEmail {
  const subject = `Reset your ${siteConfig.name} password`;
  return {
    subject,
    text: `${greeting(name)}\n\nWe received a request to reset your password. Choose a new one here:\n${url}\n\nThis link expires in ${expiresMinutes} minutes and can be used once. If you did not ask for this, ignore this email: your password stays the same.`,
    html: layout(
      subject,
      `<p>${escapeHtml(greeting(name))}</p><p>We received a request to reset your password.</p>${button(url, "Choose a new password")}<p>This link expires in ${expiresMinutes} minutes and can be used once. If you did not ask for this, ignore this email: your password stays the same.</p>`,
    ),
  };
}

export function passwordChangedEmail({ name }: { name: string }): RenderedEmail {
  const subject = `Your ${siteConfig.name} password was changed`;
  const body = `Your password was just changed and you have been signed out on all devices. If this was not you, reset your password straight away and contact us.`;
  return {
    subject,
    text: `${greeting(name)}\n\n${body}`,
    html: layout(subject, `<p>${escapeHtml(greeting(name))}</p><p>${escapeHtml(body)}</p>`),
  };
}

export function staffInviteEmail({ name, url, expiresHours, invitedBy }: { name: string; url: string; expiresHours: number; invitedBy: string }): RenderedEmail {
  const subject = `Set up your ${siteConfig.name} staff account`;
  const intro = `${invitedBy} has given you a staff account on ${siteConfig.name}. Choose your password to finish setting it up.`;
  const after = `This link expires in ${expiresHours} hours and can be used once. When you sign in, we will also email you a code each time. If you were not expecting this, ignore this email and tell us.`;
  return {
    subject,
    text: `${greeting(name)}\n\n${intro}\n${url}\n\n${after}`,
    html: layout(subject, `<p>${escapeHtml(greeting(name))}</p><p>${escapeHtml(intro)}</p>${button(url, "Choose my password")}<p>${escapeHtml(after)}</p>`),
  };
}

export function staffPasswordBreachedEmail({ name, url, expiresHours }: { name: string; url: string; expiresHours: number }): RenderedEmail {
  const subject = `Choose a new ${siteConfig.name} staff password`;
  const intro = `Your staff password has appeared in a data breach on another website, so it can no longer be used to sign in to ${siteConfig.name}. Nobody got it from ${siteConfig.name}, but leaked passwords are tried everywhere. Choose a new one that you do not use anywhere else.`;
  const after = `This link expires in ${expiresHours} hours and can be used once. If you did not just try to sign in, someone else may know your password: choose a new one now and tell an administrator.`;
  return {
    subject,
    text: `${greeting(name)}\n\n${intro}\n${url}\n\n${after}`,
    html: layout(subject, `<p>${escapeHtml(greeting(name))}</p><p>${escapeHtml(intro)}</p>${button(url, "Choose a new password")}<p>${escapeHtml(after)}</p>`),
  };
}

export function adminOtpEmail({ name, code, expiresMinutes }: { name: string; code: string; expiresMinutes: number }): RenderedEmail {
  // The code is deliberately left out of the subject, which shows on lock screens.
  const subject = `Your ${siteConfig.name} staff sign-in code`;
  return {
    subject,
    text: `${greeting(name)}\n\nYour sign-in code is ${code}\n\nIt expires in ${expiresMinutes} minutes. Never share it: ${siteConfig.name} staff will never ask you for it. If you did not try to sign in, change your password and tell an administrator.`,
    html: layout(
      subject,
      `<p>${escapeHtml(greeting(name))}</p><p>Your sign-in code is:</p><p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:${BRAND};margin:16px 0">${escapeHtml(code)}</p><p>It expires in ${expiresMinutes} minutes. Never share it: ${escapeHtml(siteConfig.name)} staff will never ask you for it.</p><p>If you did not try to sign in, change your password and tell an administrator.</p>`,
    ),
  };
}

export function accountExistsEmail({
  name,
  signInUrl,
  resetUrl,
}: {
  name: string;
  signInUrl: string;
  resetUrl: string;
}): RenderedEmail {
  const subject = `You already have a ${siteConfig.name} account`;
  return {
    subject,
    text: `${greeting(name)}\n\nSomeone tried to create a ${siteConfig.name} account with this email address, but you already have one.\n\nSign in: ${signInUrl}\nForgot your password? ${resetUrl}\n\nIf this was not you, you can ignore this email.`,
    html: layout(
      subject,
      `<p>${escapeHtml(greeting(name))}</p><p>Someone tried to create a ${escapeHtml(siteConfig.name)} account with this email address, but you already have one.</p>${button(signInUrl, "Sign in")}<p>Forgot your password? <a href="${escapeHtml(resetUrl)}">Reset it here</a>.</p><p>If this was not you, you can ignore this email.</p>`,
    ),
  };
}

/**
 * A contact-form message, sent to the business inbox (reply-to is the sender).
 * The visitor's text is escaped and shown as written.
 */
export function contactMessageEmail(input: {
  name: string;
  email: string;
  phone?: string;
  service?: string;
  message: string;
}): RenderedEmail {
  // Line breaks would let a name inject extra headers into some mail clients' views; flatten them.
  const name = input.name.replace(/[\r\n]+/g, " ");
  const subject = `Website enquiry from ${name}`;
  const rows: [string, string][] = [
    ["Name", name],
    ["Email", input.email],
    ...(input.phone ? ([["Phone", input.phone]] as [string, string][]) : []),
    ...(input.service ? ([["Service", input.service]] as [string, string][]) : []),
  ];
  const text = `${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\n${input.message}\n\nReply to this email to answer ${name} directly.`;
  const table = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top">${escapeHtml(label)}</td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  return {
    subject,
    text,
    html: layout(
      subject,
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:16px">${table}</table><p style="white-space:pre-wrap;margin:0">${escapeHtml(input.message)}</p><p style="font-size:13px;color:#64748b;margin-top:20px">Reply to this email to answer ${escapeHtml(name)} directly.</p>`,
    ),
  };
}
