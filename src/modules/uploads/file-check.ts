import { fileTypeFromBuffer } from "file-type";

import { extensionOf, FILE_KINDS, type FileKind } from "@/registration-engine/uploads";

/**
 * Server-side file validation. The client's MIME type and file name are never
 * trusted: the format is decided by the file's own signature (magic bytes), and
 * the extension and declared type must agree with it.
 */

export type FileRejection =
  | "empty"
  | "too_large"
  | "unsupported_extension"
  | "unsupported_content"
  | "content_mismatch"
  | "not_accepted"
  | "unsafe_pdf"
  | "encrypted_pdf";

export const REJECTION_MESSAGES: Record<FileRejection, string> = {
  empty: "This file is empty.",
  too_large: "This file is too large.",
  unsupported_extension: "Upload a PDF, JPG, PNG or WebP file.",
  unsupported_content: "This file is not a PDF, JPG, PNG or WebP file.",
  content_mismatch: "The file contents do not match its name or type.",
  not_accepted: "This document does not accept that file type.",
  unsafe_pdf: "This PDF contains scripts or embedded files, which we do not accept. Save it again as a plain PDF.",
  encrypted_pdf: "This PDF is password-protected. Remove the password and upload it again.",
};

export type CheckedFile = {
  kind: FileKind;
  mime: string;
  /** The extension the file is stored under. */
  format: string;
  resourceType: "IMAGE" | "RAW";
  filename: string;
};

const KIND_BY_MIME = new Map(Object.entries(FILE_KINDS).map(([kind, info]) => [info.mime as string, kind as FileKind]));

/**
 * PDF features that run code or carry other files. A scan of the raw bytes is
 * best-effort (compressed object streams can hide names), which is why files
 * are also only ever served as downloads from Cloudinary, never inline from our origin.
 */
const PDF_ACTIVE_CONTENT = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData)\b/;
const PDF_ENCRYPTED = /\/Encrypt\b/;

/** A display name only: no path, no control characters, bounded length. Never used as a storage key. */
export function safeFilename(name: string, kind: FileKind): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const extension = FILE_KINDS[kind].extensions[0];
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : `document.${extension}`;
}

export async function checkFile(
  file: { name: string; declaredType?: string | null; data: Uint8Array },
  options: { maxBytes: number; kinds: readonly FileKind[] },
): Promise<{ ok: true; file: CheckedFile } | { ok: false; reason: FileRejection }> {
  if (file.data.byteLength === 0) return { ok: false, reason: "empty" };
  if (file.data.byteLength > options.maxBytes) return { ok: false, reason: "too_large" };

  const extension = extensionOf(file.name);
  const extensionKind = (Object.keys(FILE_KINDS) as FileKind[]).find((kind) =>
    (FILE_KINDS[kind].extensions as readonly string[]).includes(extension),
  );
  if (!extensionKind) return { ok: false, reason: "unsupported_extension" };

  const detected = await fileTypeFromBuffer(file.data);
  const kind = detected ? KIND_BY_MIME.get(detected.mime) : undefined;
  if (!kind) return { ok: false, reason: "unsupported_content" };
  if (kind !== extensionKind) return { ok: false, reason: "content_mismatch" };

  // Browsers send an empty or generic type for some files; only a contradicting type is rejected.
  const declared = file.declaredType?.split(";")[0]?.trim().toLowerCase();
  if (declared && declared !== "application/octet-stream" && declared !== FILE_KINDS[kind].mime) {
    return { ok: false, reason: "content_mismatch" };
  }
  if (!options.kinds.includes(kind)) return { ok: false, reason: "not_accepted" };

  if (kind === "pdf") {
    const text = Buffer.from(file.data.buffer, file.data.byteOffset, file.data.byteLength).toString("latin1");
    if (PDF_ENCRYPTED.test(text)) return { ok: false, reason: "encrypted_pdf" };
    if (PDF_ACTIVE_CONTENT.test(text)) return { ok: false, reason: "unsafe_pdf" };
  }

  return {
    ok: true,
    file: {
      kind,
      mime: FILE_KINDS[kind].mime,
      format: kind === "jpeg" ? "jpg" : kind,
      resourceType: kind === "pdf" ? "RAW" : "IMAGE",
      filename: safeFilename(file.name, kind),
    },
  };
}
