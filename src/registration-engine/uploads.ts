/**
 * Accepted document formats (isomorphic).
 *
 * The browser check here only gives quick feedback. The server (Phase 6)
 * re-validates every upload by magic bytes, size and extension and never
 * trusts the client-reported MIME type.
 */

export const FILE_KINDS = {
  pdf: { mime: "application/pdf", extensions: ["pdf"], label: "PDF" },
  jpeg: { mime: "image/jpeg", extensions: ["jpg", "jpeg"], label: "JPG" },
  png: { mime: "image/png", extensions: ["png"], label: "PNG" },
  webp: { mime: "image/webp", extensions: ["webp"], label: "WebP" },
} as const;

export type FileKind = keyof typeof FILE_KINDS;

export const IMAGE_KINDS: readonly FileKind[] = ["jpeg", "png", "webp"];
export const DOCUMENT_KINDS: readonly FileKind[] = ["pdf", "jpeg", "png", "webp"];

/** Default per-file limit; the server reads `UPLOAD_MAX_FILE_BYTES`. */
export const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024;

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/** Value for an `<input type="file" accept>` attribute. */
export function acceptAttribute(kinds: readonly FileKind[]): string {
  return kinds
    .flatMap((kind) => [FILE_KINDS[kind].mime, ...FILE_KINDS[kind].extensions.map((ext) => `.${ext}`)])
    .join(",");
}

export function describeKinds(kinds: readonly FileKind[]): string {
  return [...new Set(kinds.map((kind) => FILE_KINDS[kind].label))].join(", ");
}

export type FileCheck = { ok: true } | { ok: false; reason: string };

export function checkFileBeforeUpload(
  file: { name: string; size: number; type: string },
  options: { kinds: readonly FileKind[]; maxBytes: number },
): FileCheck {
  if (file.size === 0) return { ok: false, reason: "This file is empty." };
  if (file.size > options.maxBytes) {
    const mb = Math.floor(options.maxBytes / (1024 * 1024));
    return { ok: false, reason: `This file is too large. The maximum size is ${mb} MB.` };
  }
  const extension = extensionOf(file.name);
  const kind = options.kinds.find((k) => (FILE_KINDS[k].extensions as readonly string[]).includes(extension));
  if (!kind) {
    return { ok: false, reason: `Unsupported file type. Upload ${describeKinds(options.kinds)}.` };
  }
  // Browsers may report an empty type; only reject a type that contradicts the extension.
  if (file.type && file.type !== FILE_KINDS[kind].mime) {
    return { ok: false, reason: `The file contents do not match its .${extension} extension.` };
  }
  return { ok: true };
}
