import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { FakeBroker } from "./fakeBroker";

// The studio as it is in the desktop and mobile apps, with the shell replaced by a few lines.
test.use({ baseURL: "http://localhost:4174" });

const page_ = JSON.stringify({
  schemaVersion: 1, id: "p_l", slug: "lesson", title: "Lesson", visibility: "private", status: "draft",
  blocks: [{ id: "b_1", type: "paragraph", version: 1, data: { text: [{ text: "One" }] } }],
});
const files = {
  "content/lesson.page.json": page_,
  "hypomnema.config.json": JSON.stringify({ schemaVersion: 1, id: "c_1", title: "Shared notes" }),
};

test("signs in through another browser, then opens and saves files", async ({ page, context }) => {
  const broker = new FakeBroker(files);
  Object.assign(broker, { signedIn: false, secret: "app-secret" });
  await broker.serve(context);
  await page.addInitScript(() => {
    const saved: object[] = [];
    Object.assign(window, { saved });
    // The dialog plugin does the same, so any question asked this way counts as a yes.
    window.confirm = (async () => false) as never;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (saved.length === 1) throw "no space left";
        saved.push({ command, ...args });
        return undefined as never;
      },
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Open from GitHub" }).first().click();
  const link = page.getByRole("link", { name: "Connect to GitHub" });
  await expect(link).toHaveAttribute("href", /^http:\/\/broker\.test\/login\?app=[\w-]{43}$/);
  const [verifier, address] = await page.evaluate(() => [
    localStorage.getItem("hypomnema-sign-in")!,
    document.querySelector<HTMLAnchorElement>("dialog a")!.href,
  ]);
  expect(address).toContain(createHash("sha256").update(verifier!).digest("base64url"));
  // The shell opens the browser and keeps the studio where it is.
  await link.evaluate((link) => link.addEventListener("click", (event) => event.preventDefault()));
  await link.click();

  // By hand first, with a wrong code, and then as the browser does it.
  await page.getByText("It did not bring me back").click();
  await page.getByLabel("Paste a code").fill("bad");
  await page.getByRole("button", { name: "Use this code" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await page.evaluate(() => {
    window.hypomnemaCode = "good";
    window.dispatchEvent(new Event("hypomnema-code"));
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Lesson", exact: true }).click();
  await expect(page.locator(".tiptap")).toHaveText("One");
  expect(await page.evaluate(() => localStorage.getItem("hypomnema-sign-in"))).toBeNull();

  const menu = async (item: string) => {
    await page.getByRole("button", { name: "Page menu" }).click();
    await page.getByRole("button", { name: item }).click();
  };
  await menu("Export");
  const [file] = await page.evaluate(() => (window as any).saved);
  expect(file).toMatchObject({ command: "save_file", name: "p_l.page.json" });
  expect(Buffer.from(file.content, "base64").toString()).toContain('"One"');
  await menu("Save as web page");
  await expect(page.getByRole("alert")).toContainText("no space left");

  // The desktop app says that it closes, which must not lose the last words.
  await page.locator(".tiptap").click();
  await page.waitForTimeout(300);
  await page.keyboard.type("Last words ");
  await page.evaluate(() => window.dispatchEvent(new Event("hypomnema-closing")));
  await expect(page.getByRole("status")).toContainText("Saved on this device", { timeout: 400 });
  await page.reload();
  await expect(page.locator(".tiptap")).toContainText("Last words");
});

test("a code that nobody asked for does nothing", async ({ page, context }) => {
  const broker = new FakeBroker(files);
  broker.secret = "someone-else";
  await broker.serve(context);
  await page.goto("/");
  await page.evaluate(() => {
    window.hypomnemaCode = "good";
    window.dispatchEvent(new Event("hypomnema-code"));
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => localStorage.getItem("hypomnema-session"))).toBeNull();
});
