import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { FakeBroker } from "./fakeBroker";
import { LATEX, content, fixture, latex, newPage, open, saved } from "./helpers";

test.use(LATEX);

const pages = (page: Page) => page.getByRole("navigation");
const dialog = (page: Page) => page.getByRole("dialog");

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 120))])).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`every main view passes accessibility checks in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByText("Write your first page")).toBeVisible();
    await expectAccessible(page);
    await open(page, await fixture("unknown-block"));
    await expect(latex(page)).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Page menu" }).click();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Page menu" })).toBeFocused();
    await page.getByRole("button", { name: "Preview" }).click();
    await expectAccessible(page);
    await pages(page).getByRole("button", { name: /^Settings for/ }).click();
    await dialog(page).getByRole("button", { name: "Delete…" }).click();
    await expectAccessible(page);
  });
}

test("on a phone the page list opens over the page and closes by itself", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await expect(pages(page)).toBeHidden();
  const show = page.getByRole("button", { name: "Show pages" });
  await show.click();
  await newPage(page, "Vectors");
  await expect(pages(page)).toBeHidden();
  await show.click();
  await expect(pages(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pages(page)).toBeHidden();
  // Nothing may stick out sideways.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("an empty chapter offers its first page, and every chapter a plus", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New chapter" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Chap1");
  await page.keyboard.press("Enter");
  const nav = page.getByRole("navigation", { name: "Pages" });
  const add = async (button: string, title: string) => {
    await nav.getByRole("button", { name: button }).click();
    await expect(page.getByRole("dialog").getByLabel("Chapter").locator("option:checked")).toHaveText("Chap1");
    await page.getByRole("dialog").getByLabel("Name").fill(title);
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Page title")).toHaveValue(title);
    await expect(nav.locator("li li").getByRole("button", { name: title, exact: true })).toBeVisible();
  };
  await add("Add its first page", "Introduction");
  await expect(nav.getByRole("button", { name: "Add its first page" })).toHaveCount(0);
  // Adding to a folded chapter unfolds it.
  await nav.getByRole("button", { name: "Chap1", exact: true }).click();
  await add("Add a page to Chap1", "Vectors");
  await nav.getByRole("button", { name: "Fold all chapters" }).click();
  await expect(nav.locator("li li")).toHaveCount(0);
  await nav.getByRole("button", { name: "Chap1", exact: true }).click();
  await expect(nav.locator("li li")).toHaveCount(2);
  if (process.env["SHOT"]) await page.screenshot({ path: process.env["SHOT"] });
});

test("chapters fold, and undo, redo and Ctrl+S work", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New chapter" }).click();
  await dialog(page).getByLabel("Name").fill("Algebra");
  await page.keyboard.press("Enter");
  await page.getByRole("navigation").getByRole("button", { name: "New page" }).click();
  await dialog(page).getByLabel("Name").fill("Vectors");
  await dialog(page).getByLabel("Chapter").selectOption("Algebra");
  await page.keyboard.press("Enter");
  const vectors = pages(page).getByRole("button", { name: "Vectors", exact: true });
  await expect(vectors).toBeVisible();
  await pages(page).getByRole("button", { name: "Algebra", exact: true }).click();
  await expect(vectors).toHaveCount(0);

  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await content(page).click();
  await page.keyboard.type("Arrows");
  await page.keyboard.press("Control+s");
  await saved(page);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(content(page)).toHaveText("");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(content(page)).toHaveText("Arrows");
});

test("a repository is found by typing, and none is chosen in advance", async ({ page }) => {
  const broker = new FakeBroker({ "README.md": "x" });
  broker.others = Array.from({ length: 30 }, (_, i) => `project-${i}`);
  await broker.serve(page.context());
  await page.goto("/");
  await newPage(page, "Vectors");
  await expect(pages(page)).toContainText("Stored in this browser only");
  await pages(page).getByRole("button", { name: "Save to GitHub" }).click();
  const next = dialog(page).getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled();
  await dialog(page).getByLabel("Search").fill("NOTE");
  await expect(dialog(page).getByRole("radio")).toHaveCount(1);
  await expectAccessible(page);
  await dialog(page).getByRole("radio").check();
  // A choice that is no longer visible does not count.
  await dialog(page).getByLabel("Search").fill("project-1");
  await expect(next).toBeDisabled();
  await dialog(page).getByLabel("Search").fill("notes");
  await next.click();
  await next.click();
  await dialog(page).getByRole("button", { name: "Save to GitHub" }).click();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(pages(page)).toContainText("ada/notes: up to date");
  await content(page).click();
  await page.keyboard.type("Arrows");
  await expect(pages(page)).toContainText("ada/notes: 1 unsaved file");
});
