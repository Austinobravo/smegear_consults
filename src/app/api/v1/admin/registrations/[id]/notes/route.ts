import { readJson } from "@/lib/api/body";
import { notFound } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/route";
import { success } from "@/lib/http/responses";
import { idParams, noteBody } from "@/modules/registrations/contracts";
import { addNote, listNotes } from "@/modules/registrations/review.service";

/** Internal notes on an application, newest first (registrations.read). Never shown to applicants. */
export const GET = defineRoute({ auth: ["admin"], permission: "registrations.read", params: idParams }, async ({ requestId, params }) => {
  const notes = await listNotes(params.id);
  if (!notes) throw notFound();
  return success(requestId, notes);
});

/** Adds an internal note (notes.write). */
export const POST = defineRoute({ auth: ["admin"], permission: "notes.write", params: idParams }, async ({ request, requestId, actor, params, meta }) => {
  const body = await readJson(request, noteBody);
  const note = await addNote({ adminId: actor.adminId, meta, requestId }, params.id, body.body);
  if (!note) throw notFound();
  return success(requestId, note, { status: 201, message: "Note added" });
});
