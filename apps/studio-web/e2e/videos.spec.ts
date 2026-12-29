import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { FakeBroker } from "./fakeBroker";
import { content, exported, newPage, saved, seed } from "./helpers";

const clip = new URL("clip.webm", import.meta.url).pathname;
const player = "https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1&rel=0&start=65";
const videos = async (page: Page) =>
  JSON.parse(await exported(page)).blocks.filter((b: any) => b.type === "video").map((b: any) => b.data);
const doc = (id: string, blocks: object[]) =>
  JSON.stringify({ schemaVersion: 1, id, slug: id, title: id, visibility: "public", status: "draft", blocks });
const video = (id: string, data: object) => ({ id, type: "video", version: 1, data });

/** Answers for the video sites, and notes what they are asked. */
async function fakePlayers(page: Page) {
  const asked: string[] = [];
  await page.context().route(/youtube|vimeo/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<p>The player</p>" });
  });
  return asked;
}

async function insertVideo(page: Page) {
  await newPage(page, "Test");
  await content(page).click();
  await page.keyboard.type("/video");
  await page.keyboard.press("Enter");
}

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("a linked video asks nothing of its site before it is opened", async ({ page }) => {
  const asked = await fakePlayers(page);
  await page.goto("/");
  await insertVideo(page);
  const link = page.getByLabel("Link to a YouTube or Vimeo video");
  await expect(link).toBeFocused();
  // A page can be saved before a video is chosen.
  await saved(page);
  await page.keyboard.type("https://example.com/watch?v=abcdefghijk");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("not a link to a YouTube or Vimeo video");
  await link.fill("https://youtu.be/abcdefghijk?t=1m5s");
  await page.keyboard.press("Enter");
  await page.getByLabel("Title of the video").fill("What a vector is");
  await saved(page);
  expect(await videos(page)).toEqual([{ title: "What a vector is", url: "https://youtu.be/abcdefghijk?t=1m5s" }]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 150))])).toEqual([]);

  await page.getByRole("button", { name: "Preview" }).click();
  const opener = page.getByText("Plays from YouTube").filter({ visible: true });
  await expect(opener).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await opener.click();
  await expect(page.frameLocator("iframe:visible").getByText("The player")).toBeVisible();
  expect(asked).toEqual([player]);
});

test("an attached video is stored without its place, and shown", async ({ page }) => {
  await page.goto("/");
  await insertVideo(page);
  await page.getByLabel("Choose a video file").setInputFiles({ name: "x.mov", mimeType: "video/quicktime", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("not an MP4 or WebM video");
  await page.getByLabel("Choose a video file").setInputFiles({ name: "x.webm", mimeType: "video/webm", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("cannot play");
  await page.getByLabel("Choose a video file").setInputFiles(clip);
  const shown = page.locator(".block.video video");
  await expect.poll(() => shown.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(64);
  await saved(page);
  expect(await videos(page)).toEqual([{ file: "clip.webm", height: 36, title: "", width: 64 }]);

  await page.getByRole("button", { name: "Workspace menu" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download backup" }).click();
  const zip = unzipSync(await readFile(await (await download).path()));
  const [before, after] = [await readFile(clip), Buffer.from(zip["assets/clip.webm"]!)];
  expect(before.includes("+48.8577+002.2950/")).toBe(true);
  expect(after.includes("+48.8577")).toBe(false);
  expect(after.includes("+00.0000+000.0000/")).toBe(true);
  expect(after.length).toBe(before.length);
});

test("websites play videos without a script, and only pages with one may load a player", async ({ page, context }) => {
  const asked = await fakePlayers(page);
  const linked = doc("linked", [
    video("a", { title: "On YouTube", url: "https://www.youtube.com/watch?v=abcdefghijk&t=65" }),
    video("b", { title: "Elsewhere", url: "https://videos.example/1" }),
    video("c", { title: "" }),
  ]);
  await seed(page, {
    "content/linked.page.json": linked,
    "content/own.page.json": doc("own", [video("d", { title: "A clip", file: "clip.webm", width: 64, height: 36 })]),
    "assets/clip.webm": (await readFile(clip)).toString("base64"),
  });
  await page.getByRole("button", { name: "Website", exact: true }).click();
  const preview = page.frameLocator("iframe");
  await preview.getByRole("link", { name: "linked" }).first().click();
  // The preview runs no scripts, which players need.
  await expect(preview.getByRole("link", { name: "On YouTube" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  const files = unzipSync(await readFile(await (await download).path()));
  const server = createServer((request, response) => {
    const path = request.url!.slice(1);
    const file = files[path.endsWith("/") || !path ? `${path}index.html` : path];
    const type = path.endsWith(".webm") ? "video/webm" : path.endsWith(".css") ? "text/css" : "text/html";
    response.writeHead(file ? 200 : 404, { "content-type": type }).end(file && Buffer.from(file));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const reader = await context.newPage();
  const errors: string[] = [];
  reader.on("console", (message) => message.type() === "error" && !message.text().includes("404") && errors.push(message.text()));

  await reader.goto(`${origin}/linked/`);
  await expect(reader.locator(".hyp-video")).toHaveCount(2);
  await expect(reader.getByRole("link", { name: "Elsewhere" })).toHaveAttribute("href", "https://videos.example/1");
  const { violations } = await new AxeBuilder({ page: reader }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 150))])).toEqual([]);
  await reader.waitForTimeout(500);
  expect(asked).toEqual([]);
  if (process.env["SHOT"]) await reader.screenshot({ path: process.env["SHOT"] });
  await reader.locator("summary").focus();
  await reader.keyboard.press("Enter");
  await expect(reader.frameLocator("iframe").getByText("The player")).toBeVisible();
  expect(asked).toEqual([player]);

  await reader.goto(`${origin}/own/`);
  await expect.poll(() => reader.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(64);
  expect(errors).toEqual([]);
  expect(strFromU8(files["linked/index.html"]!)).toContain("frame-src https://www.youtube-nocookie.com");
  expect(strFromU8(files["own/index.html"]!)).not.toContain("frame-src");
  expect(strFromU8(files["own/index.html"]!)).not.toContain("script-src");
  server.close();
});

test("several large videos can be published at once", async ({ page, context }) => {
  const broker = new FakeBroker({ "README.md": "# Notes" });
  await broker.serve(context);
  const large = (n: number) => Buffer.alloc(6 * 1024 * 1024, n).toString("base64");
  const names = ["one", "two"];
  await seed(page, {
    "content/own.page.json": doc("own", names.map((name) => video(name, { title: name, file: `${name}.mp4` }))),
    "assets/one.mp4": large(1),
    "assets/two.mp4": large(2),
  });
  const dialog = page.getByRole("dialog");
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await press("Continue");
  await expect(dialog.getByLabel("Pages")).toBeVisible();
  await press("Continue");
  await press("Save to GitHub");
  await expect(dialog).toContainText("Saved to GitHub.");
  await press("Close");
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await page.getByRole("button", { name: "Publish…" }).click();
  await press("Publish");
  await expect(dialog).toContainText("Your website is published.");
  expect(broker.sentAhead.size).toBe(1);
  expect(broker.sites[0]!["site-files/images/one.mp4"] === large(1)).toBe(true);
  expect(broker.sites[0]!["site-files/images/two.mp4"] === large(2)).toBe(true);
});
