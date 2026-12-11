import { expect, test } from "@playwright/test";

import { registerAndSignIn } from "./support/customer";
import { cspViolations, expectAccessible, SLOW, staffSession, watchCsp } from "./support/staff";

test.describe("security headers", () => {
  test("pages and API responses carry the security headers, without the framework banner", async ({ request }) => {
    const page = await request.get("/");
    const headers = page.headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"]).toContain("object-src 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["x-powered-by"]).toBeUndefined();

    const api = await request.get("/api/v1/services");
    expect(api.headers()["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    expect(api.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("public pages, sign-in pages and the API docs run with no CSP violations", async ({ page, context }) => {
    test.setTimeout(180_000); // eight full page loads, each waiting for the network to go quiet
    await watchCsp(context);
    for (const path of ["/", "/services", "/services/trademark", "/contact", "/login", "/register", "/admin/login", "/api/docs"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(await cspViolations(page), path).toEqual([]);
    }
    // Swagger UI actually rendered under its own policy.
    await expect(page.getByRole("heading", { name: /SME GEAR/ }).first()).toBeVisible(SLOW);
  });
});

test.describe("privacy and data rights", () => {
  test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher");

  test("a customer downloads their data and asks for deletion; staff delete the account; the session ends", async ({ page, context, browser }, testInfo) => {
    test.setTimeout(180_000);
    await watchCsp(context);
    const email = `e2e.privacy.${testInfo.project.name}.${Date.now()}@smegear.test`;
    await registerAndSignIn(page, email);

    await page.getByRole("link", { name: "Manage your data" }).click();
    await expect(page).toHaveURL(/\/account\/privacy$/, SLOW);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Privacy and your data");
    await expectAccessible(page);

    const download = await page.request.get("/api/v1/me/data-export");
    expect(download.status()).toBe(200);
    expect(((await download.json()) as { account: { email: string } }).account.email).toBe(email);

    await page.getByRole("button", { name: "Ask us to delete my account" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send deletion request" }).click();
    const received = page.getByRole("heading", { name: /^Request DSR-[0-9A-F]{8} received$/ }).or(page.getByText(/^Request DSR-[0-9A-F]{8} received$/).first());
    await expect(received.first()).toBeVisible(SLOW);
    const reference = /DSR-[0-9A-F]{8}/.exec((await received.first().textContent()) ?? "")![0];
    expect(await cspViolations(page)).toEqual([]);

    const staff = await staffSession(browser, testInfo.project.name, testInfo.project.use.baseURL!, "portal");
    await staff.page.goto("/admin/privacy?status=OPEN");
    await expectAccessible(staff.page);
    await staff.page.getByRole("button", { name: `Delete account for ${reference}` }).click();
    await staff.page.getByRole("dialog").getByRole("button", { name: "Delete account" }).click();
    // Wait for the server's answer: while the dialog is open the row is hidden from role queries,
    // so "the button is gone" alone would pass before the deletion has finished.
    await expect(staff.page.getByText(`${reference}: account deleted`).first()).toBeVisible(SLOW);
    await expect(staff.page.getByRole("dialog")).toHaveCount(0, SLOW);
    await expect(staff.page.getByRole("button", { name: `Delete account for ${reference}` })).toHaveCount(0, SLOW);
    await staff.context.close();

    // Their session was deleted with the account.
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login/, SLOW);
  });
});
