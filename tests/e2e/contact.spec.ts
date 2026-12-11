import { expect, test } from "@playwright/test";

import { waitForMail } from "./support/mailbox";

// Reads the business inbox from the local mail catcher started by tests/e2e/support/server.ts.
test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher");

test.describe("contact form", () => {
  test("shows field errors, then sends the message to the business inbox", async ({ page }, testInfo) => {
    await page.goto("/contact");
    const send = page.getByRole("button", { name: "Send message" });
    await send.click();
    await expect(page.getByText("Please correct the highlighted fields.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveAttribute("aria-invalid", "true");

    const marker = `${testInfo.project.name}-${Date.now()}`;
    const started = new Date();
    await page.getByRole("textbox", { name: "Your name" }).fill("Chidi Okafor");
    await page.getByRole("textbox", { name: "Email address" }).fill(`chidi.${marker}@smegear.test`);
    await page.getByRole("combobox", { name: "Service" }).selectOption("trademark");
    await page.getByRole("textbox", { name: "How can we help?" }).fill(`I want to protect my logo. Ref ${marker}`);
    await page.getByRole("button", { name: "Send again" }).click();

    await expect(page.getByRole("button", { name: "Message sent" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Your message has been sent")).toBeVisible();
    // The form is cleared after a successful send.
    await expect(page.getByRole("textbox", { name: "Your name" })).toHaveValue("");

    const mail = await waitForMail("info@smegear.com", /Website enquiry from Chidi Okafor/, started);
    expect(mail.text).toContain(marker);
    expect(mail.text).toContain("Trademark");
  });
});
