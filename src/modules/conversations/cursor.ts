/** Limits and cursors shared by the conversation service and its API contracts. */

export const MESSAGE_MAX_LENGTH = 4000;
export const PAGE_MAX = 50;

/** Opaque cursor: a message's time and id, so equal timestamps never skip a message. */
export function encodeCursor(message: { createdAt: Date; id: string }): string {
  return Buffer.from(`${message.createdAt.toISOString()}|${message.id}`).toString("base64url");
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  const [time, id, extra] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (extra !== undefined || !time || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const createdAt = new Date(time);
  return Number.isNaN(createdAt.getTime()) ? null : { createdAt, id };
}
