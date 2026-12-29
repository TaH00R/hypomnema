import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export const fixture = (name: string) =>
  readFile(new URL(`../../../tests/fixtures/pages/${name}.page.json`, import.meta.url), "utf8");

export const content = (page: Page) => page.getByRole("textbox", { name: "Page content" });
export const latex = (page: Page) => page.getByRole("textbox", { name: "Equation (LaTeX)" });
export const saved = (page: Page) =>
  expect(page.getByRole("status")).toHaveText("Saved on this device");

export async function newPage(page: Page, title: string) {
  await page.getByRole("navigation").getByRole("button", { name: "New page" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(title);
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue(title);
}

export async function open(page: Page, source: string) {
  const file = { name: "x.page.json", mimeType: "application/json", buffer: Buffer.from(source) };
  await page.getByLabel("Open file…").setInputFiles(file);
}

export async function downloaded(page: Page, button: string) {
  await page.getByRole("button", { name: "Page menu" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  return readFile(await (await download).path(), "utf8");
}

export const exported = (page: Page) => downloaded(page, "Export");
