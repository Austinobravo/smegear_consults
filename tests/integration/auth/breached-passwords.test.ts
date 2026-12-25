import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Turn the check on for this file, against a stand-in for the range API (never the real one).
const BREACH_API = vi.hoisted(() => {
  process.env.PASSWORD_BREACH_CHECK = "true";
  process.env.PASSWORD_BREACH_API_URL = "https://breach.test";
  return "https://breach.test";
});

import { completePasswordSetup } from "@/modules/administration/staff-management.service";
import { createAdminAccount, StaffAccountError } from "@/modules/administration/staff.service";
import { startAdminChallenge } from "@/modules/authentication/admin-auth.service";
import {
  authenticateCustomer,
  getCustomerProfile,
  registerCustomer,
  requestPasswordReset,
  resetPassword,
} from "@/modules/authentication/customer-auth.service";

import { tokenFrom, uniqueEmail, uniqueMeta, setupTestDatabase } from "../../support/test-db";

const t = setupTestDatabase();

const sha1 = (value: string) => createHash("sha1").update(value, "utf8").digest("hex").toUpperCase();
/** Passwords the stand-in service reports as breached; `down` makes it fail. */
const breached = new Set<string>();
let down = false;
const asked: string[] = [];

const realFetch = globalThis.fetch;
beforeAll(() => {
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(BREACH_API)) return realFetch(input, init);
    asked.push(url);
    if (down) throw new TypeError("fetch failed");
    const prefix = url.split("/range/")[1]!;
    const lines = [...breached].map(sha1).filter((h) => h.startsWith(prefix)).map((h) => `${h.slice(5)}:7`);
    return new Response([...lines, "0018A45C4D1DEF81644B54AB7F969B88D65:0"].join("\r\n"));
  });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  breached.clear();
  down = false;
  asked.length = 0;
});

const GOOD = "a long and memorable phrase";
const LEAKED = "leaked password phrase 1";

describe("customers: new passwords", () => {
  it("refuses a breached password at sign-up, without creating anything or revealing the address", async () => {
    breached.add(LEAKED);
    const email = uniqueEmail();
    const result = await registerCustomer({ fullName: "Ada Obi", email, password: LEAKED, acceptTerms: true }, uniqueMeta());
    expect(result).toEqual({ ok: false, reason: "breached_password" });
    expect(await t.prisma.user.count({ where: { email } })).toBe(0);
    // Only the 5-character prefix left the server.
    expect(asked).toEqual([`${BREACH_API}/range/${sha1(LEAKED).slice(0, 5)}`]);
  });

  it("lets the password through when the service is down", async () => {
    down = true;
    breached.add(LEAKED);
    const email = uniqueEmail();
    expect(await registerCustomer({ fullName: "Ada Obi", email, password: LEAKED, acceptTerms: true }, uniqueMeta())).toEqual({ ok: true });
    expect(await t.prisma.user.count({ where: { email } })).toBe(1);
  });

  it("refuses a breached password on reset without using up the link", async () => {
    const email = uniqueEmail();
    await registerCustomer({ fullName: "Ada Obi", email, password: GOOD, acceptTerms: true }, uniqueMeta());
    await requestPasswordReset(email, uniqueMeta());
    const token = tokenFrom(t.lastMailTo(email));
    breached.add(LEAKED);
    expect(await resetPassword(token, LEAKED, uniqueMeta())).toEqual({ ok: false, reason: "breached_password" });
    // Same link, safe password: works.
    expect(await resetPassword(token, "a different safe phrase", uniqueMeta())).toEqual({ ok: true });
  });
});

describe("customers: existing passwords at sign-in", () => {
  it("signs in, flags the account and asks for a change; a reset clears the flag", async () => {
    const email = uniqueEmail();
    await registerCustomer({ fullName: "Ada Obi", email, password: LEAKED, acceptTerms: true }, uniqueMeta());
    breached.add(LEAKED); // leaked after they chose it

    const signedIn = await authenticateCustomer(email, LEAKED, uniqueMeta());
    expect(signedIn.ok).toBe(true);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.passwordBreachedAt).not.toBeNull();
    expect((await getCustomerProfile(user.id))?.passwordBreached).toBe(true);
    expect(await t.prisma.auditLog.count({ where: { action: "customer.password_breached", entityId: user.id } })).toBe(1);

    // The service being down later does not clear (or set) the flag.
    down = true;
    expect((await authenticateCustomer(email, LEAKED, uniqueMeta())).ok).toBe(true);
    expect((await getCustomerProfile(user.id))?.passwordBreached).toBe(true);
    down = false;

    await requestPasswordReset(email, uniqueMeta());
    expect(await resetPassword(tokenFrom(t.lastMailTo(email)), "a different safe phrase", uniqueMeta())).toEqual({ ok: true });
    expect((await getCustomerProfile(user.id))?.passwordBreached).toBe(false);
  });

  it("does not check or flag on a wrong password", async () => {
    const email = uniqueEmail();
    await registerCustomer({ fullName: "Ada Obi", email, password: GOOD, acceptTerms: true }, uniqueMeta());
    breached.add("wrong but leaked phrase");
    asked.length = 0;
    expect((await authenticateCustomer(email, "wrong but leaked phrase", uniqueMeta())).ok).toBe(false);
    expect(asked).toEqual([]);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { email } })).passwordBreachedAt).toBeNull();
  });
});

describe("staff", () => {
  it("stops sign-in with a breached password, sends no code and emails a set-password link", async () => {
    const email = uniqueEmail("staff");
    const { id } = await createAdminAccount({ email, fullName: "Bola Staff", roleKey: "REVIEWER", password: LEAKED });
    breached.add(LEAKED);

    const result = await startAdminChallenge(email, LEAKED, uniqueMeta());
    expect(result).toEqual({ ok: false, reason: "password_breached", linkSent: true });
    expect(await t.prisma.adminLoginChallenge.count({ where: { adminUserId: id } })).toBe(0);
    const mail = t.lastMailTo(email);
    expect(mail.subject).toMatch(/choose a new/i);
    expect(mail.text).toContain("/admin/set-password?token=");
    expect(mail.text).not.toContain(LEAKED);

    // The link refuses another breached password, then accepts a safe one; sign-in works again.
    const token = tokenFrom(mail);
    breached.add("another leaked phrase");
    expect(await completePasswordSetup(token, "another leaked phrase", uniqueMeta())).toEqual({ ok: false, reason: "breached_password" });
    expect(await completePasswordSetup(token, "a fresh staff phrase", uniqueMeta())).toEqual({ ok: true });
    expect((await startAdminChallenge(email, "a fresh staff phrase", uniqueMeta())).ok).toBe(true);
  });

  it("lets staff sign in when the service is down", async () => {
    const email = uniqueEmail("staff");
    await createAdminAccount({ email, fullName: "Bola Staff", roleKey: "REVIEWER", password: LEAKED });
    breached.add(LEAKED);
    down = true;
    expect((await startAdminChallenge(email, LEAKED, uniqueMeta())).ok).toBe(true);
  });

  it("refuses a breached password when creating the first account from the command line", async () => {
    breached.add(LEAKED);
    await expect(createAdminAccount({ email: uniqueEmail("staff"), fullName: "Bola Staff", roleKey: "SUPER_ADMIN", password: LEAKED })).rejects.toBeInstanceOf(
      StaffAccountError,
    );
  });
});
