import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

/** The welcome loader plays on every full page load; wait until it has lifted and removed itself. */
async function waitForLoader(page: Page) {
  await expect(page.locator("[data-site-loader]")).toHaveCount(0, { timeout: 10_000 });
}

/** Scrolls to the bottom in steps so every ScrollTrigger fires, then waits for tweens to settle. */
async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    const step = Math.round(window.innerHeight * 0.6);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  });
}

/** Animated elements that are not fully visible after the page has been scrolled through. */
async function hiddenAnimatedElements(page: Page) {
  return page.evaluate(() => {
    const selectors = [
      "[data-reveal]",
      "[data-reveal] > *",
      "[data-intro-item]",
      "[data-intro-heading]",
      "[data-intro-media]",
      "[data-intro-chip]",
      "[data-line-reveal] *",
      "[data-bento-caption]",
    ];
    return Array.from(document.querySelectorAll<HTMLElement>(selectors.join(",")))
      .filter((el) => {
        const style = getComputedStyle(el);
        return style.visibility === "hidden" || Number(style.opacity) < 1;
      })
      .map((el) => el.outerHTML.slice(0, 120));
  });
}

for (const path of ["/", "/services", "/services/scuml", "/about", "/contact"]) {
  test(`${path}: animations run and leave all content visible and accessible`, async ({ page }) => {
    await page.goto(path);
    await waitForLoader(page);

    // Every motion root hands its initial state to GSAP.
    await expect(
      page.locator("[data-reveal]:not([data-motion-ready]), [data-intro]:not([data-motion-ready])"),
    ).toHaveCount(0);

    // The split heading keeps its full text as the accessible name.
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveAttribute("aria-label", /.{6,}/);

    await scrollThrough(page);
    // Entrances finish within a second on a normal machine; allow for a slow, busy one.
    await expect.poll(() => hiddenAnimatedElements(page), { timeout: 10_000 }).toEqual([]);

    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(
      results.violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + n.failureSummary).join(" | ")}`,
      ),
    ).toEqual([]);
  });
}

test("the welcome loader greets the visitor, then lifts and leaves the page usable", async ({ page }) => {
  await page.goto("/");
  const loader = page.locator("[data-site-loader]");
  await expect(loader).toBeVisible();
  await expect(loader).toHaveAttribute("aria-hidden", "true");
  await waitForLoader(page);
  await expect(page.getByRole("link", { name: "Start Registration" })).toBeVisible();
  // It does not come back on in-app navigation.
  await page.getByRole("contentinfo").getByRole("link", { name: "About", exact: true }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator("[data-site-loader]")).toHaveCount(0);
});

test("internal links play the curve swipe and still navigate", async ({ page }) => {
  await page.goto("/");
  await waitForLoader(page);
  await page.getByRole("contentinfo").getByRole("link", { name: "Contact", exact: true }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Talk to a consultant");
  // The panel sweeps away once the new page has rendered.
  await expect(page.locator("[data-transition-mark]")).toBeHidden({ timeout: 5000 });
});

test("content below the fold waits for scroll before animating in", async ({ page }) => {
  await page.goto("/");
  await waitForLoader(page);
  const faq = page.locator("#faqs [data-reveal]").last();
  await expect(faq).toHaveCSS("visibility", "hidden");
  await faq.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // The animation itself is short; the extra time is for slow or busy test machines.
  await expect(faq).toHaveCSS("opacity", "1", { timeout: 15_000 });
});

test("the mobile menu slides in, cascades its links, and animates out before closing", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile navigation only");
  await page.goto("/");
  await waitForLoader(page);
  const opener = page.getByRole("button", { name: "Open menu" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Main menu" });
  await expect(dialog).toBeVisible();
  // Settles fully in place, with every link shown.
  await expect(dialog).toHaveCSS("transform", /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/, { timeout: 5_000 });
  const lastItem = dialog.locator("[data-menu-item]").last();
  await expect(lastItem).toHaveCSS("opacity", "1", { timeout: 5_000 });

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 5_000 });
  await expect(opener).toBeFocused();
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("content is visible immediately and the heading is not split", async ({ page }) => {
    await page.goto("/");
    // No loader at all with reduced motion.
    await expect(page.locator("[data-site-loader]")).toHaveCount(0);
    expect(await hiddenAnimatedElements(page)).toEqual([]);
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveAttribute("aria-label");
  });
});
