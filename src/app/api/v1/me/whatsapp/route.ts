import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { customerWhatsApp, disconnectWhatsApp } from "@/modules/whatsapp/contacts.service";

/** Whether WhatsApp is available, and the signed-in customer's connected number (masked). */
export const GET = defineRoute({ auth: ["customer"] }, async ({ requestId, actor }) => {
  return success(requestId, await customerWhatsApp(actor.userId));
});

/** Disconnects WhatsApp: the number is unlinked, consent withdrawn, and nothing more is sent to it. Audited. */
export const DELETE = defineRoute({ auth: ["customer"] }, async ({ requestId, actor, meta }) => {
  const disconnected = await disconnectWhatsApp(actor.userId, { meta, requestId });
  return success(requestId, await customerWhatsApp(actor.userId), { message: disconnected ? "WhatsApp disconnected." : "WhatsApp was not connected." });
});
