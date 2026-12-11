import { describe, expect, it } from "vitest";

import { checkFile, safeFilename } from "@/modules/uploads/file-check";
import { DOCUMENT_KINDS, IMAGE_KINDS } from "@/registration-engine/uploads";

import { SAMPLE_FILES } from "../../support/files";

const MAX = 1024 * 1024;
const check = (name: string, data: Uint8Array, declaredType?: string, kinds = DOCUMENT_KINDS) =>
  checkFile({ name, data, declaredType }, { maxBytes: MAX, kinds });

describe("file checks", () => {
  it("accepts each supported format by its signature", async () => {
    expect(await check("photo.png", SAMPLE_FILES.png, "image/png")).toMatchObject({
      ok: true,
      file: { kind: "png", mime: "image/png", format: "png", resourceType: "IMAGE" },
    });
    expect(await check("photo.JPEG", SAMPLE_FILES.jpeg, "image/jpeg")).toMatchObject({ ok: true, file: { kind: "jpeg", format: "jpg" } });
    expect(await check("photo.webp", SAMPLE_FILES.webp, "")).toMatchObject({ ok: true, file: { kind: "webp" } });
    expect(await check("cac.pdf", SAMPLE_FILES.pdf, "application/pdf")).toMatchObject({
      ok: true,
      file: { kind: "pdf", format: "pdf", resourceType: "RAW" },
    });
  });

  it("rejects empty and oversized files", async () => {
    expect(await check("a.pdf", new Uint8Array())).toEqual({ ok: false, reason: "empty" });
    const big = new Uint8Array(MAX + 1);
    big.set(SAMPLE_FILES.pdf);
    expect(await check("a.pdf", big)).toEqual({ ok: false, reason: "too_large" });
  });

  it("rejects unsupported extensions and contents", async () => {
    expect(await check("logo.svg", SAMPLE_FILES.svg)).toEqual({ ok: false, reason: "unsupported_extension" });
    expect(await check("setup.exe", SAMPLE_FILES.exe)).toEqual({ ok: false, reason: "unsupported_extension" });
    expect(await check("noextension", SAMPLE_FILES.pdf)).toEqual({ ok: false, reason: "unsupported_extension" });
    expect(await check("page.pdf", SAMPLE_FILES.html)).toEqual({ ok: false, reason: "unsupported_content" });
    expect(await check("logo.png", SAMPLE_FILES.svg)).toEqual({ ok: false, reason: "unsupported_content" });
  });

  it("rejects a program renamed as a document", async () => {
    expect(await check("cac.pdf", SAMPLE_FILES.exe, "application/pdf")).toEqual({ ok: false, reason: "unsupported_content" });
  });

  it("rejects contents that contradict the extension or declared type", async () => {
    expect(await check("photo.jpg", SAMPLE_FILES.png)).toEqual({ ok: false, reason: "content_mismatch" });
    expect(await check("photo.png", SAMPLE_FILES.png, "application/pdf")).toEqual({ ok: false, reason: "content_mismatch" });
    expect(await check("photo.png", SAMPLE_FILES.png, "application/octet-stream")).toMatchObject({ ok: true });
  });

  it("rejects formats the document does not accept", async () => {
    expect(await check("cac.pdf", SAMPLE_FILES.pdf, "application/pdf", IMAGE_KINDS)).toEqual({ ok: false, reason: "not_accepted" });
  });

  it("rejects PDFs with scripts or encryption", async () => {
    expect(await check("form.pdf", SAMPLE_FILES.pdfWithScript)).toEqual({ ok: false, reason: "unsafe_pdf" });
    expect(await check("locked.pdf", SAMPLE_FILES.pdfEncrypted)).toEqual({ ok: false, reason: "encrypted_pdf" });
  });

  it("keeps only a safe display name", () => {
    expect(safeFilename("C:\\Users\\me\\Desktop\\NIN slip.pdf", "pdf")).toBe("NIN slip.pdf");
    expect(safeFilename("../../etc/passwd.png", "png")).toBe("passwd.png");
    expect(safeFilename('bad<>:"|?*\u0000name.jpg', "jpeg")).toBe("badname.jpg");
    expect(safeFilename("..", "pdf")).toBe("document.pdf");
    expect(safeFilename(`${"a".repeat(300)}.pdf`, "pdf")).toHaveLength(120);
  });
});
