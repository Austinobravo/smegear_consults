import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { verifyMailTransport } from "@/lib/mailer";
import { listOutbox } from "@/modules/notifications/outbox";

/** Checks the SMTP connection and login, and counts emails by delivery state. */
export const GET = defineRoute({ auth: ["admin"], permission: "notifications.manage" }, async ({ requestId }) => {
  const [transport, { counts }] = await Promise.all([verifyMailTransport(), listOutbox({ page: 1, pageSize: 1 })]);
  return success(requestId, {
    transport: transport.ok ? { ok: true, mode: transport.mode, error: null } : { ok: false, mode: null, error: transport.error.code },
    counts,
  });
});
