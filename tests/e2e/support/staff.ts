import AxeBuilder from "@axe-core/playwright";
import { type Browser, type BrowserContext, expect, type Page } from "@playwright/test";

import { E2E_ADMIN_PURPOSES, e2eAdmin } from "./constants";
import { codeFrom, waitForMail } from "./mailbox";

export const SLOW = { timeout: 20_000 };

/** Records every Content-Security-Policy violation the browser reports, from the first script on. */
export async function watchCsp(context: BrowserContext) {
  await context.addInitScript(() => {
    const store: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = store;
    document.addEventListener("securitypolicyviolation", (event) => store.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
}

export async function cspViolations(page: Page) {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

/** No axe violations (WCAG 2.1 AA) and, where the CSP watcher is installed, no CSP violations. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const violations = results.violations.map((v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(violations, page.url()).toEqual([]);
  expect(await cspViolations(page), `CSP violations on ${page.url()}`).toEqual([]);
}

/** Password, then the emailed code, on the staff sign-in page. Ends on the dashboard. */
export async function staffSignIn(page: Page, email: string, password: string) {
  const started = new Date();
  await page.goto("/admin/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/admin\/login\/verify$/, SLOW);
  await page.getByLabel("6-digit code").fill(codeFrom(await waitForMail(email, /staff sign-in code/, started)));
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/, SLOW);
}

/**
 * Browser options for one staff member's own device. Every e2e browser connects from 127.0.0.1, so
 * without this all staff sign-ins in a run share one per-IP sign-in limit (10 per 15 minutes) and the
 * later ones are throttled. Each device gets its own documentation-range address (RFC 5737), sent the
 * way the hosting proxy sends the client IP. The per-account limit still applies unchanged.
 */
export function staffDevice(baseURL: string) {
  const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
  return { baseURL, reducedMotion: "reduce" as const, extraHTTPHeaders: { "X-Forwarded-For": ip } };
}

/** Signs a seeded staff account in, in a browser context of its own, and returns it with its page. */
export async function staffSession(browser: Browser, project: string, baseURL: string, purpose: (typeof E2E_ADMIN_PURPOSES)[number]) {
  const context = await browser.newContext(staffDevice(baseURL));
  await watchCsp(context);
  const page = await context.newPage();
  const admin = e2eAdmin(project, purpose);
  await staffSignIn(page, admin.email, admin.password);
  return { context, page };
}

/** A small, genuine PDF: uploads are checked by their signature, not their name. */
export const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
    "latin1",
  ),
});

/** Moves an application on from the review page's status panel. */
export async function changeStatus(page: Page, label: string, fill?: () => Promise<void>) {
  await page.getByRole("radio", { name: new RegExp(`^${label}`) }).check();
  await fill?.();
  await page.getByRole("button", { name: `Change to ${label}` }).click();
  await expect(page.getByRole("button", { name: `Change to ${label}` })).toHaveCount(0, SLOW);
}
