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

/** Puts files into the workspace that the studio opened with. */
export async function seed(page: Page, files: Record<string, string>) {
  await page.goto("/");
  await expect(page.getByText("Write your first page")).toBeVisible();
  await page.evaluate(
    (files) =>
      new Promise<void>((done, fail) => {
        const request = indexedDB.open("hypomnema");
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["workspaces", "files"], "readwrite");
          tx.objectStore("workspaces").getAllKeys().onsuccess = (event) => {
            const [workspace] = (event.target as IDBRequest<IDBValidKey[]>).result;
            for (const [path, source] of Object.entries(files))
              tx.objectStore("files").put({ workspace, path, source, revision: 1 });
          };
          tx.oncomplete = () => (db.close(), done());
          tx.onerror = () => fail(tx.error);
        };
      }),
    files,
  );
  await page.reload();
}

/** For tests about LaTeX itself. Others get the visual editor, as authors do. */
export const LATEX = {
  storageState: {
    cookies: [],
    origins: [{ origin: "http://localhost:4173", localStorage: [{ name: "math-input", value: "code" }] }],
  },
};
