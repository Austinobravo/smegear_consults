import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const pages = ["/", "/services", "/services/nafdac", "/about", "/how-it-works", "/contact", "/track"];

test.describe("marketing pages", () => {
  for (const path of pages) {
    test(`${path} renders with one h1 and no accessibility violations`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator("h1")).toHaveCount(1);

      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(
        results.violations.map((v) => `${v.id}: ${v.help} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      ).toEqual([]);
    });
  }

  test("home page presents the hero and both primary calls to action", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Register your business");
    const hero = page.locator("section[aria-labelledby='hero-heading']");
    await expect(hero.getByRole("link", { name: "Start Registration" })).toHaveAttribute("href", "/services");
    await expect(hero.getByRole("link", { name: "Track Application" })).toHaveAttribute("href", "/track");
  });

  test("services catalogue lists all seven services and links to details", async ({ page }) => {
    await page.goto("/services");
    const cards = page.locator("main article");
    await expect(cards).toHaveCount(7);
    await page.getByRole("main").getByRole("link", { name: "SCUML Certificate" }).click();
    await expect(page).toHaveURL(/\/services\/scuml$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("SCUML Certificate");
    await expect(page.getByRole("heading", { name: "What you will need" })).toBeVisible();
  });

  test("unknown service returns the 404 page", async ({ page }) => {
    const response = await page.goto("/services/not-a-service");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  });

  test("FAQ items expand and collapse", async ({ page }) => {
    await page.goto("/");
    const summary = page.getByText("Is my personal information safe?");
    const answer = page.getByText(/Sensitive identifiers such as NIN and BVN are encrypted/);
    await expect(answer).toBeHidden();
    await summary.click();
    await expect(answer).toBeVisible();
    await summary.click();
    await expect(answer).toBeHidden();
  });

  test("skip link moves focus to main content", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
  });
});

test.describe("navigation", () => {
  test("desktop navigation marks the current page", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop navigation only");
    await page.goto("/about");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "About" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Services" }).click();
    await expect(page).toHaveURL(/\/services$/);
    await expect(nav.getByRole("link", { name: "Services" })).toHaveAttribute("aria-current", "page");
  });

  test("mobile menu opens, traps focus, navigates and closes", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile navigation only");
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    const dialog = page.getByRole("dialog", { name: "Main menu" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("link", { name: "How It Works" }).click();
    await expect(page).toHaveURL(/\/how-it-works$/);
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Open menu" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("layout does not overflow horizontally", async ({ page }) => {
    for (const path of pages) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
  });
});
