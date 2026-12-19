import { createHmac, randomInt } from "node:crypto";

import { expect, type Page, test } from "@playwright/test";

import { E2E_PORTS, E2E_WHATSAPP } from "./support/constants";
import { registerAndSignIn } from "./support/customer";
import { expectAccessible, pdf, SLOW, staffSession, watchCsp } from "./support/staff";

test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's stand-in for Meta's Graph API");

test.beforeEach(async ({ context }) => watchCsp(context));

type Sent = { id: string; to: string; type: string; text: string | null; template: string | null };

const sentOnWhatsApp = async (): Promise<Sent[]> => (await fetch(`http://127.0.0.1:${E2E_PORTS.graph}/sent`)).json() as Promise<Sent[]>;

/** Posts a delivery to the webhook signed like Meta's, as Meta would. */
async function deliver(page: Page, value: Record<string, unknown>) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: E2E_WHATSAPP.businessAccountId, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: E2E_WHATSAPP.phoneNumberId }, ...value } }] }],
  });
  const signature = `sha256=${createHmac("sha256", E2E_WHATSAPP.appSecret).update(body).digest("hex")}`;
  const response = await page.request.post("/api/webhooks/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": signature } });
  expect(response.status()).toBe(200);
}

const now = () => String(Math.floor(Date.now() / 1000));
const incoming = (from: string, text: string) => ({
  contacts: [{ wa_id: from, profile: { name: "Chidi" } }],
  messages: [{ from, id: `wamid.e2e.in.${Date.now()}.${randomInt(1e9)}`, timestamp: now(), type: "text", text: { body: text } }],
});

test.describe("whatsapp", () => {
  test("an applicant connects WhatsApp, asks there, and staff reply on WhatsApp with delivery shown", async ({ page, browser }, testInfo) => {
    test.setTimeout(300_000);
    const baseURL = testInfo.project.use.baseURL!;
    const email = `e2e.whatsapp.${testInfo.project.name}.${Date.now()}@smegear.test`;
    const local = `803${String(randomInt(1e7)).padStart(7, "0")}`;
    const waId = `234${local}`;
    await registerAndSignIn(page, email);

    // A submitted application to talk about.
    await page.goto("/account/apply/trademark");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Start application" }).click();
    await expect(page).toHaveURL(/\/account\/applications\/[0-9a-f-]{36}\/edit$/, SLOW);
    const applicationId = /applications\/([0-9a-f-]{36})/.exec(page.url())![1]!;
    await page.getByLabel("Proposed trademark name").fill("GREEN HARBOUR");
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

    // The applicant asks for a code and "sends" it from their phone.
    await page.goto("/account/notifications");
    const card = page.getByRole("region", { name: "WhatsApp" });
    await card.getByRole("button", { name: "Connect WhatsApp" }).click();
    const instruction = card.getByText(/^Connect my SME GEAR account: [A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(instruction).toBeVisible(SLOW);
    await expect(card.getByRole("link", { name: "Open WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348000000001\?text=Connect/);
    await expectAccessible(page);
    // A stranger who only knows the number gets nowhere: a wrong code connects nothing.
    await deliver(page, incoming(waId, "Connect my SME GEAR account: AAAA-BBBB"));
    await deliver(page, incoming(waId, (await instruction.textContent())!));
    await card.getByRole("button", { name: "I have sent it" }).click();
    await expect(card.getByText(`Connected to +234 ${local.slice(0, 3)} ••• ${local.slice(-4)}`)).toBeVisible(SLOW);
    await expect.poll(async () => (await sentOnWhatsApp()).filter((m) => m.to === waId).map((m) => m.text ?? ""), SLOW).toContainEqual(expect.stringMatching(/is now connected/));

    // A question on WhatsApp lands in the application's conversation.
    await deliver(page, incoming(waId, "Can I use my brand colours in the mark?"));

    const staff = await staffSession(browser, testInfo.project.name, baseURL, "whatsapp");
    const portal = staff.page;
    await portal.goto("/admin/settings/whatsapp");
    await expect(portal.getByText("On, using Meta's Graph API v26.0.")).toBeVisible(SLOW);
    await expectAccessible(portal);

    await portal.goto("/admin/communications?view=needs_reply");
    await portal.getByRole("searchbox", { name: "Search" }).fill(email);
    await portal.getByRole("button", { name: "Search" }).click();
    await portal.getByRole("link", { name: /Chidi Okafor/ }).click();
    await expect(portal).toHaveURL(/\/admin\/communications\/[0-9a-f-]{36}$/, SLOW);
    const conversation = portal.getByRole("region", { name: "Chidi Okafor" });
    const thread = conversation.getByRole("list", { name: "Messages" });
    await expect(thread.getByText("Can I use my brand colours in the mark?")).toBeVisible(SLOW);
    await expect(thread.getByText("via WhatsApp")).toBeVisible();
    await expectAccessible(portal);

    // Inside the 24-hour window, the reply can also go to WhatsApp.
    const option = portal.getByRole("checkbox", { name: "Also send on WhatsApp" });
    await expect(option).toBeEnabled();
    await option.check();
    await portal.getByRole("textbox", { name: "Message" }).fill("Yes, colours are fine for a word and logo mark.");
    await portal.getByRole("button", { name: "Send" }).click();
    await expect(thread.getByText("Yes, colours are fine for a word and logo mark.")).toBeVisible(SLOW);
    await expect(thread.getByText(/^Sending…/)).toHaveCount(0, SLOW);

    await expect
      .poll(async () => (await sentOnWhatsApp()).find((m) => m.to === waId && m.text === "Yes, colours are fine for a word and logo mark."), SLOW)
      .toBeTruthy();
    const reply = (await sentOnWhatsApp()).find((m) => m.to === waId && m.text === "Yes, colours are fine for a word and logo mark.")!;
    await portal.reload();
    await expect(thread.getByText("Sent to WhatsApp")).toBeVisible(SLOW);

    // Meta reports it delivered: shown only once Meta says so.
    await deliver(page, { statuses: [{ id: reply.id, status: "delivered", timestamp: now(), recipient_id: waId }] });
    await expect(async () => {
      await portal.reload();
      await expect(thread.getByText("Delivered on WhatsApp")).toBeVisible({ timeout: 2_000 });
    }).toPass(SLOW);

    // The applicant sees both sides in their account too.
    await page.goto(`/account/applications/${applicationId}/messages`);
    const messages = page.getByRole("list", { name: "Messages" });
    await expect(messages.getByText("Yes, colours are fine for a word and logo mark.")).toBeVisible(SLOW);
    await expect(messages.getByText("Can I use my brand colours in the mark?")).toBeVisible();

    // Disconnecting stops WhatsApp; staff then see why they cannot use it.
    await page.goto("/account/notifications");
    await card.getByRole("button", { name: "Disconnect WhatsApp" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
    await expect(card.getByRole("button", { name: "Connect WhatsApp" })).toBeVisible(SLOW);
    await portal.reload();
    await expect(option).toBeDisabled(SLOW);
    await expect(conversation.getByText("The applicant has not connected WhatsApp.")).toBeVisible();
    await staff.context.close();
  });
});
