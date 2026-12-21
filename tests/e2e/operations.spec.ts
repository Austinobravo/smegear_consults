import { expect, test } from "@playwright/test";

import { expectAccessible, SLOW, staffSession, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "adds management recipients on the e2e server");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("operations and management alerts", () => {
  test("a super admin reads the operations report, health and alerts, and registers a management recipient", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "operations");

    await page.goto("/admin/operations");
    await expect(page.getByRole("heading", { level: 1, name: "Communications & operations" })).toBeVisible(SLOW);
    for (const name of ["Applications", "Communication", "Follow-ups", "Staff"]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expectAccessible(page);
    // The page never gets wider than the screen; wide tables scroll in their own box.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Filters are a plain form: the range shows in the address and the report.
    const filters = page.getByRole("form", { name: "Filters" });
    await filters.getByLabel("From").fill("2026-01-01");
    await filters.getByLabel("To").fill("2026-01-31");
    await filters.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/from=2026-01-01&to=2026-01-31/, SLOW);
    await expect(page.getByText("Submitted and completed between 2026-01-01 and 2026-01-31")).toBeVisible(SLOW);

    const tabs = page.getByRole("navigation", { name: "Operations" });
    await tabs.getByRole("link", { name: "Health" }).click();
    await expect(tabs.getByRole("link", { name: "Health" })).toHaveAttribute("aria-current", "page", SLOW);
    await expect(page.getByRole("heading", { level: 2, name: "Scheduled jobs" })).toBeVisible();
    await expect(page.getByRole("cell", { name: /Outbox, events and follow-ups/ })).toBeVisible();
    await expectAccessible(page);

    await tabs.getByRole("link", { name: "Alerts to management" }).click();
    await expect(page.getByRole("navigation", { name: "Alerts" })).toBeVisible(SLOW);
    await expectAccessible(page);

    // A recipient with a number and an email: the code to send from that number is shown once saved.
    const name = `Folake ${testInfo.project.name}`;
    await page.goto("/admin/settings/management");
    await expect(page.getByRole("heading", { level: 1, name: "Management alerts" })).toBeVisible(SLOW);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Add recipient" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("textbox", { name: "WhatsApp number" }).fill(testInfo.project.name === "desktop" ? "0803 555 0101" : "0803 555 0202");
    await dialog.getByRole("textbox", { name: "Email" }).fill(`folake.${testInfo.project.name}@example.com`);
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Add recipient" }).click();
    await expect(dialog.getByText(/^Confirm SME GEAR management alerts: [A-Z2-9]{4}-[A-Z2-9]{4}$/)).toBeVisible(SLOW);
    await expect(dialog.getByRole("link", { name: "WhatsApp link to share" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348000000001\?text=/);
    await dialog.getByRole("button", { name: "Done" }).click();

    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row.getByText("Waiting for the code")).toBeVisible(SLOW);
    // The number is masked everywhere after saving.
    await expect(row.getByText(/\+234 803 ••• 0[12]0[12]/)).toBeVisible();

    await row.getByRole("button", { name: `Remove ${name}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveCount(0, SLOW);
    await context.close();
  });
});
