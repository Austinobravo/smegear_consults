import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { checkPasswordBreach, passwordBreachStatus } from "@/lib/security/breached-passwords";

const sha1 = (value: string) => createHash("sha1").update(value, "utf8").digest("hex").toUpperCase();
const baseUrl = "https://breach.test";

/** A stand-in for the range API that records what it was asked. */
function rangeApi(body: (prefix: string) => string, init: ResponseInit = { status: 200 }) {
  const calls: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (input: string | URL | Request, options?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(options?.headers) });
    return new Response(body(url.split("/range/")[1] ?? ""), init);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("breached-password check", () => {
  const password = "correct horse battery staple";
  const hash = sha1(password);

  it("sends only the first five characters of the hash, and finds a breached password", async () => {
    const api = rangeApi(() => `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${hash.slice(5)}:12345\r\nFFFF0000000000000000000000000000000:0`);
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: api.fetchImpl })).toBe("breached");
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.url).toBe(`${baseUrl}/range/${hash.slice(0, 5)}`);
    // Neither the password nor the rest of its hash is ever sent.
    expect(api.calls[0]!.url).not.toContain(hash.slice(5));
    expect(api.calls[0]!.url).not.toContain(encodeURIComponent(password));
    expect(api.calls[0]!.headers.get("Add-Padding")).toBe("true");
  });

  it("matches the suffix case-insensitively", async () => {
    const api = rangeApi(() => `${hash.slice(5).toLowerCase()}:2`);
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: api.fetchImpl })).toBe("breached");
  });

  it("says clear when the hash is not listed, and ignores padding entries (count 0)", async () => {
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: rangeApi(() => "0018A45C4D1DEF81644B54AB7F969B88D65:3").fetchImpl })).toBe("clear");
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: rangeApi(() => `${hash.slice(5)}:0`).fetchImpl })).toBe("clear");
  });

  it("says unknown (never blocks) when the service fails, is slow or answers too much", async () => {
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: rangeApi(() => "", { status: 503 }).fetchImpl })).toBe("unknown");
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: failing })).toBe("unknown");
    const slow = ((_: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      })) as typeof fetch;
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: slow, timeoutMs: 20 })).toBe("unknown");
    const huge = rangeApi(() => "A".repeat(600 * 1024));
    expect(await checkPasswordBreach(password, { baseUrl, fetchImpl: huge.fetchImpl })).toBe("unknown");
  });

  it("is switched off in tests by configuration (no network)", async () => {
    expect(await passwordBreachStatus(password)).toBe("unknown");
  });
});
