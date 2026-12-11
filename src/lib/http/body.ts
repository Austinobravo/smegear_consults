/**
 * Request body reading that never throws to the framework and never buffers
 * more than the limit: Content-Length is checked first, and the stream is
 * counted as it is read, because the header can be absent or wrong.
 */

export type BodyFailure = { ok: false; status: 400 | 413 | 415; code: string; message: string };

const tooLarge = (maxBytes: number): BodyFailure => ({
  ok: false,
  status: 413,
  code: "PAYLOAD_TOO_LARGE",
  message: `The request is larger than ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
});

export async function readBody(request: Request, maxBytes: number): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | BodyFailure> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge(maxBytes);
  if (!request.body) return { ok: false, status: 400, code: "EMPTY_BODY", message: "Request body is required." };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return tooLarge(maxBytes);
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, code: "BODY_READ_FAILED", message: "The request body could not be read." };
  }
  if (total === 0) return { ok: false, status: 400, code: "EMPTY_BODY", message: "Request body is required." };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/** Allowance for multipart boundaries and the text fields around a file. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/** Reads a `multipart/form-data` body of at most `maxBytes`. */
export async function readMultipart(request: Request, maxBytes: number): Promise<{ ok: true; form: FormData } | BodyFailure> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) {
    return { ok: false, status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "Send the file as multipart/form-data." };
  }
  const body = await readBody(request, maxBytes);
  if (!body.ok) return body;
  try {
    const form = await new Response(body.bytes, { headers: { "content-type": contentType } }).formData();
    return { ok: true, form };
  } catch {
    return { ok: false, status: 400, code: "MALFORMED_BODY", message: "The form data could not be read." };
  }
}
