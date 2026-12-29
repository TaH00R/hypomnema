import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { content, newPage, saved, seed } from "./helpers";

const nav = (page: Page) => page.getByRole("navigation", { name: "Pages" });
const preview = (page: Page) => page.frameLocator("iframe");
const openSite = (page: Page) => page.getByRole("button", { name: "Website", exact: true }).click();

type Files = Record<string, string>;

const doc = (id: string, title: string, visibility: string, blocks: unknown[] = []) =>
  JSON.stringify({ schemaVersion: 1, id, slug: id, title, visibility, status: "draft", blocks });
const chapter = (id: string, title: string, extra = {}) =>
  JSON.stringify({ schemaVersion: 1, id, title, ...extra });
const text = (id: string, text: string, type = "paragraph", more = {}) => ({
  id,
  type,
  version: 1,
  data: { ...more, text: [{ text }] },
});

const TUTORIAL: Files = {
  "hypomnema.config.json": JSON.stringify({
    schemaVersion: 1,
    id: "w",
    title: "ML Tutorial",
    children: ["home", "maths", "models"],
    site: { theme: "modern", color: "teal", description: "From the start" },
  }),
  "content/home.page.json": doc("home", "Home", "public", [text("a", "Welcome text")]),
  "content/mathematics/_module.json": chapter("maths", "Mathematics", { color: "blue", description: "Foundations" }),
  "content/mathematics/algebra/_module.json": chapter("algebra", "Linear algebra"),
  "content/mathematics/algebra/vectors.page.json": doc("vectors", "Vectors", "public", [
    text("h1", "Length", "heading", { level: 2 }),
    { id: "e", type: "equation", version: 1, data: { latex: "\\sqrt{x}", display: true } },
    text("h2", "Angle", "heading", { level: 2 }),
    { id: "c", type: "code", version: 1, data: { code: "print(1)", language: "python" } },
  ]),
  "content/mathematics/algebra/draft.page.json": doc("draft", "Unfinished draft", "private"),
  "content/models/_module.json": chapter("models", "Models", { color: "orange" }),
  "content/models/regression.page.json": doc("regression", "Regression", "public", [text("r", "Fit a line")]),
};

async function downloadSite(page: Page): Promise<Files> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const zip = unzipSync(await readFile(await (await download).path()));
  return Object.fromEntries(Object.entries(zip).map(([path, bytes]) => [path, strFromU8(bytes)]));
}

const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css" };

/** Serves the files below `base`, as GitHub Pages does for a project. */
async function serve(files: Files, base: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    let path = decodeURIComponent(request.url!.split("?")[0]!);
    if (path.endsWith("/")) path += "index.html";
    const body = path.startsWith(base) ? files[path.slice(base.length)] : undefined;
    const type = TYPES[path.split(".").pop()!] ?? "text/plain";
    response.writeHead(body === undefined ? 404 : 200, { "content-type": type }).end(body);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as { port: number };
  return { server, origin: `http://127.0.0.1:${port}` };
}

test("pages stay private until they are chosen, and the preview follows", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "First lesson");
  await content(page).click();
  await page.keyboard.type("Hello readers");
  await saved(page);
  await openSite(page);
  await expect(page.getByRole("status")).toContainText("0 of 1 page is on the website");
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download" })).toBeDisabled();

  await page.getByRole("checkbox", { name: "First lesson" }).check();
  await preview(page).getByRole("heading", { name: "First lesson" }).getByRole("link").click();
  await expect(preview(page).getByText("Hello readers")).toBeVisible();
  await page.reload();
  await openSite(page);
  await expect(page.getByRole("checkbox", { name: "First lesson" })).toBeChecked();
  await page.getByRole("checkbox", { name: "First lesson" }).uncheck();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("a chapter's box puts all its pages on the website", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  const maths = page.getByRole("checkbox", { name: "Mathematics" });
  await expect(maths).toHaveJSProperty("indeterminate", true);
  await maths.check();
  await expect(page.getByRole("checkbox", { name: "Unfinished draft" })).toBeChecked();
  await maths.uncheck();
  await expect(page.getByRole("checkbox", { name: "Vectors" })).not.toBeChecked();
  await expect(preview(page).getByRole("link", { name: "Mathematics" })).toHaveCount(0);
});

test("all pages can be chosen at once, and chapters fold", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  const status = page.getByRole("status");
  await expect(status).toContainText("3 of 4 pages");
  await page.getByRole("button", { name: "Select all" }).click();
  await expect(status).toContainText("4 of 4 pages");
  await expect(page.getByRole("checkbox", { name: "Unfinished draft" })).toBeChecked();
  await page.getByRole("button", { name: "Select none" }).click();
  await expect(status).toContainText("0 of 4 pages");
  await page.getByRole("button", { name: "Pages in Mathematics" }).click();
  await expect(page.getByRole("checkbox", { name: "Vectors" })).toHaveCount(0);
  // A folded chapter still chooses all its pages.
  await page.getByRole("checkbox", { name: "Mathematics" }).check();
  await expect(status).toContainText("2 of 4 pages");
  // The preview is made from what is stored.
  await expect(preview(page).getByRole("link", { name: "Mathematics" }).first()).toBeVisible();
  await page.reload();
  await openSite(page);
  await expect(status).toContainText("2 of 4 pages");
  const { violations } = await new AxeBuilder({ page }).include(".site-settings").analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
});

test("only the page that is pointed at lights up in a card", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  const link = preview(page).locator(".cards ul a", { hasText: "Linear algebra" });
  const looks = () =>
    link.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e.closest(".cards > li")!).borderColor]);
  const [plain, border] = await looks();
  await link.hover();
  await expect.poll(async () => (await looks())[0]).not.toBe(plain);
  expect((await looks())[1]).toBe(border);
  await preview(page).getByText("Foundations").hover({ force: true });
  await expect.poll(async () => (await looks())[1]).not.toBe(border);
  await expect.poll(async () => (await looks())[0]).toBe(plain);
});

test("the preview can be as narrow as a phone", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  await page.getByTitle("Phone").click();
  await expect(page.locator("iframe")).toHaveCSS("width", "390px");
  await page.getByTitle("Computer").click();
  await expect(page.locator("iframe")).not.toHaveCSS("width", "390px");
});

test("two quick choices are both kept", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  await expect(preview(page).getByText("Welcome text")).toBeVisible();
  await page.evaluate(() => {
    for (const label of ["Vivid", "Regression"])
      [...document.querySelectorAll<HTMLElement>(".site-settings label")]
        .find((e) => e.textContent!.includes(label))!
        .click();
    document.querySelector<HTMLElement>(".site-settings [title=red]")!.click();
  });
  await expect(preview(page).locator("html")).toHaveAttribute("data-color", "red");
  await page.reload();
  await openSite(page);
  await expect(page.getByRole("radio", { name: /Vivid/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: "red", exact: true })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Regression" })).not.toBeChecked();
});

test("the preview can be browsed, and styles are kept", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  const site = preview(page);
  await site.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Mathematics" }).click();
  await expect(site.getByText("Foundations")).toBeVisible();
  await expect(site.locator("html")).toHaveAttribute("data-color", "blue");
  await site.getByRole("navigation", { name: "Mathematics" }).getByRole("link", { name: "Vectors" }).click();
  await expect(site.getByRole("heading", { level: 1 })).toHaveText("Vectors");

  await page.getByRole("radio", { name: /Textbook/ }).check();
  await expect(site.locator("html")).toHaveAttribute("data-theme", "textbook");
  await expect(site.getByRole("heading", { level: 1 })).toHaveText("Vectors");
  await page.getByRole("radio", { name: "purple" }).check();
  await page.getByLabel("Short description").fill("All of it");
  await page.getByLabel("Short description").blur();
  await site.getByRole("link", { name: "ML Tutorial" }).first().click();
  await expect(site.getByText("All of it")).toBeVisible();
  await expect(site.locator("html")).toHaveAttribute("data-color", "purple");

  await nav(page).getByRole("button", { name: "Settings for Models" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "green" }).check();
  await page.getByRole("dialog").getByLabel("Introduction on the website").fill("Learn from data");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(site.getByText("Learn from data")).toBeVisible();
  await expect(site.locator('.cards > [data-color="green"]')).toHaveCount(1);
});

test("the downloaded website holds nothing private and works in a subfolder", async ({ page, browser }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  await expect(preview(page).getByText("Welcome text")).toBeVisible();
  const files = await downloadSite(page);
  expect(Object.keys(files).sort()).toEqual([
    "index.html",
    "mathematics/algebra/index.html",
    "mathematics/algebra/vectors/index.html",
    "mathematics/index.html",
    "models/index.html",
    "models/regression/index.html",
    "site-files/math.css",
    "site-files/site.css",
  ]);
  const all = JSON.stringify(files);
  for (const secret of ["draft", "Unfinished", "<script"]) expect(all).not.toContain(secret);

  for (const base of ["/", "/some-repo/"]) {
    const { server, origin } = await serve(files, base);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const reader = await context.newPage();
    const failed: string[] = [];
    reader.on("response", (r) => r.status() >= 400 && !r.url().endsWith("favicon.ico") && failed.push(r.url()));
    const visited: string[] = [];
    await reader.goto(origin + base);
    // "Next" leads through the whole website.
    for (;;) {
      visited.push(await reader.title());
      const hrefs = await reader.locator("a").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
      for (const href of new Set(hrefs)) {
        expect(href.startsWith(origin + base), href).toBe(true);
        expect((await reader.request.get(href)).status(), href).toBe(200);
      }
      const next = reader.locator('a[rel="next"], .start .cards h2 a').first();
      if ((await next.count()) === 0 || visited.length > 9) break;
      await next.click();
    }
    expect(visited).toHaveLength(6);
    expect(failed).toEqual([]);
    await context.close();
    server.close();
  }
});

const LOOKS = ["Modern", "Minimal", "Textbook", "Technical", "Vivid"].flatMap((theme) =>
  (["light", "dark"] as const).map((colorScheme) => ({ theme, colorScheme })),
);
for (const { theme, colorScheme } of LOOKS) {
  test(`the ${theme} theme is accessible in ${colorScheme} mode`, async ({ page, context }) => {
    // Sixteen scans take a while on a slow computer.
    test.slow();
    await seed(page, TUTORIAL);
    await openSite(page);
    await page.getByRole("radio", { name: new RegExp(theme) }).check();
    await expect(preview(page).locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
    const files = await downloadSite(page);
    const { server, origin } = await serve(files, "/");
    const reader = await context.newPage();
    await reader.emulateMedia({ colorScheme });
    for (const path of ["/", "/mathematics/", "/mathematics/algebra/vectors/", "/models/regression/"]) {
      for (const width of [1400, 390]) {
        await reader.setViewportSize({ width, height: 800 });
        await reader.goto(origin + path);
        const { violations } = await new AxeBuilder({ page: reader }).analyze();
        const found = violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 120))]);
        expect(found, `${colorScheme} ${path} ${width}`).toEqual([]);
        const overflow = await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(overflow, `${path} ${width}`).toBeLessThanOrEqual(0);
      }
    }
    // Every color, on the page that uses it most.
    await reader.setViewportSize({ width: 1400, height: 800 });
    await reader.goto(`${origin}/`);
    for (const color of ["teal", "blue", "green", "purple", "red", "orange", "pink", "gray"]) {
      await reader.evaluate((color) => {
        for (const e of document.querySelectorAll("[data-color]")) e.setAttribute("data-color", color);
      }, color);
      const { violations } = await new AxeBuilder({ page: reader }).withRules(["color-contrast"]).analyze();
      expect(violations.flatMap(({ nodes }) => nodes.map(({ html }) => html)), `${colorScheme} ${color}`).toEqual([]);
    }
    server.close();
  });
}

for (const [layout, name] of [["list", "Contents list"], ["guide", "Guide"], ["paper", "Research paper"]] as const) {
  test(`the ${layout} layout leads everywhere and is accessible in every theme`, async ({ page, context }) => {
    test.slow();
    await seed(page, TUTORIAL);
    await openSite(page);
    await page.getByRole("radio", { name: new RegExp(`^${name}`) }).check();
    await page.getByRole("checkbox", { name: "Number chapters and sections" }).check();
    await page.getByLabel("Authors").fill("Ada Example, Alan <b>Sample</b>");
    await page.getByLabel("Authors").blur();
    const site = preview(page);
    await expect(site.locator(".authors")).toHaveText("Ada Example, Alan <b>Sample</b>");
    await expect(site.locator("html")).toHaveAttribute("data-layout", layout);
    await expect(site.locator("html")).toHaveAttribute("data-numbered", "true");
    const { server, origin } = await serve(await downloadSite(page), "/");
    const reader = await context.newPage();
    await reader.goto(origin);
    // One click from the start page.
    await reader.locator("main").getByRole("link", { name: "1.1.1 Vectors" }).click();
    await expect(reader.getByRole("heading", { level: 1 })).toHaveText("1.1.1 Vectors");
    const heading = await reader.locator("h2", { hasText: "Angle" }).evaluate((e) => getComputedStyle(e, "::before").content);
    expect(heading).toContain("1.1.1.");
    await expect(reader.getByRole("navigation", { name: "On this page" })).toBeVisible();
    await expect(reader.getByRole("navigation", { name: "All pages" })).toHaveCount(layout === "guide" ? 1 : 0);
    for (const path of ["/", "/mathematics/", "/mathematics/algebra/vectors/"]) {
      await reader.goto(origin + path);
      for (const theme of ["modern", "minimal", "textbook", "technical", "vivid"]) {
        await reader.evaluate((theme) => (document.documentElement.dataset["theme"] = theme), theme);
        for (const [colorScheme, width] of [["light", 1400], ["dark", 390]] as const) {
          await reader.emulateMedia({ colorScheme });
          await reader.setViewportSize({ width, height: 800 });
          const { violations } = await new AxeBuilder({ page: reader }).analyze();
          const found = violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 120))]);
          expect(found, `${theme} ${path} ${width}`).toEqual([]);
          const overflow = await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          expect(overflow, `${theme} ${path} ${width}`).toBeLessThanOrEqual(0);
        }
      }
    }
    server.close();
    await page.reload();
    await openSite(page);
    await expect(page.getByRole("radio", { name: new RegExp(`^${name}`) })).toBeChecked();
  });
}

test("every app theme is readable, and the choice is kept", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  await expect(preview(page).getByText("Welcome text")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Appearance" }).click();
  for (const mode of ["Light", "Dark"]) {
    await page.getByText(mode, { exact: true }).click();
    for (const look of ["Teal", "Ocean", "Iris", "Paper", "Mono"]) {
      await page.getByText(look, { exact: true }).click();
      const { violations } = await new AxeBuilder({ page }).exclude("iframe").analyze();
      const found = violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 120))]);
      expect(found, `${look} ${mode}`).toEqual([]);
    }
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-look", "mono");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("a logo is shown beside the title and in the browser tab, until it is removed", async ({ page }) => {
  await seed(page, TUTORIAL);
  await openSite(page);
  const logo = page.getByLabel("Choose a logo");
  const svg = (inside: string) => ({
    name: "My Logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inside}</svg>`),
  });
  await logo.setInputFiles(svg("<script>alert(1)</script>"));
  await expect(page.getByRole("alert")).toContainText("contains a program");
  await logo.setInputFiles(svg('<circle cx="5" cy="5" r="5" fill="teal"/>'));
  await expect(page.getByAltText("Your logo")).toBeVisible();
  await expect(preview(page).locator(".brand img")).toBeVisible();
  await expect(preview(page).locator(".brand")).toHaveText("ML Tutorial");
  // Other choices leave it alone.
  await page.getByLabel("Authors").fill("Ada");
  await page.getByLabel("Authors").blur();
  await expect(preview(page).locator("footer")).toContainText("Ada");
  if (process.env["SHOT"]) await page.screenshot({ path: process.env["SHOT"], fullPage: true });

  const files = await downloadSite(page);
  expect(files["site-files/images/my-logo.svg"]).toContain("<circle");
  const { server, origin } = await serve(files, "/notes/");
  await page.goto(`${origin}/notes/mathematics/algebra/vectors/`);
  const address = "../../../site-files/images/my-logo.svg";
  await expect(page.locator(".brand img")).toHaveAttribute("src", address);
  await expect(page.locator("link[rel=icon]")).toHaveAttribute("href", address);
  server.close();

  await page.goto("/");
  await openSite(page);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(preview(page).locator(".brand img")).toHaveCount(0);
  const without = await downloadSite(page);
  expect(Object.keys(without).filter((path) => path.includes("logo"))).toEqual([]);
  expect(without["index.html"]).not.toContain('rel="icon"');
});
