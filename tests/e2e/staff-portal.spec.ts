import { expect, test } from "@playwright/test";

import { linkFrom, waitForMail } from "./support/mailbox";
import { expectAccessible, pdf, SLOW, staffDevice, staffSession, staffSignIn, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher and storage stand-in");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("staff portal", () => {
  test("apply for someone without an account, amend the answers, add a note and find it in the audit log", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "portal");
    const guestEmail = `e2e.guest.${testInfo.project.name}.${Date.now()}@smegear.test`;

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome, Test");
    await expectAccessible(page);

    // Start on their behalf.
    await page.goto("/admin/applications/new");
    await expect(page.getByRole("heading", { level: 1, name: "New application" })).toBeVisible();
    await page.getByRole("button", { name: "Start and fill in the form" }).click();
    await expect(page.getByText("Confirm the applicant agreed before you apply for them.")).toBeVisible(SLOW);
    await page.getByLabel("Service").selectOption("trademark");
    await page.getByRole("radio", { name: /Someone without an account/ }).check();
    await page.getByLabel("Applicant's full name").fill("Amina Bello");
    await page.getByLabel("Applicant's email").fill(guestEmail);
    await page.getByRole("checkbox", { name: /asked us to apply for them/ }).check();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Start and fill in the form" }).click();
    await expect(page).toHaveURL(/\/admin\/applications\/[0-9a-f-]{36}\/edit$/, SLOW);
    const applicationId = /applications\/([0-9a-f-]{36})/.exec(page.url())![1]!;

    // The same form and checks as applicants.
    await page.getByLabel("Proposed trademark name").fill("NORTHERN GRAINS");
    await page.getByRole("radio", { name: "No" }).check();
    await page.getByLabel("CAC documents").setInputFiles(pdf("cac.pdf"));
    await expect(page.getByRole("button", { name: "Remove cac.pdf" })).toBeVisible(SLOW);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByLabel("Email address").fill(guestEmail);
    await page.getByLabel("Phone number").fill("0803 765 4321");
    await page.getByLabel("Company contact address").fill("123 Bekaji, Yola, Adamawa");
    await page.getByLabel("Business address").fill("123 Bekaji, Yola, Adamawa");
    await page.getByRole("button", { name: "Review answers" }).click();
    const started = new Date(Date.now() - 1000);
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}\\?submitted=1$`), SLOW);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^[A-Z]+-/);
    await expect(page.getByText("via Staff (Test Admin)")).toBeVisible();
    await expectAccessible(page);

    // The applicant is told we applied for them; the email links nothing they would need an account for.
    const notice = await waitForMail(guestEmail, /We have started your/, started);
    expect(notice.text).toContain("as agreed");

    // Staff correct an answer. Files cannot be changed here.
    await page.getByRole("link", { name: "Edit answers" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}/edit$`), SLOW);
    await expect(page.getByLabel("Proposed trademark name")).toHaveValue("NORTHERN GRAINS");
    await expect(page.getByRole("button", { name: "Remove cac.pdf" })).toHaveCount(0);
    await page.getByLabel("Proposed trademark name").fill("NORTHERN GRAIN CO");
    // Nothing is saved until the end, so the step button only moves on.
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Review answers" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}\\?amended=1$`), SLOW);
    await expect(page.getByRole("definition").filter({ hasText: "NORTHERN GRAIN CO" })).toBeVisible();

    // An internal note.
    await page.getByLabel("New internal note").fill("Applicant called in; prefers email updates.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Applicant called in; prefers email updates." }).first()).toBeVisible(SLOW);

    // The amendment is in the audit log, and the export lists the application.
    await page.goto("/admin/audit?action=registration.amended");
    await expect(page.getByRole("cell", { name: /registration\.amended/ }).first()).toBeVisible();
    await expectAccessible(page);
    const csv = await context.request.get("/api/v1/admin/registrations/export?service=trademark");
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toContain("NORTHERN GRAIN CO");
    await context.close();
  });

  test("invite a colleague, who sets their own password and signs in with only their role's access", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "portal");
    const colleague = `e2e.colleague.${testInfo.project.name}.${Date.now()}@smegear.test`;

    await page.goto("/admin/staff");
    await expectAccessible(page);
    // Tables scroll inside their own box: the page itself never scrolls sideways on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const started = new Date(Date.now() - 1000);
    await page.getByRole("button", { name: "Invite staff" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Full name").fill("Kemi Adeyemi");
    await dialog.getByLabel("Work email").fill(colleague);
    await dialog.getByLabel("Role").selectOption("REVIEWER");
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByRole("cell", { name: `Kemi Adeyemi ${colleague}` })).toBeVisible(SLOW);
    await context.close();

    // The colleague opens the link without being signed in.
    const invite = new URL(linkFrom(await waitForMail(colleague, /Set up your .* staff account/, started)));
    const theirs = await browser.newContext(staffDevice(baseURL));
    await watchCsp(theirs);
    const their = await theirs.newPage();
    await their.goto(invite.pathname + invite.search);
    await expect(their.getByRole("heading", { name: "Set your password" })).toBeVisible();
    await expectAccessible(their);
    const password = "kemi's own long passphrase";
    await their.getByRole("textbox", { name: "New password", exact: true }).fill(password);
    await their.getByRole("textbox", { name: "Confirm new password", exact: true }).fill(password);
    await their.getByRole("button", { name: "Set password" }).click();
    await expect(their).toHaveURL(/\/admin\/login\?passwordSet=1$/, SLOW);

    // The link works once.
    await their.goto(invite.pathname + invite.search);
    await expect(their.getByText("This link cannot be used")).toBeVisible();

    await staffSignIn(their, colleague, password);
    await expect(their.getByRole("heading", { level: 1 })).toHaveText("Welcome, Kemi");
    const nav = their.getByRole("navigation", { name: "Staff portal" });
    await expect(nav.getByRole("link", { name: "Applications" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await their.goto("/admin/staff");
    await expect(their.getByText(/do not have access to staff management/i)).toBeVisible();
    await theirs.close();
  });
});
