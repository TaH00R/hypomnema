import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { content, downloaded, exported, newPage, open, saved } from "./helpers";

const block = (page: Page) => page.locator(".block.simulation");
const slider = (place: Locator, name: string) => place.getByRole("slider", { name });

async function insert(page: Page, template: string) {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("button", { name: "Simulation", exact: true }).click();
  await block(page).last().getByRole("button", { name: template }).click();
}

async function simulations(page: Page) {
  const { blocks } = JSON.parse(await exported(page));
  return blocks.filter(({ type }: any) => type === "simulation");
}

const doc = (blocks: unknown[]) =>
  JSON.stringify({ schemaVersion: 1, id: "p", slug: "p", title: "T", visibility: "private", status: "draft", blocks });

test("every template runs and is accessible", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "All of them");
  await content(page).click();
  const names = ["Function", "Slope of a curve", "Gradient descent", "Finding a zero", "Bell curve", "Growth with a limit", "Throwing a ball"];
  for (const name of names) await insert(page, name);
  await expect(block(page).locator("figure")).toHaveCount(names.length);
  await expect(block(page).locator(".error")).toHaveCount(0);
  await saved(page);
  await expect(page.locator(".issues")).toHaveCount(0);
  await page.getByText("Change this simulation").nth(2).click();
  expect((await new AxeBuilder({ page }).include(".tiptap").analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.locator(".hyp-page").getByRole("slider").first()).toBeVisible();
  expect((await new AxeBuilder({ page }).include(".hyp-page").analyze()).violations).toEqual([]);
});

test("formulas can be edited, mistakes are explained, and the rest of the block is kept", async ({ page }) => {
  const scene = {
    controls: [{ name: "a", label: "A", value: 2, min: 0, max: 5, unit: "m" }],
    curves: [{ label: "Line", formula: "a*x" }],
    from: 0,
    to: 1,
    later: { kept: true },
  };
  await page.goto("/");
  await open(page, doc([{ id: "s", type: "simulation", version: 1, data: scene }]));
  await page.getByText("Change this simulation").click();
  const formula = block(page).getByLabel("Formula with x");
  await formula.fill("a*x +");
  await expect(block(page).getByRole("alert")).toContainText("the expression is incomplete");
  await expect(formula).toHaveAttribute("aria-invalid", "true");
  await formula.fill("window.alert(1)");
  await expect(block(page).getByRole("alert")).toBeVisible();
  await formula.fill("a*x^2");
  await expect(block(page).getByRole("alert")).toHaveCount(0);
  const largest = block(page).getByLabel("Largest");
  await largest.fill("");
  await largest.pressSequentially("7.5");
  await block(page).getByRole("button", { name: "Add steps" }).click();
  await block(page).getByRole("button", { name: "Remove steps" }).click();
  await saved(page);
  expect((await simulations(page))[0].data).toEqual({
    ...scene,
    controls: [{ ...scene.controls[0], max: 7.5 }],
    curves: [{ label: "Line", formula: "a*x^2" }],
  });
});

test("a simulation works by keyboard", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Keys");
  await content(page).click();
  await insert(page, "Gradient descent");
  await saved(page);
  await page.getByRole("button", { name: "Preview" }).click();
  const view = page.locator(".hyp-page");
  await expect(view.getByText(/^After 20 steps: w = 0\.04612, Loss 0\.002127\.$/)).toBeVisible();
  await slider(view, "Steps shown").focus();
  await page.keyboard.press("Home");
  await expect(view.getByText("At the start: w = 4, Loss 16.")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(view.getByText("After 1 step: w = 3.2, Loss 10.24.")).toBeVisible();
  await slider(view, "Learning rate").focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider(view, "Learning rate")).toHaveAttribute("aria-valuetext", "0.11");
  await expect(view.getByText("After 1 step: w = 3.12,")).toBeVisible();
  await view.getByRole("button", { name: "Reset" }).press("Enter");
  await expect(view.getByText("After 20 steps: w = 0.04612")).toBeVisible();
  await view.getByRole("button", { name: "Play steps" }).press("Enter");
  await view.getByRole("button", { name: "Pause" }).press("Enter");
  await expect(slider(view, "Steps shown")).not.toHaveAttribute("aria-valuetext", "20");
  await view.getByRole("button", { name: "Play steps" }).press("Enter");
  // It ends by itself.
  await expect(view.getByText("After 20 steps:")).toBeVisible({ timeout: 8000 });
  await expect(view.getByRole("button", { name: "Play steps" })).toBeVisible();
  // Trying it out changes nothing in the lesson.
  expect((await simulations(page))[0].data.controls[0].value).toBe(0.1);
});

const hostile = {
  title: "</script><img src=x onerror=alert(1)>",
  note: "<script>alert(2)</script>",
  controls: [{ name: "a", label: "\"><img src=x onerror=alert(3)>", value: 1, min: 0, max: 2 }],
  curves: [{ label: "<svg onload=alert(4)>", formula: "a*x" }],
  from: 0,
  to: 1,
};

test("dots away from the curves are not cut off", async ({ page }) => {
  const scene = {
    controls: [{ name: "b", label: "B", value: 3, min: 0, max: 5 }],
    curves: [{ label: "Line", formula: "b" }],
    from: -1,
    to: 11,
    steps: { count: 10, values: [{ name: "i", start: "0", next: "i + 1" }], point: { x: "i", y: "2*i" } },
  };
  await page.goto("/");
  await open(page, doc([{ id: "s", type: "simulation", version: 1, data: scene }]));
  await expect(block(page).locator(".sim-plot circle.dot:not(.sim-legend *)")).toHaveCount(11);
});

test("text in a simulation is never treated as HTML", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => (dialogs.push(dialog.message()), dialog.dismiss()));
  await page.goto("/");
  await open(page, doc([{ id: "\"><img src=x>", type: "simulation", version: 1, data: hostile }]));
  await expect(block(page).getByText("<svg onload=alert(4)>").first()).toBeVisible();
  await expect(block(page).locator("img, script")).toHaveCount(0);
  await page.getByRole("button", { name: "Preview" }).click();
  const view = page.locator(".hyp-page");
  await slider(view, "onerror").press("ArrowRight");
  await expect(view.locator("img, script")).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test("the website is live, and shows the results without JavaScript", async ({ page, browser }, info) => {
  await page.goto("/");
  await newPage(page, "Plain");
  await saved(page);
  await newPage(page, "Descent");
  await content(page).click();
  await insert(page, "Gradient descent");
  await saved(page);
  expect(await downloaded(page, "Save as web page")).toContain("After 20 steps: w = 0.04612");
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await page.getByRole("checkbox", { name: "Descent" }).check();
  await page.getByRole("checkbox", { name: "Plain" }).check();

  const preview = page.frameLocator("iframe");
  await preview.getByRole("heading", { name: "Descent" }).getByRole("link").click();
  await slider(preview.locator("body"), "Steps shown").press("Home");
  await expect(preview.getByText("At the start: w = 4")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const zip = unzipSync(await readFile(await (await download).path()));
  const files = Object.fromEntries(Object.entries(zip).map(([path, bytes]) => [path, strFromU8(bytes)]));
  expect(files["descent/index.html"]).toContain("site-files/player.js");
  // Pages without a simulation still allow no scripts at all.
  expect(files["plain/index.html"]).not.toContain("script");

  const folder = info.outputPath("website");
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  const server = createServer((request, response) => {
    const text = files[request.url!.slice(1)];
    const type = request.url!.endsWith(".js") ? "text/javascript" : request.url!.endsWith(".css") ? "text/css" : "text/html";
    response.writeHead(text === undefined ? 404 : 200, { "content-type": type }).end(text);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as { port: number };
  const places = [`http://127.0.0.1:${port}/descent/index.html`, pathToFileURL(join(folder, "descent/index.html")).href];

  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({ javaScriptEnabled });
    for (const place of places) {
      const reader = await context.newPage();
      const problems: string[] = [];
      reader.on("console", (message) => message.type() === "error" && problems.push(message.text()));
      reader.on("pageerror", (error) => problems.push(error.message));
      await reader.goto(place);
      await expect(reader.getByText("After 20 steps: w = 0.04612")).toBeVisible();
      await expect(reader.locator(".sim-plot > svg").first()).toBeVisible();
      if (javaScriptEnabled) {
        await slider(reader.locator("body"), "Learning rate").press("End");
        await expect(slider(reader.locator("body"), "Learning rate")).toHaveAttribute("aria-valuetext", "1.1");
        await expect(reader.getByText("After 20 steps: w = 153.4")).toBeVisible();
      } else {
        await expect(reader.getByText("Learning rate: 0.1")).toBeVisible();
      }
      expect(problems.filter((text) => !text.includes("favicon"))).toEqual([]);
      // Last, because it tries to fetch the style sheet, which the page forbids.
      if (javaScriptEnabled) expect((await new AxeBuilder({ page: reader }).analyze()).violations).toEqual([]);
    }
    await context.close();
  }
  server.close();
});
