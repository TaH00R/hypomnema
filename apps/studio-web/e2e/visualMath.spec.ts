import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { content, exported, newPage, open, saved } from "./helpers";

const block = (page: Page) => page.locator(".equation");
const equation = (page: Page) => page.locator('math-field[aria-label="Equation"]');
const formula = (page: Page) => page.locator('math-field[aria-label="Formula"]');
const blocks = async (page: Page) => JSON.parse(await exported(page)).blocks;
const doc = (latex: string) =>
  JSON.stringify({
    schemaVersion: 1, id: "p", slug: "p", title: "P", visibility: "private", status: "draft",
    blocks: [{ id: "e", type: "equation", version: 1, data: { latex, display: true } }],
  });

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
});

test("an equation is written without knowing LaTeX", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).click();
  await page.getByRole("button", { name: "Insert equation" }).click();
  await expect(equation(page)).toBeFocused();
  await page.keyboard.type("y=");
  await page.getByRole("button", { name: "Fraction" }).click();
  await page.keyboard.type("x^2");
  await page.keyboard.press("Tab");
  await page.keyboard.type("pi");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 150))])).toEqual([]);
  if (process.env["SHOT"]) await page.screenshot({ path: process.env["SHOT"] });
  await page.keyboard.press("Enter");
  // Writing goes on below it.
  await page.keyboard.type("Next");
  await expect(equation(page)).toHaveCount(0);
  await expect(block(page).locator(".katex-display")).toBeVisible();
  await saved(page);
  const [first, second] = (await blocks(page)).filter((b: any) => b.type === "equation" || b.data.text.length);
  expect(first.data.latex.replace(/\s/g, "")).toBe("y=\\frac{x^2}{\\pi}");
  expect(second.data.text).toEqual([{ text: "Next" }]);
});

test("a formula in a sentence is written as it looks", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).click();
  await page.keyboard.type("Let ");
  await page.keyboard.press("Control+m");
  await expect(formula(page)).toBeFocused();
  await page.keyboard.type("alpha>=1");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" be");
  await saved(page);
  const [{ data }] = await blocks(page);
  expect(data.text.map((run: any) => run.text.replace(/\s+/g, " "))).toEqual(["Let ", "\\alpha\\ge1", " be"]);
  await content(page).locator(".math").click();
  await expect(formula(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("0");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("!");
  await saved(page);
  expect((await blocks(page))[0].data.text.map((run: any) => run.text)).toEqual(["Let ", "\\alpha\\ge10", "! be"]);
});

test("looking at an equation does not change it, and undo reaches it", async ({ page }) => {
  const latex = "\\lVert x \\rVert = \\sqrt{x_1^2  +  \\cdots}";
  await open(page, doc(latex));
  await block(page).locator(".shown").click();
  await expect(equation(page)).toBeFocused();
  await page.getByRole("button", { name: "Done" }).click();
  expect((await blocks(page))[0].data.latex).toBe(latex);
  await block(page).locator(".shown").click();
  await expect(equation(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("+7");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(block(page)).toContainText("7");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await blocks(page))[0].data.latex).toBe(latex);
});

test("what the visual editor cannot show stays code, and the choice is remembered", async ({ page }) => {
  const code = page.getByRole("textbox", { name: "Equation (LaTeX)" });
  const latex = "\\begin{CD} A @>a>> B \\end{CD}";
  await open(page, doc(latex));
  await block(page).locator(".shown").click();
  await expect(code).toHaveValue(latex);
  await expect(block(page)).toContainText("cannot show all of this formula");

  await open(page, doc("x^2").replace('"id":"p"', '"id":"q"').replace('"slug":"p"', '"slug":"q"'));
  await block(page).locator(".shown").click();
  await page.getByRole("button", { name: "Edit as code" }).click();
  await expect(code).toHaveValue("x^2");
  await page.reload();
  await expect(code).toHaveValue("x^2");
  await page.getByRole("button", { name: "Edit visually" }).click();
  await expect(code).toHaveCount(0);
});
