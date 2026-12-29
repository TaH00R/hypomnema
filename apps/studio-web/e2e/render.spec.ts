import { expect, test } from "@playwright/test";
import { downloaded, exported, fixture, open } from "./helpers";

// Built by the web server command in playwright.config.ts.
const loadRenderer = () =>
  import(new URL("../../../packages/renderer/dist/document.js", import.meta.url).href) as Promise<
    typeof import("@hypomnema/renderer/document")
  >;

const FIXTURES = ["all-blocks", "linear-model", "rich-text", "unknown-block", "hostile-text", "inline-math"];

for (const name of FIXTURES) {
  test(`${name}: preview, browser export and Node agree, without JavaScript`, async ({
    page,
    browser,
  }) => {
    await page.goto("/");
    const source = await fixture(name);
    await open(page, source);
    const html = await downloaded(page, "Save as web page");

    // Node gives the same bytes as the browser.
    const css = /<style>(.*?)<\/style>/s.exec(html)![1]!;
    const { renderDocument } = await loadRenderer();
    expect(renderDocument(JSON.parse(source), css)).toBe(html);

    // The saved file, opened from disk with scripts off, shows what the preview shows.
    await page.getByRole("button", { name: "Preview" }).click();
    const context = await browser.newContext({ javaScriptEnabled: false });
    const reader = await context.newPage();
    const requests: string[] = [];
    reader.on("request", (request) => requests.push(request.url()));
    await reader.setContent(html);
    const article = (target: typeof page) =>
      target.locator(".hyp-page").evaluate((element) => {
        // A saved page holds no players, only links to such videos.
        for (const video of element.querySelectorAll(".hyp-embed, .hyp-video-link")) video.remove();
        return element.outerHTML;
      });
    expect(await article(reader)).toBe(await article(page));
    expect(await reader.locator("script").count()).toBe(0);
    expect(requests.filter((url) => !url.startsWith("data:"))).toEqual([]);
    await context.close();
  });
}

test("text from a page is never treated as HTML", async ({ page, context }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => (dialogs.push(dialog.message()), dialog.dismiss()));
  await page.goto("/");
  await open(page, await fixture("hostile-text"));
  await page.getByRole("button", { name: "Preview" }).click();
  const view = page.locator(".hyp-page");
  await expect(view.getByRole("heading")).toHaveText("</title><script>alert(7)</script>");
  await expect(view.locator("script, img, a")).toHaveCount(0);

  const reader = await context.newPage();
  reader.on("dialog", (dialog) => (dialogs.push(dialog.message()), dialog.dismiss()));
  await reader.setContent(await downloaded(page, "Save as web page"));
  await expect(reader.locator("script, img, a")).toHaveCount(0);
  await expect(reader).toHaveTitle("</title><script>alert(7)</script>");
  expect(dialogs).toEqual([]);
});

test("math uses its own fonts in the saved page", async ({ page, context }) => {
  await page.goto("/");
  await open(page, await fixture("linear-model"));
  const html = await downloaded(page, "Save as web page");
  const reader = await context.newPage();
  await reader.setContent(html);
  const loaded = await reader.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === "loaded").length;
  });
  expect(loaded).toBeGreaterThan(0);
  expect(html.length).toBeLessThan(600_000);
});

test("preview shows unsaved edits and returns to the editor", async ({ page }) => {
  await page.goto("/");
  await open(page, await fixture("rich-text"));
  await page.getByLabel("Page title").fill("Changed");
  const preview = page.getByRole("button", { name: "Preview" });
  await preview.click();
  await expect(page.locator(".hyp-page h1")).toHaveText("Changed");
  await expect(page.getByLabel("Page title")).toBeHidden();
  await preview.click();
  await expect(page.getByLabel("Page title")).toHaveValue("Changed");
  expect(JSON.parse(await exported(page)).title).toBe("Changed");
});
