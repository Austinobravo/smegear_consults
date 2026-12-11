import { describe, expect, it } from "vitest";

import { readBody, readMultipart } from "@/lib/http/body";

const form = () => {
  const data = new FormData();
  data.set("documentType", "nin_slip");
  data.set("file", new File([new Uint8Array([1, 2, 3])], "a.pdf", { type: "application/pdf" }));
  return data;
};

async function multipartRequest(body: FormData = form()) {
  const encoded = new Request("http://localhost/", { method: "POST", body });
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  return { bytes, contentType: encoded.headers.get("content-type")! };
}

function streamOf(bytes: Uint8Array, chunk = 16) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += chunk) controller.enqueue(bytes.slice(i, i + chunk));
      controller.close();
    },
  });
}

describe("request body limits", () => {
  it("reads a multipart form within the limit", async () => {
    const { bytes, contentType } = await multipartRequest();
    const result = await readMultipart(
      new Request("http://localhost/", { method: "POST", body: bytes, headers: { "content-type": contentType } }),
      10_000,
    );
    expect(result.ok && result.form.get("documentType")).toBe("nin_slip");
    expect(result.ok && (result.form.get("file") as File).size).toBe(3);
  });

  it("rejects the wrong content type, an empty body and malformed multipart", async () => {
    const json = new Request("http://localhost/", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    expect(await readMultipart(json, 10_000)).toMatchObject({ ok: false, status: 415 });

    const empty = new Request("http://localhost/", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" } });
    expect(await readMultipart(empty, 10_000)).toMatchObject({ ok: false, status: 400, code: "EMPTY_BODY" });

    const garbage = new Request("http://localhost/", {
      method: "POST",
      body: "not multipart at all",
      headers: { "content-type": "multipart/form-data; boundary=x" },
    });
    expect(await readMultipart(garbage, 10_000)).toMatchObject({ ok: false, status: 400, code: "MALFORMED_BODY" });
  });

  it("refuses a body declared larger than the limit without reading it", async () => {
    const request = new Request("http://localhost/", {
      method: "POST",
      body: "x",
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": "999999" },
    });
    expect(await readMultipart(request, 10_000)).toMatchObject({ ok: false, status: 413 });
  });

  it("stops reading a stream that exceeds the limit even without Content-Length", async () => {
    const request = new Request("http://localhost/", {
      method: "POST",
      body: streamOf(new Uint8Array(5_000)),
      duplex: "half",
    } as RequestInit);
    expect(await readBody(request, 1_000)).toMatchObject({ ok: false, status: 413 });
  });
});
