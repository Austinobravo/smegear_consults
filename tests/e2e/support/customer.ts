import { expect, type Page } from "@playwright/test";

import { linkFrom, waitForMail } from "./mailbox";
import { SLOW } from "./staff";

export const PASSWORD = "a long passphrase for e2e";

/**
 * Makes this page's requests come from an address of their own. The app allows 10 sign-ups an
 * hour per IP; every test runs from the same machine, so without this a full run (both projects,
 * plus CI retries) uses up the limit and later sign-ups fail.
 */
export async function assignOwnIp(page: Page) {
  const part = () => Math.floor(Math.random() * 254) + 1;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
}

export async function registerAndSignIn(page: Page, email: string) {
  await assignOwnIp(page);
  const started = new Date();
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Chidi Okafor");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/register\/check-email$/, SLOW);

  const link = new URL(linkFrom(await waitForMail(email, /Confirm your email address/, started)));
  await page.goto(link.pathname + link.search);
  await page.getByRole("button", { name: "Confirm my email address" }).click();
  await expect(page).toHaveURL(/\/login\?verified=1$/, SLOW);

  await page.getByLabel("Email address").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account$/, SLOW);
}
