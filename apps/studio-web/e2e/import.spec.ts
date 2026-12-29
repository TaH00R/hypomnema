import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { FakeBroker } from "./fakeBroker";
import { content, exported, saved } from "./helpers";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]).toString("base64");
const REPOSITORY = {
  "README.md": "# My notes",
  "src/train.py": "print(1)",
  "notes/2-models/regression.md":
    "# Linear regression\n\nUses [vectors](../1-maths/vectors.md) and [code](../../src/train.py).\n\n<details>x</details>",
  "notes/1-maths/vectors.md": "# Vectors\n\nA vector $v$.\n\n![An arrow](img/arrow.png)\n\n- [x] read\n- [ ] practise",
  "notes/1-maths/img/arrow.png": png,
  "notes/1-maths/img/unused.png": png,
  "notes/10-ideas.md": "Later",
  "notes/broken.md": "\0",
};

const dialog = (page: Page) => page.getByRole("dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const nav = (page: Page) => page.getByRole("navigation", { name: "Pages" });

async function choose(page: Page, broker: FakeBroker) {
  await broker.serve(page.context());
  await page.goto("/");
  await page.getByRole("button", { name: "Open from GitHub" }).click();
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("Notes to turn into lessons");
}

test("notes of a repository become lessons beside them", async ({ page }) => {
  const broker = new FakeBroker({ ...REPOSITORY });
  await choose(page, broker);
  // The README is offered, but not chosen by itself.
  await expect(dialog(page)).toContainText("(4 of 5)");
  await expect(dialog(page).getByRole("checkbox", { name: "README.md" })).not.toBeChecked();
  const { violations } = await new AxeBuilder({ page }).include("dialog").analyze();
  expect(violations).toEqual([]);
  await press(page, "Create lessons");

  await expect(dialog(page).getByRole("status")).toContainText("became lessons, all private");
  await expect(dialog(page).getByRole("listitem").filter({ hasText: "regression.md" })).toContainText("HTML was kept as code");
  await expect(dialog(page).getByRole("listitem").filter({ hasText: "broken.md" })).toContainText("left out");
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations).toEqual([]);
  // So far nothing was sent.
  expect(broker.commits).toHaveLength(1);
  await press(page, "Close");

  await expect(nav(page).locator("li .row")).toHaveText(["Maths", "Vectors", "Models", "Linear regression", "Ideas"]);
  await expect(nav(page).getByRole("img", { name: "on the website" })).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Linear regression", exact: true }).click();
  await expect(content(page).getByRole("link", { name: "code" })).toHaveAttribute("href", "https://github.com/ada/notes/blob/main/src/train.py");
  await expect(content(page).getByRole("link", { name: "vectors" })).toHaveAttribute("href", /^page:p_/);
  await nav(page).getByRole("button", { name: "Vectors", exact: true }).click();
  await expect(page.getByLabel("Description for people")).toHaveValue("An arrow");
  await expect(page.locator(".image")).not.toContainText("not in this workspace");

  // Editing keeps where the lesson came from.
  await content(page).locator("> p").first().click();
  await page.keyboard.type("New: ");
  await saved(page);
  expect(JSON.parse(await exported(page)).importedFrom).toBe("notes/1-maths/vectors.md");

  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await expect(dialog(page)).toContainText("Nothing else is touched");
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  expect(broker.files).toMatchObject(REPOSITORY);
  expect(broker.touched[0]).toEqual([
    "course/assets/notes/1-maths/img/arrow.png",
    "course/content/ideas.page.json",
    "course/content/maths/_module.json",
    "course/content/maths/vectors.page.json",
    "course/content/models/_module.json",
    "course/content/models/regression.page.json",
    "hypomnema.config.json",
  ]);
  expect(broker.files["course/assets/notes/1-maths/img/arrow.png"]).toBe(png);
});

test("only chosen notes are read, or none at all", async ({ page }) => {
  const broker = new FakeBroker({ ...REPOSITORY });
  await choose(page, broker);
  await dialog(page).getByRole("checkbox", { name: "notes/2-models/" }).uncheck();
  await dialog(page).getByRole("checkbox", { name: "notes/", exact: true }).uncheck();
  await expect(dialog(page)).toContainText("(1 of 5)");
  await press(page, "Create lessons");
  await expect(dialog(page)).toContainText("1 note became lessons");
  // The note and its picture.
  expect(broker.blobsRead).toBe(2);
  await press(page, "Close");
  await expect(nav(page).locator("li .row")).toHaveText(["Vectors"]);

  await page.getByRole("button", { name: "Open from GitHub" }).click();
  await press(page, "Continue");
  await dialog(page).getByRole("checkbox", { name: "notes/1-maths/" }).uncheck();
  await dialog(page).getByRole("checkbox", { name: "notes/2-models/" }).uncheck();
  await dialog(page).getByRole("checkbox", { name: "notes/", exact: true }).uncheck();
  await press(page, "Create workspace");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Write your first page")).toBeVisible();
});

test("a Markdown file on this device becomes a lesson", async ({ page }) => {
  await page.goto("/");
  const open = (name: string, text: string) =>
    page.getByLabel("Open file…").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });
  await open("my-note.md", "Text with **style**");
  await expect(page.getByLabel("Page title")).toHaveValue("My note");
  await expect(content(page).locator("strong")).toHaveText("style");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await open("my-note.md", "# Second\n\n![A map](map.png)");
  await expect(page.getByLabel("Page title")).toHaveValue("Second");
  await expect(page.getByRole("alert")).toContainText("A picture was not found: map.png");
  await expect(nav(page).locator("li .row")).toHaveText(["My note", "Second"]);
});
