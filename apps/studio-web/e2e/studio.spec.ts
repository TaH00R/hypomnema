import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const fixture = (name: string) =>
  readFile(new URL(`../../../tests/fixtures/pages/${name}.page.json`, import.meta.url), "utf8");

const content = (page: Page) => page.getByRole("textbox", { name: "Page content" });
const latex = (page: Page) => page.getByRole("textbox", { name: "Equation (LaTeX)" });
const saved = (page: Page) => expect(page.getByRole("status")).toHaveText("Saved on this device");

async function open(page: Page, source: string) {
  const file = { name: "x.page.json", mimeType: "application/json", buffer: Buffer.from(source) };
  await page.getByLabel("Open file…").setInputFiles(file);
}

async function exported(page: Page) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  return readFile(await (await download).path(), "utf8");
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
});

test("a new page survives a reload", async ({ page }) => {
  await page.getByRole("button", { name: "New page" }).click();
  await page.getByLabel("Page title").fill("Gradient descent");
  await content(page).click();
  await page.getByLabel("Block type").selectOption("Heading 1");
  await page.keyboard.type("The idea");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Walk ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("downhill");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("slowly.");
  await page.getByRole("button", { name: "Insert equation" }).click();
  await expect(latex(page)).toBeFocused();
  await page.keyboard.type("w - \\eta \\nabla L");
  await saved(page);

  const before = await exported(page);
  const parsed = JSON.parse(before);
  expect(parsed.title).toBe("Gradient descent");
  expect(parsed.visibility).toBe("private");
  expect(parsed.blocks.map((b: any) => [b.type, b.data])).toEqual([
    ["heading", { level: 2, text: [{ text: "The idea" }] }],
    [
      "paragraph",
      {
        text: [
          { text: "Walk " },
          { text: "downhill", marks: [{ type: "bold" }] },
          { text: "\nslowly." },
        ],
      },
    ],
    ["equation", { latex: "w - \\eta \\nabla L", display: true }],
    ["paragraph", { text: [] }],
  ]);
  expect(new Set(parsed.blocks.map((b: any) => b.id)).size).toBe(4);

  await page.reload();
  await expect(page.getByLabel("Page title")).toHaveValue("Gradient descent");
  await expect(content(page).getByRole("heading")).toHaveText("The idea");
  await expect(latex(page)).toHaveValue("w - \\eta \\nabla L");
  expect(await exported(page)).toBe(before);
});

test("unknown blocks and fields survive an edit elsewhere", async ({ page }) => {
  // Also an integer JavaScript cannot hold, which must not be rounded.
  const source = (await fixture("unknown-block")).replace('"version": 4', '"version": 4,\n      "z": 9007199254740993');
  await open(page, source);
  await expect(page.getByText("“hologram” block")).toBeVisible();
  await latex(page).fill("E = 2mc^2");
  await saved(page);
  await page.reload();
  await expect(latex(page)).toHaveValue("E = 2mc^2");
  expect(await exported(page)).toBe(source.replace("E = mc^2", "E = 2mc^2"));
});

test("typing and undoing leaves rich text unchanged", async ({ page }) => {
  const source = await fixture("rich-text");
  await open(page, source);
  await content(page).getByRole("heading").click();
  await page.keyboard.type("x");
  await saved(page);
  expect(await exported(page)).not.toBe(source);
  await page.keyboard.press("Control+z");
  await expect(content(page).getByRole("heading")).toHaveText("Fitting a line");
  await saved(page);
  expect(await exported(page)).toBe(source);
});

test("pasting a copied unknown block keeps its data and gives it a new ID", async ({ page }) => {
  await open(page, await fixture("unknown-block"));
  await page.getByText("“hologram” block").click();
  await page.keyboard.press("Control+c");
  // Move past the block; pasting while it is selected would replace it.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+v");
  await expect(page.getByText("“hologram” block")).toHaveCount(2);
  await saved(page);
  const { blocks } = JSON.parse(await exported(page));
  const holograms = blocks.filter((b: any) => b.type === "hologram");
  expect(holograms[1]).toEqual({ ...holograms[0], id: holograms[1].id });
  expect(new Set(blocks.map((b: any) => b.id)).size).toBe(blocks.length);
});

test("cutting an unknown block and pasting it back loses nothing", async ({ page }) => {
  const source = await fixture("unknown-block");
  await open(page, source);
  const block = page.getByText("“hologram” block");
  await block.click();
  await page.keyboard.press("Control+x");
  await expect(block).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+v");
  await expect(block).toBeVisible();
  await saved(page);
  expect(await exported(page)).toBe(source);
});

test("invalid formulas are kept and explained", async ({ page }) => {
  await open(page, await fixture("linear-model"));
  await latex(page).fill("\\frac{1}{");
  await expect(content(page).getByText(/KaTeX parse error/)).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(latex(page)).toHaveValue("\\frac{1}{");
});

test("a page from a newer version is read only", async ({ page }) => {
  await open(page, (await fixture("rich-text")).replace('"schemaVersion": 1', '"schemaVersion": 2'));
  await expect(page.getByRole("status")).toHaveText("Read only");
  await expect(content(page)).toHaveAttribute("contenteditable", "false");
});

test("a broken file is reported and changes nothing", async ({ page }) => {
  await open(page, "{");
  await expect(page.getByRole("alert")).toContainText("invalid source JSON");
  await expect(page.getByRole("navigation").getByRole("listitem")).toHaveCount(0);
});

test("a stale tab cannot overwrite newer work", async ({ page, context }) => {
  await open(page, await fixture("linear-model"));
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await latex(other).fill("newer");
  await saved(other);
  await latex(page).fill("stale");
  await expect(page.getByRole("status")).toContainText("changed in another tab");
  await other.reload();
  await expect(latex(other)).toHaveValue("newer");
});
