import { expect, type Page, test } from "@playwright/test";

import { registerAndSignIn } from "./support/customer";
import { changeStatus, expectAccessible, pdf, SLOW, staffSession, watchCsp } from "./support/staff";

// Needs the e2e server's mail catcher and storage stand-in.
test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher and storage stand-in");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("customer applications", () => {
  test("apply with an upload, get a correction request, correct and resubmit", async ({ page, browser }, testInfo) => {
    // The whole journey, from sign-up to the issued document.
    test.setTimeout(240_000);
    const baseURL = testInfo.project.use.baseURL!;
    const email = `e2e.apply.${testInfo.project.name}.${Date.now()}@smegear.test`;
    await registerAndSignIn(page, email);
    await expect(page.getByRole("heading", { name: "No applications yet" })).toBeVisible();

    // Start from the service page.
    await page.goto("/services/trademark");
    await page.getByRole("link", { name: "Start application" }).click();
    await expect(page).toHaveURL(/\/account\/apply\/trademark$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Trademark");
    await expectAccessible(page);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Start application" }).click();
    await expect(page).toHaveURL(/\/account\/applications\/[0-9a-f-]{36}\/edit$/, SLOW);
    const applicationId = /applications\/([0-9a-f-]{36})/.exec(page.url())![1]!;

    // Step 1: a missing answer is reported before moving on.
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Proposed trademark name" }).first()).toBeVisible();

    await page.getByLabel("Proposed trademark name").fill("SUNNY HARVST");
    await page.getByRole("radio", { name: "No" }).check();
    await page.getByLabel("CAC documents").setInputFiles(pdf("certificate.pdf"));
    await expect(page.getByRole("button", { name: "Remove certificate.pdf" })).toBeVisible(SLOW);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save and continue" }).click();

    // Step 2.
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Phone number").fill("0803 123 4567");
    await page.getByLabel("Company contact address").fill("12 Adeola Odeku Street, Victoria Island, Lagos");
    await page.getByLabel("Business address").fill("12 Adeola Odeku Street, Victoria Island, Lagos");
    await page.getByRole("button", { name: "Review answers" }).click();

    // Review, then submit.
    await expect(page.getByText("SUNNY HARVST")).toBeVisible();
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page).toHaveURL(new RegExp(`/account/applications/${applicationId}\\?submitted=1$`), SLOW);
    await expect(page.getByText("Application submitted")).toBeVisible();
    // Role queries skip hidden elements: Next keeps the previous page mounted but hidden.
    await expect(page.getByRole("link", { name: "Download certificate.pdf" })).toBeVisible();
    await expectAccessible(page);

    // Staff find it in the portal, accept nothing yet, start the review and ask for two corrections.
    const staff = await staffSession(browser, testInfo.project.name, baseURL, "review");
    const portal = staff.page;
    await portal.goto("/admin/applications");
    await portal.getByRole("searchbox", { name: "Search" }).fill(email);
    await portal.getByRole("button", { name: "Apply filters" }).click();
    await portal.locator(`a[href="/admin/applications/${applicationId}"]`).click();
    await expect(portal).toHaveURL(new RegExp(`/admin/applications/${applicationId}$`), SLOW);
    await expect(portal.getByRole("link", { name: "Open CAC documents" })).toBeVisible();
    await expectAccessible(portal);

    await changeStatus(portal, "Under review");
    await changeStatus(portal, "Action required", async () => {
      await portal.getByLabel("Message to the applicant").fill("Please check the spelling of the mark and send a clearer certificate.");
      await portal.getByRole("checkbox", { name: "CAC documents" }).check();
      await portal.getByRole("textbox", { name: "Note for CAC documents", exact: true }).fill("The scan is unreadable.");
      await portal.getByRole("checkbox", { name: /Proposed trademark name$/ }).check();
      await portal.getByRole("textbox", { name: /^Note for .*Proposed trademark name$/ }).fill("Did you mean HARVEST?");
      await expectAccessible(portal);
    });
    await expect(portal.getByRole("heading", { name: /Waiting on the applicant/ })).toBeVisible(SLOW);

    // The customer sees the request on the dashboard and the application.
    await page.goto("/account");
    await expect(page.getByText("One application needs your corrections")).toBeVisible();
    await page.goto(`/account/applications/${applicationId}`);
    await expect(page.getByText("Please check the spelling of the mark").first()).toBeVisible();
    await expect(page.getByText("Did you mean HARVEST?")).toBeVisible();
    await page.getByRole("link", { name: "Make corrections" }).first().click();
    await expect(page).toHaveURL(/\/edit$/, SLOW);
    await expect(page.getByText("Our team asked for corrections")).toBeVisible();

    // Their earlier answers are kept; fix the flagged ones.
    await expect(page.getByLabel("Proposed trademark name")).toHaveValue("SUNNY HARVST");
    await page.getByLabel("Proposed trademark name").fill("SUNNY HARVEST");
    await page.getByRole("button", { name: "Remove certificate.pdf" }).click();
    await page.getByLabel("CAC documents").setInputFiles(pdf("certificate-clear.pdf"));
    await expect(page.getByRole("button", { name: "Remove certificate-clear.pdf" })).toBeVisible(SLOW);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page.getByLabel("Phone number")).toHaveValue(/0803/);
    await page.getByRole("button", { name: "Review answers" }).click();
    await page.getByRole("button", { name: "Submit corrections" }).click();

    await expect(page).toHaveURL(new RegExp(`/account/applications/${applicationId}\\?resubmitted=1$`), SLOW);
    await expect(page.getByText("Corrections submitted")).toBeVisible();
    await expect(page.getByText("Resubmitted").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Download certificate-clear.pdf" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Download certificate.pdf" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Make corrections" })).toHaveCount(0);

    // Staff accept the new document and approve.
    await portal.goto(`/admin/applications/${applicationId}`);
    await portal.getByRole("button", { name: "Accept CAC documents" }).click();
    await expect(portal.getByRole("button", { name: "Undo review of CAC documents" })).toBeVisible(SLOW);
    await changeStatus(portal, "Under review");
    await changeStatus(portal, "Approved", async () => {
      await portal.getByLabel("Message to the applicant").fill("All checks passed.");
    });
    await expect(portal.getByText("Approved").first()).toBeVisible();

    // Staff attach the document we issue, then complete with the number the agency assigned.
    await portal.getByRole("combobox", { name: "Document", exact: true }).selectOption("trademark_acknowledgement");
    await portal.locator('input[type="file"][name="file"]').setInputFiles(pdf("acknowledgement.pdf"));
    await portal.getByRole("button", { name: "Attach document" }).click();
    await expect(portal.getByRole("link", { name: "Open Acknowledgement / acceptance letter" })).toBeVisible(SLOW);
    await changeStatus(portal, "Completed", async () => {
      await portal.getByRole("textbox", { name: "Trademark application number" }).fill("ng/tm/o/2026/00042");
    });
    await expect(portal.getByText("NG/TM/O/2026/00042").first()).toBeVisible(SLOW);
    await expectAccessible(portal);
    await staff.context.close();

    await page.goto(`/account/applications/${applicationId}`);
    await expect(page.getByText("All checks passed.").first()).toBeVisible();
    const result = page.getByRole("region", { name: "Your registration" });
    await expect(result.getByText("NG/TM/O/2026/00042")).toBeVisible();
    await expect(result.getByRole("link", { name: "Download Acknowledgement / acceptance letter" })).toBeVisible();
    await expectAccessible(page);

    // The document opens through a signed, expiring link.
    const download = await page.request.get(`/api/v1/documents/${await documentId(page)}/download`, { maxRedirects: 0 });
    expect(download.status()).toBe(303);
    const file = await page.request.get(download.headers()["location"]!);
    expect((await file.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

async function documentId(page: Page) {
  const href = await page.getByRole("link", { name: /Download/ }).first().getAttribute("href");
  return /documents\/([0-9a-f-]{36})\/download/.exec(href ?? "")![1]!;
}
