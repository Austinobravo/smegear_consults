import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  customer: null as null | { kind: "customer"; userId: string; sessionId: string },
  admin: null as null | { kind: "admin"; adminId: string; sessionId: string; permissions: ReadonlySet<string> },
}));
vi.mock("@/lib/auth/session", () => ({
  getCustomer: async () => session.customer,
  getAdmin: async () => session.admin,
}));

import { GET as cleanupGet, POST as cleanupPost } from "@/app/api/cron/cleanup-uploads/route";
import { GET as documentDownload } from "@/app/api/v1/documents/[id]/download/route";
import { GET as uploadDownload } from "@/app/api/v1/uploads/[id]/download/route";
import { DELETE as deleteRoute } from "@/app/api/v1/uploads/[id]/route";
import { POST as uploadRoute } from "@/app/api/v1/uploads/route";
import { setDocumentStorage } from "@/lib/storage";

import { SAMPLE_FILES } from "../../support/files";
import { createMemoryStorage } from "../../support/memory-storage";
import { setupTestDatabase, uniqueEmail } from "../../support/test-db";

const t = setupTestDatabase();
const memory = createMemoryStorage();
const ORIGIN = "http://localhost:3000";

beforeAll(async () => {
  setDocumentStorage(memory.storage);
  const user = await t.prisma.user.create({ data: { email: uniqueEmail("route"), passwordHash: "x", fullName: "Route Tester" } });
  session.customer = { kind: "customer", userId: user.id, sessionId: "s1" };
});
afterAll(() => setDocumentStorage(undefined));

function uploadRequest(
  fields: Record<string, string | File> = {
    documentType: "nin_slip",
    file: new File([SAMPLE_FILES.pdf], "nin.pdf", { type: "application/pdf" }),
  },
  headers: Record<string, string> = { origin: ORIGIN },
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request(`${ORIGIN}/api/v1/uploads`, { method: "POST", body: form, headers });
}

const ctx = <T extends string>(id: T) => ({ params: Promise.resolve({ id }) }) as never;

async function json(response: Response) {
  return (await response.json()) as { success: boolean; code?: string; data?: Record<string, unknown>; errors?: { path: string }[] };
}

describe("POST /api/v1/uploads", () => {
  it("stages a file for a signed-in customer and returns a private 201", async () => {
    const response = await uploadRoute(uploadRequest());
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await json(response);
    expect(body).toMatchObject({ success: true, data: { filename: "nin.pdf", mime: "application/pdf", documentType: "nin_slip" } });
  });

  it("refuses cross-site and anonymous requests", async () => {
    expect((await uploadRoute(uploadRequest(undefined, {}))).status).toBe(403);
    expect((await uploadRoute(uploadRequest(undefined, { origin: "https://evil.example" }))).status).toBe(403);
    const saved = session.customer;
    session.customer = null;
    try {
      expect((await uploadRoute(uploadRequest())).status).toBe(401);
    } finally {
      session.customer = saved;
    }
  });

  it("handles empty, malformed, oversized and incomplete bodies", async () => {
    const empty = new Request(`${ORIGIN}/api/v1/uploads`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "multipart/form-data; boundary=x" },
    });
    expect(await json(await uploadRoute(empty))).toMatchObject({ code: "EMPTY_BODY" });

    const notMultipart = new Request(`${ORIGIN}/api/v1/uploads`, {
      method: "POST",
      body: JSON.stringify({ file: "base64..." }),
      headers: { origin: ORIGIN, "content-type": "application/json" },
    });
    expect((await uploadRoute(notMultipart)).status).toBe(415);

    const huge = new Request(`${ORIGIN}/api/v1/uploads`, {
      method: "POST",
      body: "x",
      headers: { origin: ORIGIN, "content-type": "multipart/form-data; boundary=x", "content-length": String(20 * 1024 * 1024) },
    });
    expect((await uploadRoute(huge)).status).toBe(413);

    const noFile = await uploadRoute(uploadRequest({ documentType: "nin_slip" }));
    expect(noFile.status).toBe(422);
    expect((await json(noFile)).errors?.map((e) => e.path)).toEqual(["file"]);

    const badType = await uploadRoute(
      uploadRequest({ documentType: "../../etc", file: new File([SAMPLE_FILES.pdf], "a.pdf") }),
    );
    expect((await json(badType)).errors?.map((e) => e.path)).toEqual(["documentType"]);

    const extra = await uploadRoute(
      uploadRequest({ documentType: "nin_slip", ownerUserId: "someone-else", file: new File([SAMPLE_FILES.pdf], "a.pdf") }),
    );
    expect(extra.status).toBe(422);
  });

  it("rejects unsupported files with a clear message", async () => {
    const response = await uploadRoute(
      uploadRequest({ documentType: "nin_slip", file: new File([SAMPLE_FILES.exe], "nin.pdf", { type: "application/pdf" }) }),
    );
    expect(response.status).toBe(422);
    expect(await json(response)).toMatchObject({ code: "INVALID_FILE", errors: [{ path: "file" }] });
  });

  it("answers 503 when storage is not configured, and 502 when it fails", async () => {
    setDocumentStorage(null);
    try {
      expect((await uploadRoute(uploadRequest())).status).toBe(503);
    } finally {
      setDocumentStorage(memory.storage);
    }
    memory.state.failPuts = 1;
    expect((await uploadRoute(uploadRequest())).status).toBe(502);
  });
});

describe("upload management and downloads", () => {
  it("redirects the owner to a signed link without caching, then deletes the file", async () => {
    const created = await json(await uploadRoute(uploadRequest()));
    const id = created.data!.id as string;

    const download = await uploadDownload(new Request(`${ORIGIN}/api/v1/uploads/${id}/download`), ctx(id));
    expect(download.status).toBe(303);
    expect(download.headers.get("location")).toMatch(/^https:\/\/storage\.test\//);
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(download.headers.get("referrer-policy")).toBe("no-referrer");

    const crossSite = await deleteRoute(new Request(`${ORIGIN}/api/v1/uploads/${id}`, { method: "DELETE" }), ctx(id));
    expect(crossSite.status).toBe(403);
    const deleted = await deleteRoute(new Request(`${ORIGIN}/api/v1/uploads/${id}`, { method: "DELETE", headers: { origin: ORIGIN } }), ctx(id));
    expect(deleted.status).toBe(204);
    expect((await uploadDownload(new Request(`${ORIGIN}/x`), ctx(id))).status).toBe(404);
    expect((await uploadDownload(new Request(`${ORIGIN}/x`), ctx("not-a-uuid"))).status).toBe(404);
  });

  it("refuses document downloads to staff without documents.read, and anonymous visitors", async () => {
    const id = "0190a0b0-0000-7000-8000-000000000000";
    session.admin = { kind: "admin", adminId: id, sessionId: "a1", permissions: new Set(["registrations.read"]) };
    try {
      expect((await documentDownload(new Request(`${ORIGIN}/x`), ctx(id))).status).toBe(403);
    } finally {
      session.admin = null;
    }
    const saved = session.customer;
    session.customer = null;
    try {
      expect((await documentDownload(new Request(`${ORIGIN}/x`), ctx(id))).status).toBe(401);
    } finally {
      session.customer = saved;
    }
    expect((await documentDownload(new Request(`${ORIGIN}/x`), ctx(id))).status).toBe(404);
  });
});

describe("/api/cron/cleanup-uploads", () => {
  it("requires the cron secret", async () => {
    expect((await cleanupPost(new Request(`${ORIGIN}/api/cron/cleanup-uploads`, { method: "POST" }))).status).toBe(401);
    const wrong = new Request(`${ORIGIN}/api/cron/cleanup-uploads`, { headers: { authorization: "Bearer wrong" } });
    expect((await cleanupGet(wrong)).status).toBe(401);
    const right = new Request(`${ORIGIN}/api/cron/cleanup-uploads`, {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const response = await cleanupGet(right);
    expect(response.status).toBe(200);
    expect((await json(response)).data).toMatchObject({ examined: expect.any(Number), removed: expect.any(Number) });
  });
});
