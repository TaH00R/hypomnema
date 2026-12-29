import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { LATEX, content, exported, fixture, latex, newPage, open, saved } from "./helpers";

test.use(LATEX);

const blocks = async (page: Page) =>
  JSON.parse(await exported(page)).blocks.map((b: any) => [b.type, b.data]) as [string, any][];
const run = (text: string) => [{ text }];

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
});

test("every kind of block is unchanged by an edit elsewhere", async ({ page }) => {
  const source = await fixture("all-blocks");
  await open(page, source);
  await expect(content(page).getByText("cannot edit this block")).toHaveCount(0);
  await page.getByLabel("Page title").fill("Changed");
  await saved(page);
  expect(await exported(page)).toBe(source.replace("Every kind of block", "Changed"));
  await page.getByText("End.").click();
  await page.keyboard.type("x");
  await page.keyboard.press("Control+z");
  await saved(page);
  expect(await exported(page)).toBe(source.replace("Every kind of block", "Changed"));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]!.html])).toEqual([]);
  await page.getByRole("button", { name: "Preview" }).click();
  const preview = await new AxeBuilder({ page }).analyze();
  expect(preview.violations.map(({ id, nodes }) => [id, nodes[0]!.html])).toEqual([]);
});

test("details the editor does not know keep a block from being edited", async ({ page }) => {
  const source = (await fixture("all-blocks")).replace('"checked": true,', '"checked": true,\n            "due": "today",');
  await open(page, source);
  await expect(page.getByText("“list” block")).toBeVisible();
  await page.getByText("End.").click();
  await page.keyboard.type("!");
  await saved(page);
  expect(await exported(page)).toContain('"due": "today"');
});

test("lists are written with the keyboard", async ({ page }) => {
  await newPage(page, "Lists");
  await content(page).click();
  await page.keyboard.type("- One");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Inner");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3. Third");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[x] Done");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("After");
  await saved(page);
  expect(await blocks(page)).toEqual([
    [
      "list",
      {
        style: "bullet",
        items: [{ text: run("One"), list: { style: "bullet", items: [{ text: run("Inner") }] } }, { text: run("Two") }],
      },
    ],
    ["list", { style: "number", start: 3, items: [{ text: run("Third") }] }],
    ["list", { style: "check", items: [{ text: run("Done"), checked: true }] }],
    ["paragraph", { text: run("After") }],
  ]);
  const before = await exported(page);
  await page.reload();
  await expect(content(page).getByRole("listitem")).toHaveCount(5);
  expect(await exported(page)).toBe(before);
});

test("the slash menu inserts blocks", async ({ page }) => {
  await newPage(page, "Slash");
  await content(page).click();
  const menu = page.getByRole("listbox", { name: "Insert" });
  await page.keyboard.type("/");
  await expect(menu).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/theo");
  await expect(menu.getByRole("option")).toHaveText(["Theorem"]);
  await page.keyboard.press("Enter");
  await page.keyboard.type("It holds.");
  await page.getByLabel("Title of the box").fill("Main");
  await content(page).getByText("It holds.").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/code");
  await page.keyboard.press("Enter");
  await page.keyboard.type("a = 1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b = 2");
  await page.getByLabel("Programming language").fill("python");
  await content(page).getByText("b = 2").click();
  await page.keyboard.press("Control+Enter");
  await page.keyboard.type("/equ");
  await page.keyboard.press("Enter");
  await expect(latex(page)).toBeFocused();
  await page.keyboard.type("x");
  await saved(page);
  expect(await blocks(page)).toEqual([
    ["callout", { kind: "theorem", title: "Main", text: run("It holds.") }],
    ["code", { code: "a = 1\nb = 2", language: "python" }],
    ["equation", { latex: "x", display: true }],
    ["paragraph", { text: [] }],
  ]);
});

test("tables can be made and changed", async ({ page }) => {
  await newPage(page, "Tables");
  await content(page).click();
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(content(page).getByRole("columnheader")).toHaveCount(3);
  await expect(content(page)).toBeFocused();
  await page.keyboard.type("Model");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Error");
  const tools = page.getByRole("group", { name: "Table" });
  await tools.getByRole("button", { name: "Add column" }).click();
  await tools.getByRole("button", { name: "Delete column" }).click();
  await tools.getByRole("button", { name: "Add row" }).click();
  await tools.getByRole("button", { name: "Delete row" }).click();
  await tools.getByRole("button", { name: "Delete row" }).click();
  await saved(page);
  const [, table] = (await blocks(page)).find(([type]) => type === "table")!;
  expect(table.rows.every((row: unknown[]) => row.length === table.rows[0].length)).toBe(true);
  await tools.getByRole("button", { name: "Delete table" }).click();
  await saved(page);
  expect((await blocks(page)).map(([type]) => type)).not.toContain("table");
});

test("links lead to the web or to a page, and nowhere else", async ({ page }) => {
  await newPage(page, "Target");
  await newPage(page, "Source");
  await content(page).click();
  const dialog = page.getByRole("dialog");
  await page.keyboard.type("Read this ");
  await page.keyboard.press("Control+k");
  await dialog.getByLabel("Web address").fill("javascript:alert(1)");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("not a web or e-mail address");
  await dialog.getByLabel("Web address").fill("example.com/a");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(content(page)).toBeFocused();
  await page.keyboard.type(" and ");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await dialog.getByLabel("Or one of your pages").selectOption("Target");
  await dialog.getByRole("button", { name: "Add" }).click();
  await saved(page);
  const [[, { text }]] = (await blocks(page)) as [[string, any]];
  expect(text).toEqual([
    { text: "Read this " },
    { text: "example.com/a", marks: [{ type: "link", href: "https://example.com/a" }] },
    { text: " and " },
    { text: "Target", marks: [{ type: "link", href: expect.stringMatching(/^page:p_/) }] },
  ]);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/html", '<a href="javascript:alert(1)">bad</a><blockquote>q</blockquote>');
    document.querySelector(".tiptap")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await saved(page);
  expect(await exported(page)).not.toContain("javascript");

  // On the website, only links to public pages are links.
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await page.getByRole("checkbox", { name: "Source" }).check();
  const site = page.frameLocator("iframe");
  await site.locator(".cards h2 a").click();
  await expect(site.locator(".hyp-page a")).toHaveText(["example.com/a"]);
  await page.getByRole("checkbox", { name: "Target" }).check();
  await expect(site.locator(".hyp-page a")).toHaveText(["example.com/a", "Target"]);
  await site.locator(".hyp-page").getByRole("link", { name: "Target" }).click();
  await expect(site.locator("h1")).toHaveText("Target");
});
