import { expect, test, type Page } from "@playwright/test";
import { content, exported, fixture, newPage, open, saved } from "./helpers";

const tree = (page: Page) => page.getByRole("navigation").getByRole("listitem");
const dialog = (page: Page) => page.getByRole("dialog");
const settings = (page: Page, name: string) =>
  page.getByRole("button", { name: `Settings for ${name}`, exact: true });

async function workspaceMenu(page: Page, name: string) {
  await page.getByRole("button", { name: "Workspace menu" }).click();
  await page.getByRole("button", { name }).click();
}

/** Titles in reading order, indented by depth. */
const outline = (page: Page) =>
  page.locator("nav .tree > ul").evaluateAll((lists) => {
    const read = (list: Element, indent: string): string[] =>
      [...list.children].flatMap((item) => [
        indent + item.querySelector(".row > :first-child")!.textContent,
        ...[...item.children].filter((c) => c.tagName === "UL").flatMap((c) => read(c, indent + "  ")),
      ]);
    return lists.flatMap((list) => read(list, ""));
  });

async function newChapter(page: Page, name: string) {
  await page.getByRole("button", { name: "New chapter" }).click();
  await dialog(page).getByLabel("Name").fill(name);
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
}

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("chapters and pages can be arranged with the keyboard alone", async ({ page }) => {
  await page.goto("/");
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await page.getByRole("button", { name: "New chapter" }).focus();
  await press("Enter");
  await expect(dialog(page).getByLabel("Name")).toBeFocused();
  await page.keyboard.type("Algebra");
  await press("Enter");
  await expect.poll(() => outline(page)).toEqual(["Algebra"]);

  for (const name of ["Vectors", "Matrices"]) {
    await page.getByRole("navigation").getByRole("button", { name: "New page" }).focus();
    await press("Enter");
    await expect(dialog(page).getByLabel("Name")).toBeFocused();
    await page.keyboard.type(name);
    await press("Enter");
    await expect(page.getByLabel("Page title")).toHaveValue(name);
  }
  await expect.poll(() => outline(page)).toEqual(["Algebra", "Vectors", "Matrices"]);

  // Move the open page into the chapter; it must stay open and editable.
  await settings(page, "Matrices").focus();
  await press("Enter");
  await expect(dialog(page).getByLabel("Chapter")).toBeFocused();
  await page.keyboard.type("Alg");
  await press("Tab", "Tab", "Enter");
  await expect.poll(() => outline(page)).toEqual(["Algebra", "  Matrices", "Vectors"]);
  await content(page).focus();
  await page.keyboard.type("Rows and columns");
  await saved(page);
  await page.reload();
  await expect(content(page)).toContainText("Rows and columns");
  await expect(page.getByRole("button", { name: "Matrices", exact: true })).toHaveAttribute("aria-current", "page");

  // Escape changes nothing and returns to where the author was.
  await settings(page, "Vectors").focus();
  await press("Enter", "Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(settings(page, "Vectors")).toBeFocused();

  // Deleting asks once more.
  await settings(page, "Algebra").focus();
  await press("Enter");
  await dialog(page).getByRole("button", { name: "Delete…" }).focus();
  await press("Enter");
  await expect(dialog(page)).toContainText("everything in its folder (1 page)");
  expect(await outline(page)).toHaveLength(3);
  await expect(dialog(page).getByRole("button", { name: "Delete", exact: true })).toBeFocused();
  await press("Enter");
  await expect.poll(() => outline(page)).toEqual(["Vectors"]);
  await expect(page.getByText("Create a page or open one")).toBeVisible();
});

test("chapters are renamed and reordered, and refuse to go into themselves", async ({ page }) => {
  await page.goto("/");
  for (const name of ["One", "Two", "Three"]) await newChapter(page, name);
  await settings(page, "Three").click();
  const chapters = dialog(page).getByLabel("Chapter");
  await expect(chapters.getByRole("option")).toHaveText(["None (top level)", "One", "Two"]);
  await dialog(page).getByLabel("Name").fill("Zero");
  await dialog(page).getByLabel("Position").selectOption("First");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => outline(page)).toEqual(["Zero", "One", "Two"]);

  await settings(page, "One").click();
  await dialog(page).getByLabel("Name").fill("  ");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText("the title is empty");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect.poll(() => outline(page)).toEqual(["Zero", "One", "Two"]);
});

test("a dialog opened right after another one closed stays open", async ({ page }) => {
  await page.goto("/");
  for (const name of ["One", "Two"]) await newChapter(page, name);
  await settings(page, "One").click();
  // In one step, so that the first dialog's close event arrives after the second has opened.
  await page.evaluate(() => {
    document.querySelector("dialog")!.close();
    document.querySelector<HTMLElement>('[aria-label="Settings for Two"]')!.click();
  });
  await expect(dialog(page).getByLabel("Name")).toHaveValue("Two");
  await page.waitForTimeout(200);
  await expect(dialog(page).getByLabel("Name")).toHaveValue("Two");
});

test("workspaces are separate", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Private diary");
  await workspaceMenu(page, "New workspace");
  await dialog(page).getByLabel("Name").fill("Course");
  await page.keyboard.press("Enter");
  const workspace = page.getByLabel("Workspace", { exact: true });
  await expect(workspace.locator("option:checked")).toHaveText("Course");
  await expect(tree(page)).toHaveCount(0);
  await newPage(page, "Lesson");
  await page.reload();
  await expect(workspace.locator("option:checked")).toHaveText("Course");
  await expect(page.getByLabel("Page title")).toHaveValue("Lesson");

  await workspaceMenu(page, "Workspace settings");
  await dialog(page).getByLabel("Name").fill("Physics");
  await page.keyboard.press("Enter");
  await expect(workspace.locator("option:checked")).toHaveText("Physics");
  await workspaceMenu(page, "Workspace settings");
  await dialog(page).getByRole("button", { name: "Delete…" }).click();
  await dialog(page).getByRole("button", { name: "Delete for good" }).click();
  await expect(workspace.getByRole("option")).toHaveText(["My workspace"]);
  await expect.poll(() => outline(page)).toEqual(["Private diary"]);
});

test("a page moved in another tab is not brought back by a stale tab", async ({ page, context }) => {
  await page.goto("/");
  await newChapter(page, "Archive");
  await newPage(page, "Draft");
  const other = await context.newPage();
  await other.goto(page.url());
  await settings(other, "Draft").click();
  await dialog(other).getByLabel("Chapter").selectOption("Archive");
  await dialog(other).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => outline(other)).toEqual(["Archive", "  Draft"]);
  await content(page).click();
  await page.keyboard.type("stale");
  await expect(page.getByRole("status")).toContainText("changed in another tab");
  await other.reload();
  await expect.poll(() => outline(other)).toEqual(["Archive", "  Draft"]);
});

test("pages from before workspaces are moved into one, unchanged", async ({ page }) => {
  const sources = await Promise.all(["linear-model", "unknown-block"].map(fixture));
  const newer = sources[0]!.replace('"p_linear_model"', '"p_newer"').replaceAll('"linear-model"', '"newer"').replace('"schemaVersion": 1', '"schemaVersion": 2');
  const untitled = (id: string) =>
    `{\n  "blocks": [],\n  "id": "${id}",\n  "schemaVersion": 1,\n  "slug": "untitled",\n  "status": "draft",\n  "title": "${id}",\n  "visibility": "private"\n}\n`;
  const old = [...sources, newer, untitled("p_u1"), untitled("p_u2"), "{ damaged"];

  await page.route("**/seed", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await page.goto("/seed");
  await page.evaluate(
    (sources) =>
      new Promise<void>((done, fail) => {
        const request = indexedDB.open("hypomnema", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("pages", { keyPath: "id" });
        request.onsuccess = () => {
          const tx = request.result.transaction("pages", "readwrite");
          sources.forEach((source, i) => tx.objectStore("pages").put({ id: `p${i}`, title: "x", source, revision: 3 }));
          tx.oncomplete = () => (request.result.close(), done());
          tx.onerror = () => fail(tx.error);
        };
      }),
    old,
  );

  await page.goto("/");
  await expect(tree(page)).toHaveCount(old.length);
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<{ path: string; source: string }[]>((done) => {
          const request = indexedDB.open("hypomnema");
          request.onsuccess = () => {
            const all = request.result.transaction("files").objectStore("files").getAll();
            all.onsuccess = () => (request.result.close(), done(all.result));
          };
        }),
    );
  const files = await stored();
  const moved = files.map(({ source }) => source);
  // Only an address that was used twice changes.
  const expected = old.map((source) => (source === untitled("p_u2") ? source.replace('"untitled"', '"untitled-2"') : source));
  expect(moved).toEqual(expect.arrayContaining(expected));
  expect(files).toHaveLength(old.length + 1);

  await page.reload();
  await expect(tree(page)).toHaveCount(old.length);
  expect(await stored()).toEqual(files);
  await page.getByRole("button", { name: "p_u1", exact: true }).click();
  expect(await exported(page)).toBe(untitled("p_u1"));
  await page.getByText("Problems in this workspace").click();
  await tree(page).filter({ hasText: /^p_[0-9a-f]{16}$/ }).getByRole("button").first().click();
  await expect(page.getByRole("main")).toContainText("{ damaged");
});

test("opening a file again replaces the page only if the author agrees", async ({ page }) => {
  await page.goto("/");
  const source = await fixture("linear-model");
  await open(page, source);
  await saved(page);
  const changed = source.replace('"visibility"', '"extra": 1,\n  "visibility"');
  const title = JSON.parse(source).title as string;
  await open(page, changed);
  await page.getByRole("dialog", { name: "Replace your saved copy?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(tree(page)).toHaveCount(1);
  expect(await exported(page)).toBe(source);
  await open(page, changed);
  await page.getByRole("dialog").getByRole("button", { name: "Replace" }).click();
  await expect.poll(() => exported(page)).toContain('"extra": 1');
  await expect(page.getByRole("button", { name: `${title} on the website`, exact: true })).toHaveCount(1);
});
