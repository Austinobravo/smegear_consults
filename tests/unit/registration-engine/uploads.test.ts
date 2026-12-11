import { describe, expect, it } from "vitest";

import {
  acceptAttribute,
  checkFileBeforeUpload,
  DOCUMENT_KINDS,
  extensionOf,
  IMAGE_KINDS,
} from "@/registration-engine/uploads";

const MB = 1024 * 1024;
const opts = { kinds: DOCUMENT_KINDS, maxBytes: 8 * MB };

describe("client-side upload pre-check", () => {
  it("accepts supported documents within the size limit", () => {
    expect(checkFileBeforeUpload({ name: "cac.pdf", size: MB, type: "application/pdf" }, opts)).toEqual({ ok: true });
    expect(checkFileBeforeUpload({ name: "ID.JPEG", size: MB, type: "image/jpeg" }, opts)).toEqual({ ok: true });
    expect(checkFileBeforeUpload({ name: "sig.webp", size: MB, type: "" }, opts)).toEqual({ ok: true });
  });

  it("rejects oversized and empty files", () => {
    expect(checkFileBeforeUpload({ name: "big.pdf", size: 9 * MB, type: "application/pdf" }, opts)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("8 MB"),
    });
    expect(checkFileBeforeUpload({ name: "empty.pdf", size: 0, type: "application/pdf" }, opts).ok).toBe(false);
  });

  it("rejects unsupported extensions, including disguised executables", () => {
    for (const name of ["malware.exe", "doc.docx", "page.html", "image.svg", "invoice.pdf.exe", "noextension"]) {
      expect(checkFileBeforeUpload({ name, size: MB, type: "" }, opts).ok).toBe(false);
    }
  });

  it("rejects a MIME type that contradicts the extension", () => {
    expect(checkFileBeforeUpload({ name: "photo.png", size: MB, type: "text/html" }, opts).ok).toBe(false);
  });

  it("restricts image-only fields to images", () => {
    expect(checkFileBeforeUpload({ name: "passport.pdf", size: MB, type: "application/pdf" }, { kinds: IMAGE_KINDS, maxBytes: 8 * MB }).ok).toBe(false);
  });

  it("builds the accept attribute and parses extensions", () => {
    expect(acceptAttribute(["pdf"])).toBe("application/pdf,.pdf");
    expect(extensionOf("Archive.Tar.PDF")).toBe("pdf");
    expect(extensionOf(".hidden")).toBe("");
  });
});
