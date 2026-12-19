import { expect, test } from "@playwright/test";

import { registerAndSignIn } from "./support/customer";
import { waitForMail } from "./support/mailbox";
import { expectAccessible, pdf, SLOW, staffSession, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher and storage stand-in");

test.beforeEach(async ({ context }) => watchCsp(context));

test.describe("messages", () => {
  test("an applicant asks a question with a file, staff note and reply, and the applicant reads the reply only", async ({ page, browser }, testInfo) => {
    test.setTimeout(240_000);
    const baseURL = testInfo.project.use.baseURL!;
    const email = `e2e.messages.${testInfo.project.name}.${Date.now()}@smegear.test`;
    await registerAndSignIn(page, email);

    // A submitted application to talk about.
    await page.goto("/account/apply/trademark");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Start application" }).click();
    await expect(page).toHaveURL(/\/account\/applications\/[0-9a-f-]{36}\/edit$/, SLOW);
    const applicationId = /applications\/([0-9a-f-]{36})/.exec(page.url())![1]!;
    await page.getByLabel("Proposed trademark name").fill("BRIGHT MORNING");
    await page.getByRole("radio", { name: "No" }).check();
    await page.getByLabel("CAC documents").setInputFiles(pdf("certificate.pdf"));
    await expect(page.getByRole("button", { name: "Remove certificate.pdf" })).toBeVisible(SLOW);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Phone number").fill("0803 123 4567");
    await page.getByLabel("Company contact address").fill("12 Adeola Odeku Street, Victoria Island, Lagos");
    await page.getByLabel("Business address").fill("12 Adeola Odeku Street, Victoria Island, Lagos");
    await page.getByRole("button", { name: "Review answers" }).click();
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page).toHaveURL(new RegExp(`/account/applications/${applicationId}\\?submitted=1$`), SLOW);

    // The applicant writes, with a file.
    await page.getByRole("link", { name: "Message our team" }).click();
    await expect(page).toHaveURL(new RegExp(`/account/applications/${applicationId}/messages$`), SLOW);
    await expect(page.getByText("No messages yet.")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Is my logo needed as well?");
    await page.getByLabel("Attach a file").setInputFiles(pdf("logo-question.pdf"));
    await page.getByRole("button", { name: "Send" }).click();
    const messages = page.getByRole("list", { name: "Messages" });
    await expect(messages.getByText("Is my logo needed as well?")).toBeVisible(SLOW);
    await expect(messages.getByRole("link", { name: /logo-question\.pdf/ })).toBeVisible(SLOW);
    await expect(messages.getByText("Sending…")).toHaveCount(0, SLOW);

    // Staff find it in the inbox, add a note, and reply.
    const staff = await staffSession(browser, testInfo.project.name, baseURL, "messages");
    const portal = staff.page;
    await portal.goto("/admin/communications?view=needs_reply");
    await expect(portal.getByRole("heading", { level: 1, name: "Communications" })).toBeVisible();
    await portal.getByRole("searchbox", { name: "Search" }).fill(email);
    await portal.getByRole("button", { name: "Search" }).click();
    await portal.getByRole("link", { name: /Chidi Okafor/ }).click();
    await expect(portal).toHaveURL(/\/admin\/communications\/[0-9a-f-]{36}$/, SLOW);
    // Next keeps the inbox mounted but hidden: look inside the conversation only.
    const conversation = portal.getByRole("region", { name: "Chidi Okafor" });
    const thread = conversation.getByRole("list", { name: "Messages" });
    await expect(thread.getByText("Is my logo needed as well?")).toBeVisible();
    await expect(conversation.getByText("Needs reply", { exact: true })).toBeVisible();
    await expectAccessible(portal);

    await portal.getByRole("checkbox", { name: "Internal note" }).check();
    await portal.getByRole("textbox", { name: "Internal note" }).fill("Checked: logo not required for a word mark.");
    await portal.getByRole("button", { name: "Add note" }).click();
    await expect(thread.getByText("Checked: logo not required for a word mark.")).toBeVisible(SLOW);
    await expect(thread.getByText("Internal note · not shown to the applicant")).toBeVisible();

    await portal.getByRole("checkbox", { name: "Internal note" }).uncheck();
    const replied = new Date(Date.now() - 1000);
    await portal.getByRole("textbox", { name: "Message" }).fill("No logo is needed for a word mark.");
    await portal.getByRole("button", { name: "Send" }).click();
    await expect(thread.getByText("No logo is needed for a word mark.")).toBeVisible(SLOW);
    // Wait for the server to confirm it: reloading mid-send would drop it.
    await expect(thread.getByText("Sending…")).toHaveCount(0, SLOW);
    await portal.reload();
    await expect(conversation.getByText("Waiting on applicant", { exact: true })).toBeVisible(SLOW);

    // The applicant is emailed that there is a message, without its text.
    const mail = await waitForMail(email, /New message about/, replied);
    expect(mail.text).not.toContain("No logo is needed");
    expect(mail.text).toContain(`/account/applications/${applicationId}/messages`);

    // The open page picks the reply up by itself; the note never reaches it.
    await expect(messages.getByText("No logo is needed for a word mark.")).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(messages.getByText("No logo is needed for a word mark.")).toBeVisible(SLOW);
    await expect(page.getByText("Checked: logo not required")).toHaveCount(0);

    // Staff resolve it.
    await portal.getByRole("button", { name: "Mark resolved" }).click();
    await expect(portal.getByRole("button", { name: "Reopen" })).toBeVisible(SLOW);
    await staff.context.close();
  });
});
