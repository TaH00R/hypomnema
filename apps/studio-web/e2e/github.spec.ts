import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FakeBroker } from "./fakeBroker";
import { content, newPage, saved } from "./helpers";

const CODE = { "README.md": "# Notes\n", "src/model.py": "print(1)\n", "notebooks/a.ipynb": "{}" };

const dialog = (page: Page) => page.getByRole("dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const save = (page: Page) => page.getByRole("navigation").getByRole("button", { name: "Save to GitHub" }).click();

async function write(page: Page, text: string) {
  await content(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
  await saved(page);
}

/** Saves a new workspace with one page to the fake repository. */
async function connect(page: Page, broker: FakeBroker) {
  await broker.serve(page.context());
  await page.goto("/");
  await newPage(page, "Vectors");
  await write(page, "Arrows. ");
  await save(page);
  await press(page, "Continue");
  await expect(dialog(page).getByLabel("Pages")).toBeVisible();
  await press(page, "Continue");
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  await press(page, "Close");
}

async function openElsewhere(context: BrowserContext, broker: FakeBroker) {
  const page = await context.newPage();
  await broker.serve(context);
  await page.goto("/");
  await page.getByRole("button", { name: "Open from GitHub" }).click();
  await press(page, "Continue");
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Vectors", exact: true }).click();
  return page;
}

const PAGE = "course/content/vectors.page.json";

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("lessons are saved beside existing work, which is never touched", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await broker.serve(page.context());
  await page.goto("/");
  await newPage(page, "Vectors");
  await write(page, "Arrows.");
  await save(page);
  await expect(dialog(page).getByRole("radio", { name: "ada/notes private" })).toBeChecked();
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("src (code)");
  await expect(dialog(page).getByLabel("Pages")).toHaveValue("course/content");
  await press(page, "Continue");
  await expect(dialog(page).getByRole("listitem")).toHaveText([`New: ${PAGE}`, "New: hypomnema.config.json"]);
  // Nothing is sent before the author agrees.
  expect(broker.commits).toHaveLength(1);
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  await press(page, "Close");
  expect(broker.files).toMatchObject(CODE);
  expect(broker.files[PAGE]).toContain("Arrows.");

  // The open page moved to the new folder and stays editable; only it is sent next time.
  await write(page, " More.");
  await save(page);
  await expect(dialog(page).getByRole("listitem")).toHaveText([`Changed: ${PAGE}`]);
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  expect(broker.touched.at(-1)).toEqual([PAGE]);
  await press(page, "Close");

  await page.getByRole("button", { name: "Settings for Vectors" }).click();
  await press(page, "Delete…");
  await press(page, "Delete for good");
  await save(page);
  await expect(dialog(page).getByRole("listitem")).toHaveText([`Deleted: ${PAGE}`, "Changed: hypomnema.config.json"]);
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  expect(Object.keys(broker.files).sort()).toEqual([...Object.keys(CODE), "hypomnema.config.json"].sort());
  await press(page, "Close");
  await save(page);
  await expect(dialog(page)).toContainText("Everything is saved");
});

test("a public repository comes with a warning, and signing in returns to the page", async ({ page }) => {
  const broker = new FakeBroker({ "README.md": "x" });
  broker.isPrivate = false;
  broker.signedIn = false;
  await broker.serve(page.context());
  await page.route("http://broker.test/login", (route) => {
    broker.signedIn = true;
    return route.fulfill({ status: 303, headers: { location: "http://localhost:4173/" } });
  });
  await page.goto("/");
  await newPage(page, "Vectors");
  const address = page.url();
  await save(page);
  await dialog(page).getByRole("link", { name: "Connect to GitHub" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Vectors");
  expect(page.url()).toBe(address);
  // The dialog continues by itself.
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("Anyone can read everything");
  await expect(dialog(page).getByLabel("Pages")).toHaveValue("content");
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("Anyone can read everything");
});

test("newer work on GitHub is merged, and conflicts are the author's choice", async ({ page, browser }) => {
  const broker = new FakeBroker({ ...CODE });
  await connect(page, broker);
  const context = await browser.newContext({ baseURL: "http://localhost:4173" });
  const other = await openElsewhere(context, broker);
  await expect(content(other)).toContainText("Arrows.");

  // The other author adds a page and changes the shared one.
  await newPage(other, "Matrices");
  await other.getByRole("button", { name: "Vectors", exact: true }).click();
  await write(other, "Theirs.");
  await save(other);
  await press(other, "Save to GitHub");
  await expect(dialog(other)).toContainText("Saved to GitHub.");
  await press(other, "Close");

  await write(page, "Mine.");
  await save(page);
  await expect(dialog(page)).toContainText("newer changes on GitHub");
  await expect(dialog(page).getByRole("listitem")).toHaveText([
    "New: course/content/matrices.page.json",
    "Changed: hypomnema.config.json",
  ]);
  await expect(dialog(page).getByLabel(PAGE)).toHaveValue("mine");
  await press(page, "Get changes");
  // Only my page is left to save, still with my text.
  await expect(dialog(page).getByRole("listitem")).toHaveText([`Changed: ${PAGE}`]);
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  await press(page, "Close");
  expect(broker.files[PAGE]).toContain("Mine.");
  expect(Object.keys(broker.files)).toContain("course/content/matrices.page.json");
  await expect(page.getByRole("button", { name: "Matrices", exact: true })).toBeVisible();

  // The other way round: take GitHub's version, which the open editor then shows.
  await write(other, "Again.");
  await save(other);
  await dialog(other).getByLabel(PAGE).selectOption("theirs");
  await press(other, "Get changes");
  await expect(dialog(other)).toContainText("Everything is saved");
  await press(other, "Close");
  await expect(content(other)).toContainText("Mine.");
  await expect(content(other)).not.toContainText("Again.");
  await context.close();
});

test("a commit that loses a race overwrites nothing and can be tried again", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await connect(page, broker);
  await write(page, "Mine.");
  await save(page);
  broker.beforeCommit = () => broker.push({ "src/model.py": "print(2)\n" });
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Nothing was overwritten");
  expect(broker.files[PAGE]).not.toContain("Mine.");
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  expect(broker.files[PAGE]).toContain("Mine.");
  expect(broker.files["src/model.py"]).toBe("print(2)\n");
});

test("a commit whose reply got lost is recognised as saved", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await connect(page, broker);
  await write(page, "Mine.");
  await save(page);
  broker.loseReply = true;
  await press(page, "Save to GitHub");
  await expect(dialog(page).getByRole("alert")).toContainText("cannot be reached");
  await press(page, "Cancel");
  await save(page);
  await expect(dialog(page)).toContainText("Everything is saved");
  expect(broker.commits).toHaveLength(3);
});

test("files the studio cannot read are left alone and never overwritten", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await connect(page, broker);
  broker.push({ "course/content/photo.png": "\0", "course/content/maps.page.json": "\0" });
  const before = broker.blobsRead;
  await save(page);
  await expect(dialog(page)).toContainText("Everything is saved");
  // Unchanged files are not read again.
  expect(broker.blobsRead - before).toBe(2);
  await press(page, "Close");
  await newPage(page, "Maps");
  await save(page);
  await expect(dialog(page).getByRole("alert")).toContainText("GitHub already has another file");
  expect(broker.files["course/content/maps.page.json"]).toBe("\0");
});

test("opening a repository without a project offers to start one there", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await broker.serve(page.context());
  await page.goto("/");
  await page.getByRole("button", { name: "Open from GitHub" }).click();
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("no Hypomnema pages yet");
  await expect(dialog(page).getByLabel("Pages")).toHaveValue("course/content");
  await press(page, "Create workspace");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByLabel("Workspace", { exact: true }).locator("option:checked")).toHaveText("notes");
  // Nothing is sent until the author saves.
  expect(broker.commits).toHaveLength(1);
  await newPage(page, "Vectors");
  await save(page);
  await expect(dialog(page).getByRole("listitem")).toHaveText([`New: ${PAGE}`, "New: hypomnema.config.json"]);
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  expect(broker.files).toMatchObject(CODE);
});

test("a repository with a broken project is not opened", async ({ page }) => {
  const broker = new FakeBroker({ ...CODE });
  await broker.serve(page.context());
  const layout = { content: "../..", simulations: "s", assets: "a" };
  broker.push({ "hypomnema.config.json": JSON.stringify({ schemaVersion: 1, id: "w", title: "T", layout }) });
  await page.goto("/");
  await page.getByRole("button", { name: "Open from GitHub" }).click();
  await press(page, "Continue");
  await expect(dialog(page).getByRole("alert")).toContainText("is not allowed");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Workspace", { exact: true }).getByRole("option")).toHaveCount(1);
});
