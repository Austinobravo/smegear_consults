import { expect, test } from "@playwright/test";

import { registerAndSignIn } from "./support/customer";
import { expectAccessible, SLOW, staffSession, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher and storage stand-in");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("notification settings", () => {
  test("an admin switches an email off and back on, chooses their own emails, and checks deliveries", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "settings");

    await page.goto("/admin/settings/notifications");
    await expect(page.getByRole("heading", { level: 1, name: "Notification settings" })).toBeVisible(SLOW);
    // Essential emails cannot be switched off; the WhatsApp message for the same event can.
    const applicants = page.getByRole("region", { name: "Emails to applicants" });
    await expect(applicants.getByRole("checkbox", { name: /Action needed/ })).toBeDisabled();
    await expect(applicants.getByRole("checkbox", { name: /Action needed/ })).toBeChecked();
    const whatsapp = page.getByRole("region", { name: "WhatsApp messages to applicants" });
    await expect(whatsapp.getByRole("checkbox", { name: /Action needed/ })).toBeEnabled();
    await expect(whatsapp.getByRole("checkbox", { name: /Action needed/ })).toBeChecked();
    await expectAccessible(page);

    const review = applicants.getByRole("checkbox", { name: /Review started/ });
    await review.uncheck();
    await expect(applicants.getByText("1 unsaved change")).toBeVisible();
    await applicants.getByRole("button", { name: "Save" }).click();
    await expect(applicants.getByText(/Changed by Test Admin/)).toBeVisible(SLOW);
    await expect(applicants.getByRole("checkbox", { name: /Review started/ })).not.toBeChecked();
    // On a phone the "Saved" toast covers the bottom of the screen.
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    // Back to the default, so other specs see the usual emails.
    await applicants.getByRole("checkbox", { name: /Review started/ }).check();
    await applicants.getByRole("button", { name: "Save" }).click();
    await expect(applicants.getByRole("checkbox", { name: /Review started/ })).toBeChecked(SLOW);
    await expect(applicants.getByText("1 unsaved change")).toHaveCount(0);

    // Personal email copies.
    await page.goto("/admin/notifications");
    await page.getByRole("link", { name: "Email me about…" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Email me about" })).toBeVisible(SLOW);
    await page.getByRole("checkbox", { name: "Every new application" }).check();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("1 unsaved change")).toHaveCount(0, SLOW);
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Every new application" })).toBeChecked(SLOW);
    await expectAccessible(page);

    await page.goto("/admin/deliveries");
    await expect(page.getByRole("heading", { level: 1, name: "Deliveries" })).toBeVisible(SLOW);
    await expect(page.getByRole("heading", { name: "Events not delivered" })).toBeVisible();
    await expectAccessible(page);
    await context.close();
  });

  test("a customer sees their updates and turns off reply emails", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const email = `e2e.notices.${testInfo.project.name}.${Date.now()}@smegear.test`;
    await registerAndSignIn(page, email);
    await page.getByRole("link", { name: "All updates and email settings" }).click();
    await expect(page).toHaveURL(/\/account\/notifications$/, SLOW);
    await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
    await expect(page.getByText("No updates yet")).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("checkbox", { name: "Replies from our team" }).uncheck();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("1 unsaved change")).toHaveCount(0, SLOW);
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Replies from our team" })).not.toBeChecked(SLOW);
  });
});
