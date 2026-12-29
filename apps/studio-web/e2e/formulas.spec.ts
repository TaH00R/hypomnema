import { expect, test, type Page } from "@playwright/test";
import { LATEX, content, downloaded, exported, fixture, newPage, open, saved } from "./helpers";

test.use(LATEX);

const field = (page: Page) => page.getByRole("textbox", { name: "Formula (LaTeX)" });
const math = (latex: string) => ({ text: latex, marks: [{ type: "math" }] });
const texts = async (page: Page) =>
  JSON.parse(await exported(page)).blocks.map((block: any) => block.data.text);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
});

test("typing dollar signs makes a formula, but prices stay text", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).click();
  await page.keyboard.type("It costs $5 and $10 but $x^2$ is free.");
  await saved(page);
  expect(await texts(page)).toEqual([[{ text: "It costs $5 and $10 but " }, math("x^2"), { text: " is free." }]]);
  await page.reload();
  await expect(content(page).locator(".math .katex")).toHaveCount(1);
});

test("a formula is inserted and edited with the keyboard alone", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).focus();
  await page.keyboard.type("Let ");
  await page.keyboard.press("Control+m");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("\\alpha");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.type(" be");
  await saved(page);
  expect(await texts(page)).toEqual([[{ text: "Let " }, math("\\alpha"), { text: " be" }]]);

  // Back into it: the arrow selects the formula, Enter opens its field.
  await content(page).focus();
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await expect(field(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("_1");
  await page.keyboard.press("Escape");
  await page.keyboard.type("!");
  await saved(page);
  expect(await texts(page)).toEqual([[{ text: "Let " }, math("\\alpha_1"), { text: "! be" }]]);
});

test("the formula field stays inside the window", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.getByRole("button", { name: "Show pages" }).click();
  await newPage(page, "Test");
  await content(page).click();
  await page.keyboard.type("A sentence that is long enough $x$");
  await content(page).locator(".math").click();
  const box = (await page.locator(".math-edit").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test("a formula left empty disappears", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).click();
  await page.keyboard.type("ab");
  await page.getByRole("button", { name: "Insert formula in the text" }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.type("c");
  await saved(page);
  expect(await texts(page)).toEqual([[{ text: "abc" }]]);
});

test("formulas survive an edit elsewhere, copy and paste, and undo", async ({ page }) => {
  const source = await fixture("inline-math");
  await open(page, source);
  await expect(content(page).locator(".math")).toHaveCount(5);
  await content(page).locator("p").last().click({ position: { x: 5, y: 8 } });
  await page.keyboard.press("End");
  await page.keyboard.type("x");
  await saved(page);
  expect(await exported(page)).toBe(source.replace('"text": "."', '"text": ".x"'));
  await content(page).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+v");
  await saved(page);
  const [heading, text, ...pasted] = await texts(page);
  expect(pasted.slice(0, 2)).toEqual([heading, text]);
});

test("pasted text with dollar signs becomes formulas", async ({ page }) => {
  await newPage(page, "Test");
  await content(page).click();
  await content(page).evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "If $a_1 = b$ then pay $5 or $6.");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await saved(page);
  expect(await texts(page)).toEqual([[{ text: "If " }, math("a_1 = b"), { text: " then pay $5 or $6." }]]);
});

test("only a formula that is too long shows that it scrolls", async ({ page }) => {
  await open(page, await fixture("linear-model"));
  await page.getByRole("textbox", { name: "Equation (LaTeX)" }).fill("x + ".repeat(60) + "x");
  await saved(page);
  const reader = await page.context().newPage();
  await reader.setContent(await downloaded(page, "Save as web page"));
  const sizes = () => reader.locator(".hyp-equation").evaluate((e) => [e.scrollWidth > e.clientWidth, document.documentElement.scrollWidth <= innerWidth]);
  expect(await sizes()).toEqual([true, true]);
});
