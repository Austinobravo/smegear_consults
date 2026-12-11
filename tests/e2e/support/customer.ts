import { expect, type Page } from "@playwright/test";

import { linkFrom, waitForMail } from "./mailbox";
import { SLOW } from "./staff";

export const PASSWORD = "a long passphrase for e2e";

export async function registerAndSignIn(page: Page, email: string) {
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
