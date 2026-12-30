import { expect, test } from "@playwright/test";

import { linkFrom, waitForMail } from "./support/mailbox";
import { changeStatus, expectAccessible, pdf, SLOW, staffDevice, staffSession, staffSignIn, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher and storage stand-in");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("staff portal", () => {
  test("apply for someone without an account, amend the answers, add a note, take it on, and find it in the audit log", async ({ browser }, testInfo) => {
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

    // Staff correct an answer and replace a file; the file can be opened first to check it.
    await page.getByRole("link", { name: "Edit answers" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}/edit$`), SLOW);
    await expect(page.getByLabel("Proposed trademark name")).toHaveValue("NORTHERN GRAINS");
    const viewLink = page.getByRole("link", { name: /View cac\.pdf/ });
    const viewed = await page.request.get((await viewLink.getAttribute("href"))!);
    expect(viewed.status()).toBe(200);
    expect(viewed.headers()["content-type"]).toBe("application/pdf");
    expect((await viewed.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    await page.getByRole("button", { name: "Remove cac.pdf" }).click();
    await page.getByRole("button", { name: "CAC documents", exact: true }).setInputFiles(pdf("cac-signed.pdf"));
    await expect(page.getByRole("button", { name: "Remove cac-signed.pdf" })).toBeVisible(SLOW);
    await page.getByLabel("Proposed trademark name").fill("NORTHERN GRAIN CO");
    // Nothing is saved until the end, so the step button only moves on.
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Review answers" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}\\?amended=1$`), SLOW);
    await expect(page.getByRole("definition").filter({ hasText: "NORTHERN GRAIN CO" })).toBeVisible();
    // The new file is the current one; the old one is kept in the history.
    await expect(page.getByText("cac-signed.pdf").first()).toBeVisible();

    // An internal note.
    await page.getByLabel("New internal note").fill("Applicant called in; prefers email updates.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Applicant called in; prefers email updates." }).first()).toBeVisible(SLOW);

    // New submissions start in the unassigned queue; the staff member takes it on.
    const responsibility = page.locator("section, div").filter({ has: page.getByRole("heading", { name: "Responsibility" }) }).last();
    await expect(responsibility.getByText("Unassigned", { exact: true })).toBeVisible();
    // "Waiting on: Our team" (not the "Time so far" clocks, which also start with our team).
    await expect(responsibility.getByRole("definition").filter({ hasText: /^Our team/, hasNotText: "·" })).toBeVisible();
    await page.getByRole("button", { name: "Assign to me" }).click();
    await expect(page.getByText("Assigned to you").first()).toBeVisible(SLOW);
    await expect(page.getByRole("combobox", { name: "Assign to" })).toHaveValue(/[0-9a-f-]{36}/, SLOW);
    await expect(page.getByRole("button", { name: "Assign to me" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Assignment history" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: /^Assigned to Test Admin/ })).toBeVisible();
    await expectAccessible(page);

    // "Assigned to: Me" finds it; the bell leads to the staff member's notices.
    await page.goto("/admin/applications?assignee=me&pageSize=100");
    await expect(page.getByRole("link", { name: new RegExp(`^[A-Z]+-`) }).first()).toBeVisible();
    await expect(page.getByRole("row").filter({ has: page.locator(`a[href="/admin/applications/${applicationId}"]`) }).getByRole("cell", { name: "You" })).toBeVisible();
    await page.getByRole("link", { name: /^Notifications/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible(SLOW);
    await expectAccessible(page);

    // The amendment is in the audit log, and the export lists the application.
    await page.goto("/admin/audit?action=registration.amended");
    await expect(page.getByRole("cell", { name: /registration\.amended/ }).first()).toBeVisible();
    await expectAccessible(page);
    const csv = await context.request.get("/api/v1/admin/registrations/export?service=trademark");
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toContain("NORTHERN GRAIN CO");

    // The applicant has no account: when we ask for corrections, staff enter what they send back.
    await page.goto(`/admin/applications/${applicationId}`);
    await changeStatus(page, "Under review");
    await changeStatus(page, "Action required", async () => {
      await page.getByLabel("Message to the applicant").fill("Please send a clearer CAC certificate.");
      await page.getByRole("checkbox", { name: "CAC documents" }).check();
    });
    await page.getByRole("link", { name: "Enter corrections" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}/edit$`), SLOW);
    await expect(page.getByText("Corrections requested from the applicant")).toBeVisible();
    await expect(page.getByLabel("Proposed trademark name")).toHaveValue("NORTHERN GRAIN CO");
    await page.getByRole("button", { name: "Remove cac-signed.pdf" }).click();
    // The corrections screen also has a review note for this document, so the upload is found by its role.
    await page.getByRole("button", { name: "CAC documents", exact: true }).setInputFiles(pdf("cac-clear.pdf"));
    await expect(page.getByRole("button", { name: "Remove cac-clear.pdf" })).toBeVisible(SLOW);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByRole("button", { name: "Review answers" }).click();
    await page.getByRole("button", { name: "Submit corrections" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/applications/${applicationId}\\?resubmitted=1$`), SLOW);
    await expect(page.getByText("Corrections submitted")).toBeVisible();
    await expect(page.getByText("Resubmitted").first()).toBeVisible();
    // Back to review, then a decision.
    await changeStatus(page, "Under review");
    await changeStatus(page, "Approved", async () => {
      await page.getByLabel("Message to the applicant").fill("All checks passed.");
    });
    await expect(page.getByText("Approved").first()).toBeVisible();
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

  test("issue a partner key, then see the partner's requests, failures and applications", async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL!;
    const { context, page } = await staffSession(browser, testInfo.project.name, baseURL, "portal");
    const partnerName = `MarketTest ${testInfo.project.name} ${Date.now()}`;

    await page.goto("/admin/api-keys");
    await page.getByRole("button", { name: "Issue a key" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: /^Partner/ }).selectOption("new");
    await dialog.getByLabel("Partner name").fill(partnerName);
    await dialog.getByLabel("Technical contact email").fill(`e2e.partner.${testInfo.project.name}@smegear.test`);
    await dialog.getByLabel("Key name").fill("Integration test");
    await dialog.getByRole("checkbox", { name: /REGISTRATIONS_WRITE/ }).check();
    await dialog.getByRole("button", { name: "Issue key" }).click();
    const key = (await dialog.getByLabel("New API key").textContent())!.trim();
    expect(key).toMatch(/^smg_live_/);
    await expect(dialog.getByText("Authorization: Bearer <key>")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();

    // The partner calls the API from its own server.
    const partner = await browser.newContext({ baseURL });
    const headers = { Authorization: `Bearer ${key}` };
    expect((await partner.request.get("/api/v1/services", { headers })).status()).toBe(200);
    const consent = { accepted: true, policyVersion: "2026-12" };
    const valid = { serviceSlug: "scuml", applicant: { fullName: "Ada Obi", email: "ada@example.com" }, consent };
    const invalid = { ...valid, submit: true, applicant: { fullName: "Ada Obi", email: "not-an-email" } };
    // No Idempotency-Key, then answers that fail validation.
    expect((await partner.request.post("/api/v1/registrations", { headers, data: valid })).status()).toBe(400);
    expect((await partner.request.post("/api/v1/registrations", { headers: { ...headers, "Idempotency-Key": `e2e-${Date.now()}` }, data: invalid })).status()).toBe(422);
    await partner.close();

    // Newest partner first: its card leads to its activity page.
    await page.getByRole("link", { name: "Activity, files and applications" }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(partnerName, SLOW);
    const requests = page.getByRole("region", { name: "Requests" }).or(page.locator("section[aria-labelledby=activity-heading]"));
    await expect(requests.getByRole("row")).toHaveCount(4); // header + 3 requests
    await expect(requests.getByText("IDEMPOTENCY_KEY_REQUIRED")).toBeVisible();
    await expect(requests.getByText("VALIDATION_FAILED")).toBeVisible();
    await expect(requests.getByText(/applicant\.email/)).toBeVisible();
    await expect(page.getByText("2 failed")).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("link", { name: "Failed only" }).click();
    await expect(requests.getByRole("row")).toHaveCount(3, SLOW);

    await page.getByRole("link", { name: "Their applications" }).click();
    await expect(page.getByRole("link", { name: `Remove the partner filter (${partnerName})` })).toBeVisible(SLOW);
    await expect(page.getByText("No applications match")).toBeVisible();
    await context.close();
  });
});
