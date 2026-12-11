import { describe, expect, it } from "vitest";
import { z } from "zod";

import { readJson, readQuery } from "@/lib/api/body";
import { ApiError } from "@/lib/api/errors";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";

const schema = z.strictObject({ name: z.string().min(1) });
const post = (body: BodyInit | null, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://localhost/api", { method: "POST", body, headers });

async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, code: error.code, errors: error.options.errors };
    throw error;
  }
  throw new Error("expected an ApiError");
}

describe("readJson", () => {
  it("parses a valid body", async () => {
    expect(await readJson(post('{"name":"Amina"}'), schema)).toEqual({ name: "Amina" });
    expect(await readJson(post('{"name":"x"}', { "content-type": "application/json; charset=utf-8" }), schema)).toEqual({ name: "x" });
  });

  it("rejects missing, malformed, mistyped and unexpected bodies", async () => {
    expect(await errorOf(readJson(post(null, {}), schema))).toMatchObject({ status: 400, code: "EMPTY_BODY" });
    expect(await errorOf(readJson(post("   "), schema))).toMatchObject({ status: 400, code: "EMPTY_BODY" });
    expect(await errorOf(readJson(post("{oops"), schema))).toMatchObject({ status: 400, code: "MALFORMED_JSON" });
    expect(await errorOf(readJson(post("name=x", { "content-type": "text/plain" }), schema))).toMatchObject({ status: 415 });
    expect(await errorOf(readJson(post('{"name":"x","role":"admin"}'), schema))).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
    expect(await errorOf(readJson(post('{"name":""}'), schema))).toMatchObject({ status: 422, errors: [{ path: "name" }] });
  });

  it("refuses bodies over the limit", async () => {
    const big = JSON.stringify({ name: "x".repeat(600 * 1024) });
    expect(await errorOf(readJson(post(big), schema))).toMatchObject({ status: 413 });
  });
});

describe("readQuery", () => {
  const query = z.strictObject({ ...paginationQuery, sort: sortQuery(["createdAt", "reference"], "createdAt"), tag: z.array(z.string()).optional() });
  const read = (qs: string) => readQuery(new Request(`http://localhost/api?${qs}`), query);

  it("applies defaults and coerces numbers", () => {
    expect(read("")).toEqual({ page: 1, pageSize: 20, sort: "-createdAt" });
    expect(read("page=3&pageSize=50&sort=reference")).toMatchObject({ page: 3, pageSize: 50, sort: "reference" });
    expect(read("tag=a&tag=b").tag).toEqual(["a", "b"]);
  });

  it("rejects out-of-range values and unknown parameters", () => {
    for (const qs of ["pageSize=101", "page=0", "page=abc", "sort=password", "admin=true"]) {
      expect(() => read(qs), qs).toThrow(ApiError);
    }
  });
});
