/**
 * Checks the SMTP settings: `npm run mail:verify`, or
 * `npm run mail:verify -- --send you@example.com` to also send a test email.
 *
 * Reads .env.local / .env. Prints only the outcome and an error code; the
 * password and the server's replies are never printed.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const { getEnv, isSmtpConfigured } = await import("../src/lib/env");
  const { deliverNow, verifyMailTransport } = await import("../src/lib/mailer");
  const { layout, escapeHtml } = await import("../src/lib/mailer/templates");

  const env = getEnv();
  if (!isSmtpConfigured(env)) {
    console.error("SMTP is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM (see README, Email).");
    process.exitCode = 1;
    return;
  }
  console.log(`Connecting to ${env.SMTP_HOST}:${env.SMTP_PORT} (${env.SMTP_SECURE ? "TLS" : "STARTTLS"}) as ${env.SMTP_USER}…`);
  const verified = await verifyMailTransport();
  if (!verified.ok) {
    const hint = verified.error.code.startsWith("EAUTH")
      ? "The server refused the login: check SMTP_USER and SMTP_PASS (many providers need an app password)."
      : verified.error.code.startsWith("EDNS")
        ? `The host name ${env.SMTP_HOST} could not be found: check SMTP_HOST (your provider's SMTP server name, e.g. smtp.gmail.com).`
        : verified.error.code.startsWith("ESOCKET") || verified.error.code.startsWith("ETIMEDOUT") || verified.error.code.startsWith("ECONNECTION")
        ? "Could not connect: check SMTP_HOST, SMTP_PORT and SMTP_SECURE (465 uses SMTP_SECURE=true, 587 uses false)."
          : "See the error code above.";
    console.error(`Failed (${verified.error.code}). ${hint}`);
    process.exitCode = 1;
    return;
  }
  console.log("Connection and login OK.");

  const flag = process.argv.indexOf("--send");
  if (flag === -1) return;
  const to = process.argv[flag + 1];
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    console.error("Give an address after --send.");
    process.exitCode = 1;
    return;
  }
  const subject = `${env.MAIL_FROM_NAME} test email`;
  const body = "Your SMTP settings work. You can delete this email.";
  const sent = await deliverNow({ to, subject, text: body, html: layout(subject, `<p>${escapeHtml(body)}</p>`) }, { label: "test email" });
  if (sent.ok) console.log("Test email sent.");
  else {
    console.error(`Sending failed (${sent.error.code}).`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`Unexpected failure (${(error as Error)?.name ?? "Error"}).`);
  process.exitCode = 1;
});
