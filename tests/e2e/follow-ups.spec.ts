import { expect, test } from "@playwright/test";

import { expectAccessible, SLOW, staffSession, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "changes organisation-wide settings on the e2e server");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("follow-ups", () => {
  test("an admin sees the follow-up views and changes timings, the calendar and holidays", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "followups");

    await page.goto("/admin/follow-ups");
    await expect(page.getByRole("heading", { level: 1, name: "Follow-ups" })).toBeVisible(SLOW);
    const views = page.getByRole("navigation", { name: "Follow-ups" });
    for (const name of ["Mine", "Overdue", "Escalations", "All open", "Waiting on agencies", "Closed"]) {
      await expect(views.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await expectAccessible(page);
    await views.getByRole("link", { name: /^Escalations/ }).click();
    await expect(views.getByRole("link", { name: /^Escalations/ })).toHaveAttribute("aria-current", "page", SLOW);
    await expectAccessible(page);

    await page.getByRole("link", { name: "Timings and calendar" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Follow-up settings" })).toBeVisible(SLOW);
    await expectAccessible(page);
    // The wide timings table scrolls inside its box; the page itself never gets wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && window.innerWidth === window.visualViewport!.width)).toBe(true);

    // A timing for all services, then back to the default.
    const first = page.getByRole("textbox", { name: "Applicant has not acted: first after, hours" });
    await expect(first).toHaveValue("48");
    await first.fill("24");
    await page.getByRole("button", { name: "Save timings" }).click();
    await expect(page.getByText("Timings saved").first()).toBeVisible(SLOW);
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Applicant has not acted: first after, hours" })).toHaveValue("24", SLOW);
    await page.getByRole("button", { name: "Reset Applicant has not acted" }).click();
    await expect(page.getByRole("textbox", { name: "Applicant has not acted: first after, hours" })).toHaveValue("48", SLOW);

    // A declared holiday, added and removed.
    const holidays = page.getByRole("region", { name: "Public holidays" });
    await holidays.getByLabel("Date").fill("2027-03-10");
    await holidays.getByRole("textbox", { name: "Name" }).fill(`Eid-el-Fitr ${testInfo.project.name}`);
    await holidays.getByRole("button", { name: "Add holiday" }).click();
    await expect(holidays.getByRole("listitem").filter({ hasText: `Eid-el-Fitr ${testInfo.project.name}` })).toBeVisible(SLOW);
    await holidays.getByRole("button", { name: `Remove Eid-el-Fitr ${testInfo.project.name}` }).click();
    await expect(holidays.getByRole("listitem").filter({ hasText: `Eid-el-Fitr ${testInfo.project.name}` })).toHaveCount(0, SLOW);
    await expectAccessible(page);
    await context.close();
  });
});
