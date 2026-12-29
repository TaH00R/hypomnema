import { expect, test, type Page } from "@playwright/test";
import { FakeBroker } from "../e2e/fakeBroker";
import { content, newPage, saved, seed } from "../e2e/helpers";
import { OUTPUT, Recorder } from "./recorder";
import { TUTORIAL } from "./tutorial";

// Makes all pictures of docs/GUIDE.md: `pnpm guide`. GitHub is imitated here.

const nav = (page: Page) => page.getByRole("navigation", { name: "Pages" });
const dialog = (page: Page) => page.getByRole("dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const site = (page: Page) => page.frameLocator("iframe");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const openPage = (page: Page, name: RegExp) => nav(page).getByRole("button", { name }).click();

async function shot(page: Page, name: string) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUTPUT}${name}.png` });
}

async function start(page: Page) {
  const broker = new FakeBroker({ "README.md": "# Notes" });
  broker.isPrivate = false;
  await broker.serve(page.context());
  await seed(page, TUTORIAL);
  await expect(nav(page).getByRole("button", { name: /^Vectors/ })).toBeVisible();
}

async function saveToGitHub(page: Page) {
  await button(page, "Save to GitHub").click();
  await press(page, "Continue");
  await expect(dialog(page).getByLabel("Pages")).toBeVisible();
  await press(page, "Continue");
  await expect(dialog(page)).toContainText("These files change");
}

test("editor", async ({ page }) => {
  await start(page);
  await openPage(page, /^Vectors/);
  await expect(content(page)).toBeVisible();
  await shot(page, "editor");
  await page.getByRole("button", { name: "Preview" }).click();
  await shot(page, "preview");
  await page.getByRole("button", { name: "Preview" }).click();
  await button(page, "Appearance").click();
  await page.getByText("Dark", { exact: true }).click();
  await page.getByText("Ocean", { exact: true }).click();
  await shot(page, "app-themes");
});

test("history", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-28T09:30:00") });
  await start(page);
  await openPage(page, /^Matrices/);
  await page.clock.fastForward("25:00");
  for (const text of [" It can turn it.", " It can stretch it.", " It can flatten it."]) {
    await content(page).locator("p").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(text);
    await saved(page);
    await page.clock.fastForward("47:00");
  }
  await button(page, "Page menu").click();
  await button(page, "Earlier versions").click();
  await expect(dialog(page).getByRole("region", { name: "This version" })).toBeVisible();
  await shot(page, "versions");
  await press(page, "Close");
  await button(page, "Workspace menu").click();
  await shot(page, "workspace-menu");
});

test("pictures", async ({ page }) => {
  await start(page);
  await newPage(page, "Gradient descent");
  await content(page).click();
  await page.keyboard.type("Each step goes downhill, and the steps get shorter near the valley:");
  await page.keyboard.press("Enter");
  const film = [0, 1, 2, 3, 4, 5, 6].map((i) => -3 * 0.62 ** i);
  const place = (x: number) => [400 + x * 110, 270 - x * x * 26] as const;
  const curve = Array.from({ length: 61 }, (_, i) => place(-3.2 + i * 0.105).join(",")).join(" ");
  const dots = film.map((x) => `<circle cx="${place(x)[0]}" cy="${place(x)[1]}" r="8" fill="#e8590c"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300" width="800" height="300"><polyline points="${curve}" fill="none" stroke="#0b7265" stroke-width="5"/><polyline points="${film.map((x) => place(x).join(",")).join(" ")}" fill="none" stroke="#e8590c" stroke-width="2"/>${dots}</svg>`;
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await (await chooser).setFiles({ name: "descent.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await page.getByLabel("Description for people").fill("A valley with dots that move down to its lowest point");
  await page.getByLabel("Caption").fill("Seven steps of gradient descent");
  await saved(page);
  await page.locator(".image img").evaluate((img: HTMLImageElement) => img.decode());
  await shot(page, "pictures");
});

test("phone", async ({ page }) => {
  await start(page);
  await openPage(page, /^Linear regression/);
  await page.setViewportSize({ width: 390, height: 780 });
  await shot(page, "phone");
});

test("website", async ({ page }) => {
  await start(page);
  await button(page, "Website").click();
  await expect(site(page).locator("h1")).toBeVisible();
  await shot(page, "website");
  await page.setViewportSize({ width: 1780, height: 760 });
  await site(page).locator(".cards").getByRole("link", { name: "Linear algebra" }).click();
  await site(page).locator(".cards").getByRole("link", { name: "Vectors" }).click();
  for (const theme of ["Modern", "Minimal", "Textbook", "Technical", "Vivid"]) {
    await page.locator(`.themes label:has-text("${theme}") input`).click();
    await expect(site(page).locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
    await page.waitForTimeout(350);
    await page.locator("iframe").screenshot({ path: `${OUTPUT}theme-${theme.toLowerCase()}.png` });
  }
});

test("github", async ({ page }) => {
  await start(page);
  await saveToGitHub(page);
  await shot(page, "save-to-github");
});

test("demo: writing", async ({ page }) => {
  await start(page);
  await newPage(page, "Gradient descent");
  await content(page).click();
  const film = await Recorder.start(page);
  await film.show(1);
  await film.type("To find the lowest point, walk downhill: $-\\nabla L$", 1.2);
  await film.press("Enter");
  await film.type("/equ", 0.9);
  await film.press("Enter");
  await film.type("w_{t+1} = w_t - \\eta \\, \\nabla L(w_t)", 1.6);
  await content(page).locator("> p").last().click();
  await film.type("/def", 0.9);
  await film.press("Enter");
  await film.type("The learning rate $\\eta$ is the size of each step.", 1.4);
  await film.press("Enter");
  await film.type("- Too small: slow", 0.4);
  await film.press("Enter", 0.3);
  await film.type("Too large: it jumps past the valley", 1);
  await film.click(page.getByRole("button", { name: "Preview" }), 3);
  await film.save("demo-writing");
});

test("website layouts", async ({ page }) => {
  await start(page);
  await button(page, "Website").click();
  await page.getByLabel("Authors").fill("Ada Example and Alan Sample");
  await page.getByLabel("Authors").blur();
  await page.getByRole("checkbox", { name: "Number chapters and sections" }).check();
  for (const [layout, theme] of [["Contents list", "Minimal"], ["Guide", "Modern"], ["Research paper", "Textbook"]]) {
    await page.getByRole("radio", { name: new RegExp(`^${layout}`) }).check();
    await page.getByRole("radio", { name: new RegExp(`^${theme}`) }).check();
    await expect(site(page).locator("html")).toHaveAttribute("data-theme", theme!.toLowerCase());
    if (layout !== "Contents list") await shot(page, `layout-${layout!.split(" ")[0]!.toLowerCase()}`);
  }
});

test("demo: website", async ({ page }) => {
  await start(page);
  await openPage(page, /^Vectors/);
  await expect(content(page)).toBeVisible();
  const film = await Recorder.start(page);
  await film.show(1);
  await film.click(button(page, "Website"), 1.8);
  for (const theme of ["Textbook", "Technical", "Vivid"]) {
    await film.click(page.locator(`.themes label:has-text("${theme}")`), 1.4);
  }
  await film.click(site(page).getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Mathematics" }), 1.6);
  await film.click(site(page).locator(".cards").getByRole("link", { name: "Linear algebra" }), 1.2);
  await film.click(site(page).locator(".cards").getByRole("link", { name: "Vectors" }), 1.8);
  await film.click(page.getByTitle("Phone"), 3);
  await film.save("demo-website");
});

test("demo: publishing", async ({ page }) => {
  await start(page);
  const film = await Recorder.start(page);
  await film.show(0.8);
  await film.click(button(page, "Save to GitHub"), 1.4);
  await film.click(dialog(page).getByRole("button", { name: "Continue" }), 1.6);
  await film.click(dialog(page).getByRole("button", { name: "Continue" }), 1.8);
  await film.click(dialog(page).getByRole("button", { name: "Save to GitHub" }), 1.4);
  await film.click(dialog(page).getByRole("button", { name: "Close" }), 0.6);
  await film.click(button(page, "Website"), 1.4);
  await film.click(button(page, "Publish…"), 2.2);
  await shot(page, "publish");
  await film.click(dialog(page).getByRole("button", { name: "Publish", exact: true }), 3);
  await film.save("demo-publishing");
});

test("demo: simulation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Write your first page")).toBeVisible();
  await newPage(page, "Learning rates");
  await content(page).click();
  const film = await Recorder.start(page);
  await film.show(0.6);
  await film.click(button(page, "Insert"), 1);
  await film.click(page.getByRole("button", { name: "Simulation", exact: true }), 1.4);
  const block = page.locator(".block.simulation");
  await film.click(block.getByRole("button", { name: "Gradient descent" }), 2);
  await film.click(button(page, "Preview"), 1.4);
  const rate = page.locator(".hyp-page").getByRole("slider", { name: "Learning rate" });
  await rate.focus();
  // Coarse steps: a film of all of them would be long.
  for (const _ of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await film.press("PageUp", 0.45);
  await film.show(1.4);
  await film.save("demo-simulation");
});

test("demo: importing", async ({ page }) => {
  const broker = new FakeBroker({
    "README.md": "# My notes",
    "src/train.py": "print(1)",
    "notes/1-mathematics/1-vectors.md":
      "# Vectors\n\nA vector $v \\in \\mathbb{R}^n$ is an arrow in space.\n\n$$\\lVert v \\rVert = \\sqrt{v_1^2 + \\cdots + v_n^2}$$\n\n> [!TIP]\n> Draw it first.\n\n| Vector | Length |\n|---|--:|\n| $(3, 4)$ | 5 |\n| $(1, 0)$ | 1 |\n\nUsed in [linear regression](../2-models/regression.md).",
    "notes/1-mathematics/2-matrices.md": "# Matrices\n\nA matrix moves space.",
    "notes/2-models/regression.md": "# Linear regression\n\nSee [vectors](../1-mathematics/1-vectors.md).\n\n<details>More</details>",
  });
  await broker.serve(page.context());
  await page.goto("/");
  await expect(page.getByText("Write your first page")).toBeVisible();
  const film = await Recorder.start(page);
  await film.show(0.8);
  await film.click(button(page, "Open from GitHub"), 1.4);
  await film.click(dialog(page).getByRole("button", { name: "Continue" }), 2.4);
  await film.click(dialog(page).getByRole("button", { name: "Create lessons" }), 2.8);
  await film.click(dialog(page).getByRole("button", { name: "Close" }), 1);
  await film.click(nav(page).getByRole("button", { name: /^Vectors/ }), 2.8);
  await film.click(button(page, "Save to GitHub"), 2.6);
  await film.save("demo-import");
});
