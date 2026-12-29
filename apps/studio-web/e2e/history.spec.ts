import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { content, exported, fixture, newPage, open, saved } from "./helpers";

const dialog = (page: Page) => page.getByRole("dialog");
const nav = (page: Page) => page.getByRole("navigation", { name: "Pages" });
const versions = (page: Page) => dialog(page).getByRole("group", { name: "Saved" }).getByRole("radio");

async function menu(page: Page, name: string, item: string) {
  await page.getByRole("button", { name }).click();
  await page.getByRole("button", { name: item }).click();
}

async function write(page: Page, text: string) {
  await content(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
  await saved(page);
}

async function backup(page: Page) {
  const download = page.waitForEvent("download");
  await menu(page, "Workspace menu", "Download backup");
  return readFile(await (await download).path());
}

const openBackup = (page: Page, buffer: Buffer) =>
  page.getByLabel("Open backup", { exact: true }).setInputFiles({ name: "b.zip", mimeType: "application/zip", buffer });

const files = (zip: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(zip)).map(([path, bytes]) => [path, Buffer.from(bytes).toString()]));

test("a backup opens as an equal workspace beside the old one", async ({ page }) => {
  await page.goto("/");
  await open(page, await fixture("unknown-block"));
  await expect(page.getByLabel("Page title")).not.toHaveValue("");
  await newPage(page, "Größe 量");
  await write(page, "Ünïcödé");
  const zip = await backup(page);
  expect(Object.keys(files(zip))).toHaveLength(3);

  await openBackup(page, zip);
  await expect(page.getByLabel("Workspace", { exact: true }).getByRole("option")).toHaveCount(2);
  await expect(nav(page).getByRole("button", { name: "Größe 量", exact: true })).toBeVisible();
  expect(files(await backup(page))).toEqual(files(zip));
});

test("files that are not backups change nothing", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Mine");
  const good = files(await backup(page));
  const zipOf = (entries: Record<string, string | Uint8Array>) =>
    Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v]))));
  const config = good["hypomnema.config.json"]!;
  const bad: [Buffer, string][] = [
    [Buffer.from("hello"), "not a backup, or it is damaged"],
    [zipOf({ "a.txt": "x" }), "not a backup of a workspace"],
    [zipOf({ ...good, "content/x.page.json": new Uint8Array([0xff, 0xfe]) }), "is damaged"],
    [zipOf({ ...good, "content/big": new Uint8Array(201 * 1024 * 1024) }), "too large"],
    [zipOf({ "hypomnema.config.json": config.replace('"schemaVersion": 1', '"schemaVersion": 99') }), "newer"],
  ];
  for (const [buffer, message] of bad) {
    await openBackup(page, buffer);
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(page.getByLabel("Workspace", { exact: true }).getByRole("option")).toHaveCount(1);
  }
  await openBackup(page, zipOf({ ...good, "__MACOSX/x": "x", "../evil": "x" }));
  await expect(page.getByRole("alert")).toContainText("__MACOSX/x, ../evil");
  expect(files(await backup(page))).toEqual(good);
});

test("an earlier version can be restored, and that can be undone", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await newPage(page, "Draft");
  await write(page, "First. ");
  await write(page, "More. ");
  // One version for each stretch of writing, not for each save.
  await page.clock.fastForward("11:00");
  await write(page, "Mistake.");
  await menu(page, "Page menu", "Earlier versions");
  await expect(versions(page)).toHaveCount(2);
  const old = dialog(page).getByRole("region", { name: "This version" });
  await expect(old).toContainText("First. More.");
  await expect(old).not.toContainText("Mistake");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await dialog(page).getByRole("button", { name: "Restore this version" }).click();
  await expect(content(page)).toHaveText("First. More. ");

  await menu(page, "Page menu", "Earlier versions");
  await expect(versions(page)).toHaveCount(3);
  await dialog(page).getByRole("button", { name: "Restore this version" }).click();
  await expect(content(page)).toContainText("Mistake.");
});

test("restoring a version never makes a page public", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Draft");
  await write(page, "Public text");
  await page.getByRole("button", { name: "Website", exact: true }).click();
  const box = page.getByRole("checkbox", { name: "Draft" });
  await box.check();
  await expect(page.frameLocator("iframe").getByRole("link", { name: "Draft" }).first()).toBeVisible();
  await nav(page).getByRole("button", { name: /^Draft/ }).click();
  const publicSource = await exported(page);
  expect(publicSource).toContain('"visibility": "public"');
  // Replacing the page by hand always keeps the version before.
  await open(page, publicSource.replace('"public"', '"private"').replace("Public text", "Private text"));
  await dialog(page).getByRole("button", { name: "Replace" }).click();
  await expect(content(page)).toHaveText("Private text");
  await menu(page, "Page menu", "Earlier versions");
  await dialog(page).getByRole("button", { name: "Restore this version" }).click();
  await expect(content(page)).toHaveText("Public text");
  expect(await exported(page)).toContain('"visibility": "private"');
});

test("deleted pages come back, and history can be erased", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Lost");
  await write(page, "Precious");
  await nav(page).getByRole("button", { name: "Settings for Lost" }).click();
  await dialog(page).getByRole("button", { name: "Delete…" }).click();
  await dialog(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(nav(page).getByRole("button", { name: "Lost", exact: true })).toHaveCount(0);

  await menu(page, "Workspace menu", "Deleted pages");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await dialog(page).getByRole("radio", { name: /Lost/ }).check();
  await dialog(page).getByRole("button", { name: "Restore page" }).click();
  await expect(content(page)).toHaveText("Precious");

  await menu(page, "Workspace menu", "Deleted pages");
  await expect(dialog(page)).toContainText("No page was deleted.");
  await dialog(page).getByRole("button", { name: "Erase history…" }).click();
  await page.getByRole("dialog", { name: "Erase history?" }).getByRole("button", { name: "Erase", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await menu(page, "Page menu", "Earlier versions");
  await expect(dialog(page)).toContainText("There are none yet");
});

test("moving a page keeps its history and does not count as deleting it", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await newPage(page, "Moving");
  await write(page, "One. ");
  await page.clock.fastForward("11:00");
  await write(page, "Two. ");
  await page.getByRole("button", { name: "New chapter" }).click();
  await dialog(page).getByLabel("Name").fill("Target");
  await page.keyboard.press("Enter");
  await expect(nav(page).getByRole("button", { name: "Target", exact: true })).toBeVisible();
  await nav(page).getByRole("button", { name: "Settings for Moving" }).click();
  await dialog(page).getByLabel("Chapter").selectOption({ label: "Target" });
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await menu(page, "Page menu", "Earlier versions");
  await expect(versions(page)).toHaveCount(2);
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await menu(page, "Workspace menu", "Deleted pages");
  await expect(dialog(page)).toContainText("No page was deleted.");
});

test("saved work survives a crash", async ({ page, context }) => {
  await page.goto("/");
  await newPage(page, "Crash");
  await write(page, "Safe text");
  const cdp = await context.newCDPSession(page);
  const crashed = page.waitForEvent("crash");
  void cdp.send("Page.crash").catch(() => {});
  await crashed;
  const again = await context.newPage();
  await again.goto("/");
  await nav(again).getByRole("button", { name: "Crash", exact: true }).click();
  await expect(content(again)).toHaveText("Safe text");
});

// Browsers either refuse the write or cancel the transaction when it is about to be stored.
for (const how of ["write", "transaction"]) {
  test(`a full disk is explained and nothing is lost (${how} fails)`, async ({ page }) => {
    await page.goto("/");
    await newPage(page, "Full");
    await write(page, "Before. ");
    await page.evaluate((how) => {
      const { put } = IDBObjectStore.prototype;
      const full = () => new DOMException("full", "QuotaExceededError");
      IDBObjectStore.prototype.put = function (...args) {
        if (!(window as any).full) return put.apply(this, args);
        if (how === "write") throw full();
        Object.defineProperty(this.transaction, "error", { get: full });
        const request = put.apply(this, args);
        this.transaction.abort();
        return request;
      };
      (window as any).full = true;
    }, how);
    await content(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("After.");
    await expect(page.getByRole("status")).toContainText("no space left");
    // The text can still be taken elsewhere, and is saved once there is space.
    expect(await exported(page)).toContain("Before. After.");
    await page.evaluate(() => ((window as any).full = false));
    await write(page, "!");
    await page.reload();
    await expect(content(page)).toHaveText("Before. After.!");
  });
}
