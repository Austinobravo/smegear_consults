import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { E2E_BREACHED_PASSWORD, e2eAdmin } from "./support/constants";
import { assignOwnIp } from "./support/customer";
import { codeFrom, linkFrom, waitForMail } from "./support/mailbox";

// These flows read emails from the local mail catcher, which only exists when
// Playwright starts tests/e2e/support/server.ts itself.
test.skip(Boolean(process.env.E2E_BASE_URL), "needs the e2e server's mail catcher");

const PASSWORD = "a long passphrase for e2e";
// Submitting hashes a password (Argon2) and may send an email; both projects share one test database connection.
const SUBMIT = { timeout: 20_000 };

function uniqueEmail(project: string) {
  return `e2e.${project}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@smegear.test`;
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const violations = results.violations.map(
    (v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(violations, page.url()).toEqual([]);
}

/** The header's account link; on phones it sits in the menu. */
async function accountLink(page: Page, project: string, name: string) {
  if (project === "mobile") {
    await page.getByRole("button", { name: "Open menu" }).click();
    return page.getByRole("dialog").getByRole("link", { name, exact: true });
  }
  return page.getByRole("banner").getByRole("link", { name, exact: true });
}

/** Open the link from an email on this app, whatever host the email names. */
async function openEmailLink(page: Page, link: string) {
  const url = new URL(link);
  await page.goto(url.pathname + url.search);
}

function trackGsapWarnings(page: Page): string[] {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (/GSAP target/i.test(message.text())) warnings.push(message.text());
  });
  return warnings;
}

test.describe("customer accounts", () => {
  test("auth pages render with one h1 and no accessibility violations", async ({ page }) => {
    for (const path of ["/login", "/register", "/forgot-password", "/admin/login"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expect(page.locator("h1")).toHaveCount(1);
      await expectAccessible(page);
    }
  });

  test("register, confirm the email, sign in, see the account and sign out", async ({ page }, testInfo) => {
    const gsapWarnings = trackGsapWarnings(page);
    await assignOwnIp(page);
    const email = uniqueEmail(testInfo.project.name);
    const started = new Date();

    await page.goto("/register");
    await page.getByLabel("Full name").fill("Amina Bello");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/register\/check-email$/, SUBMIT);

    const confirmation = await waitForMail(email, /Confirm your email address/, started);
    await openEmailLink(page, linkFrom(confirmation));
    await expectAccessible(page);
    await page.getByRole("button", { name: "Confirm my email address" }).click();
    await expect(page).toHaveURL(/\/login\?verified=1$/, SUBMIT);
    await expect(page.getByText("Your email address is confirmed.")).toBeVisible();

    await page.getByLabel("Email address").fill(email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/account$/, SUBMIT);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome, Amina");
    await expectAccessible(page);

    // The account menu links its pages and marks the current one.
    const accountNav = page.getByRole("navigation", { name: "Your account" });
    await expect(accountNav.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    await accountNav.getByRole("link", { name: "Notifications & WhatsApp" }).click();
    await expect(page).toHaveURL(/\/account\/notifications$/);
    await expect(accountNav.getByRole("link", { name: "Notifications & WhatsApp" })).toHaveAttribute("aria-current", "page");
    await accountNav.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/account$/);

    // Signed in, the header offers the dashboard instead of "Sign in".
    await page.goto("/");
    await expect(await accountLink(page, testInfo.project.name, "Dashboard")).toHaveAttribute("href", "/account");
    await page.keyboard.press("Escape");

    // A customer session is not a staff session.
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login$/);

    await page.goto("/account");
    // Signing out asks first; "Stay signed in" keeps the session.
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    const confirmCustomer = page.getByRole("dialog", { name: "Sign out?" });
    await expect(confirmCustomer).toBeVisible();
    await expectAccessible(page);
    await confirmCustomer.getByRole("button", { name: "Stay signed in" }).click();
    await expect(confirmCustomer).toBeHidden();
    await expect(page).toHaveURL(/\/account$/);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.getByRole("dialog", { name: "Sign out?" }).getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount$/);
    await page.goto("/");
    await expect(await accountLink(page, testInfo.project.name, "Sign in")).toHaveAttribute("href", "/login");

    expect(gsapWarnings).toEqual([]);
  });

  test("a password from a known data breach is refused at sign-up", async ({ page }, testInfo) => {
    await assignOwnIp(page);
    const email = uniqueEmail(testInfo.project.name);
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Amina Bello");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(E2E_BREACHED_PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/appeared in a data breach/)).toBeVisible(SUBMIT);
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByLabel("Email address")).toHaveValue(email);
    await expectAccessible(page);

    await page.getByRole("textbox", { name: "Password", exact: true }).fill(PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/register\/check-email$/, SUBMIT);
  });

  test("a wrong password shows one generic error", async ({ page }, testInfo) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill(uniqueEmail(testInfo.project.name));
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("not the password at all");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("The email address or password is not correct.")).toBeVisible(SUBMIT);
    await expect(page).toHaveURL(/\/login$/);
  });

  test("the account page sends visitors without a session to sign in", async ({ page }) => {
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount$/);
  });
});

test.describe("staff sign-in", () => {
  test("password, then the emailed code; a wrong code reports attempts left", async ({ page }, testInfo) => {
    const admin = e2eAdmin(testInfo.project.name);
    const started = new Date();

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.getByLabel("Work email").fill(admin.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/admin\/login\/verify$/, SUBMIT);
    await expectAccessible(page);

    const code = codeFrom(await waitForMail(admin.email, /staff sign-in code/, started));
    const wrong = code === "000000" ? "111111" : "000000";

    await page.getByLabel("6-digit code").fill(wrong);
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page.getByText("That code is not correct. 4 attempts left.")).toBeVisible(SUBMIT);

    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(page).toHaveURL(/\/admin$/, SUBMIT);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome, Test");
    await expectAccessible(page);

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("dialog", { name: "Sign out?" }).getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/admin\/login\?signedOut=1$/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login$/);
  });
});
