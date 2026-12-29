import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { FakeBroker } from "./fakeBroker";
import { content, downloaded, exported, newPage, saved, seed } from "./helpers";

/** Draws a picture in the browser. */
const draw = async (page: Page, width: number, height: number, type = "image/png") => {
  const url = await page.evaluate(
    ([width, height, type]) => {
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width, height });
      const paint = canvas.getContext("2d")!;
      paint.fillStyle = "teal";
      paint.fillRect(0, 0, 9, 9);
      return canvas.toDataURL(type as string);
    },
    [width, height, type] as const,
  );
  return Buffer.from(url.split(",")[1]!, "base64");
};

async function insert(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await (await chooser).setFiles({ name, mimeType, buffer });
}

test("adding pictures never replaces what is there", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Many");
  await content(page).click();
  await page.keyboard.type("Before");
  await page.keyboard.press("Enter");
  const buffer = await draw(page, 10, 10);
  const file = (name: string) => ({ name, mimeType: "image/png", buffer });
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await (await chooser).setFiles([file("a.png"), file("b.png")]);
  await expect(page.locator(".image img")).toHaveCount(2);
  await page.locator(".image img").first().click();
  await insert(page, "c.png", "image/png", buffer);
  await expect(page.locator(".image img")).toHaveCount(3);
  await saved(page);
  expect((await images(page)).map(({ file }: any) => file)).toEqual(["a.png", "c.png", "b.png"]);

  // From inside a table, which holds only text.
  await content(page).locator("> p").last().click();
  await page.keyboard.type("/table");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Cell");
  await insert(page, "d.png", "image/png", buffer);
  await expect(page.locator(".image img")).toHaveCount(4);
  await saved(page);
  const { blocks } = JSON.parse(await exported(page));
  const table = blocks.find((block: any) => block.type === "table");
  expect(table.data.rows).toHaveLength(3);
  expect(table.data.rows[0][0]).toEqual([{ text: "Cell" }]);
});

const images = async (page: Page) =>
  JSON.parse(await exported(page)).blocks.filter((block: any) => block.type === "image").map((block: any) => block.data);

/** Whether the browser really shows it. */
const isShown = (page: { locator: Page["locator"] }, selector: string) =>
  expect.poll(() => page.locator(selector).evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth > 0)));

async function download(page: Page, menu: string | undefined, button: string) {
  if (menu) await page.getByRole("button", { name: menu, exact: true }).click();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  return unzipSync(await readFile(await (await file).path()));
}

test("a picture is stored, described, shown and exported", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Maps");
  await content(page).click();
  const png = await draw(page, 40, 20);
  await insert(page, "My Map (1).PNG", "image/png", png);
  await page.getByLabel("Description for people").fill("A map");
  await page.getByLabel("Caption").fill("The way");
  await page.getByLabel("Size of the picture").selectOption("Small");
  await saved(page);
  await insert(page, "my-map-1.png", "image/png", png);
  await expect(page.locator(".image img")).toHaveCount(2);
  await saved(page);
  await page.reload();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Maps/ }).click();
  await isShown(page, ".image img").toEqual([true, true]);
  expect(await images(page)).toEqual([
    { file: "my-map-1.png", alt: "A map", caption: "The way", size: "small", width: 40, height: 20 },
    { file: "my-map-1-2.png", alt: "", width: 40, height: 20 },
  ]);

  await page.getByRole("button", { name: "Preview" }).click();
  await isShown(page, ".hyp-page img").toEqual([true, true]);
  await expect(page.locator(".hyp-page figcaption")).toHaveText("The way");
  await page.getByRole("button", { name: "Preview" }).click();
  const html = await downloaded(page, "Save as web page");
  expect(html).toContain(`src="data:image/png;base64,${png.toString("base64")}"`);

  const backup = await download(page, "Workspace menu", "Download backup");
  expect(Buffer.from(backup["assets/my-map-1.png"]!)).toEqual(png);
  const zip = page.locator('input[type="file"][accept*="zip"]');
  const { zipSync } = await import("fflate");
  await zip.setInputFiles({ name: "b.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(backup)) });
  await expect(page.getByLabel("Page title")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: /^Maps/ }).click();
  await isShown(page, ".image img").toEqual([true, true]);
});

test("photos get smaller and lose the place where they were taken", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Photo");
  await content(page).click();
  const photo = await draw(page, 4000, 1000, "image/jpeg");
  const secret = Buffer.from("Exif\0\0GPS 52.5200 13.4050");
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, 0, secret.length + 2]), secret]);
  await insert(page, "IMG 1.jpeg", "image/jpeg", Buffer.concat([photo.subarray(0, 2), segment, photo.subarray(2)]));
  await expect(page.locator(".image img")).toBeVisible();
  await saved(page);
  expect(await images(page)).toEqual([{ file: "img-1.jpg", alt: "", width: 2400, height: 600 }]);
  const stored = Buffer.from((await download(page, "Workspace menu", "Download backup"))["assets/img-1.jpg"]!);
  expect(stored.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  expect(stored.includes("GPS 52")).toBe(false);
});

test("pictures can be pasted and dropped, and bad files are refused", async ({ page }) => {
  await page.goto("/");
  await newPage(page, "Paste");
  await content(page).click();
  const png = (await draw(page, 10, 10)).toString("base64");
  const give = (type: "paste" | "drop", text = "") =>
    content(page).evaluate(
      (element, [type, base64, text]) => {
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64!), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], "shot.png", { type: "image/png" }));
        if (text) data.setData("text/plain", text);
        const { x, y } = element.getBoundingClientRect();
        const options = { bubbles: true, cancelable: true, clientX: x + 5, clientY: y + 5 };
        element.dispatchEvent(
          type === "paste"
            ? new ClipboardEvent("paste", { ...options, clipboardData: data })
            : new DragEvent("drop", { ...options, dataTransfer: data }),
        );
      },
      [type, png, text],
    );
  await give("paste");
  await expect(page.locator(".image img")).toHaveCount(1);
  await give("drop");
  await expect(page.locator(".image img")).toHaveCount(2);
  const svg = (inside: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10">${inside}</svg>`);
  await insert(page, "a.svg", "image/svg+xml", svg('<circle r="3"/>'));
  await expect(page.locator(".image img")).toHaveCount(3);
  await isShown(page, ".image img").toEqual([true, true, true]);
  for (const bad of ["<script>alert(1)</script>", '<g onload="alert(1)"/>', '<a href=" javascript:alert(1)"/>']) {
    await insert(page, "bad.svg", "image/svg+xml", svg(bad));
    await expect(page.getByRole("alert")).toContainText("contains a program");
  }
  await insert(page, "x.png", "image/png", Buffer.from("no picture"));
  await expect(page.getByRole("alert")).toContainText("x.png is not a picture");
  await expect(page.locator(".image img")).toHaveCount(3);
});

const png = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, n]).toString("base64");
const lesson = (id: string, visibility: string, file: string) =>
  JSON.stringify({ schemaVersion: 1, id, slug: id, title: id, visibility, status: "draft",
    blocks: [{ id: "b", type: "image", version: 1, data: { file, alt: file } }] });
const COURSE = {
  "hypomnema.config.json": JSON.stringify({ schemaVersion: 1, id: "w", title: "Course", children: ["open", "secret"] }),
  "content/open.page.json": lesson("open", "public", "maps/a b.png"),
  "content/secret.page.json": lesson("secret", "private", "secret.png"),
  "assets/maps/a b.png": png(1),
  "assets/secret.png": png(2),
};

test("the website has only the pictures of public pages", async ({ page }) => {
  await seed(page, COURSE);
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();
  const site = await download(page, undefined, "Download");
  expect(Object.keys(site).filter((path) => path.endsWith(".png"))).toEqual(["site-files/images/maps/a b.png"]);
  expect(Buffer.from(site["site-files/images/maps/a b.png"]!).toString("base64")).toBe(png(1));
  expect(Buffer.from(site["open/index.html"]!).toString()).toContain('src="../site-files/images/maps/a%20b.png"');
  expect(Object.values(site).some((file) => Buffer.from(file).includes("secret"))).toBe(false);
});

test("pictures are saved to GitHub, published once, and read back", async ({ page, context }) => {
  const broker = new FakeBroker({ "README.md": "# Notes" });
  await broker.serve(context);
  await seed(page, COURSE);
  const dialog = page.getByRole("dialog");
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await press("Continue");
  await expect(dialog.getByLabel("Pages")).toBeVisible();
  await press("Continue");
  await press("Save to GitHub");
  await expect(dialog).toContainText("Saved to GitHub.");
  await press("Close");
  expect(broker.files["assets/maps/a b.png"]).toBe(png(1));
  expect(broker.commits).toHaveLength(2);

  await page.getByRole("button", { name: "Website", exact: true }).click();
  const publish = async () => {
    await page.getByRole("button", { name: "Publish…" }).click();
    await press("Publish");
    await expect(dialog).toContainText("Your website is published.");
    await press("Close");
  };
  await publish();
  expect(broker.sites[0]!["site-files/images/maps/a b.png"]).toBe(png(1));
  expect(broker.kept).toBe(0);
  await page.locator('.themes label:has-text("Vivid") input').click();
  await expect(page.frameLocator("iframe").locator("html")).toHaveAttribute("data-theme", "vivid");
  await publish();
  expect(broker.kept).toBe(1);
  expect(broker.sites[1]!["site-files/images/maps/a b.png"]).toBe(png(1));

  // A changed picture arrives, and an unchanged one is not read again.
  broker.push({ "assets/secret.png": png(3) });
  broker.blobsRead = 0;
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await expect(dialog).toContainText("assets/secret.png");
  expect(broker.blobsRead).toBe(1);
});

test("a large first save is split, pictures first", async ({ page, context }) => {
  const broker = new FakeBroker({ "README.md": "# Notes" });
  await broker.serve(context);
  const big = Buffer.alloc(6 * 1024 * 1024, 7).toString("base64");
  await seed(page, { ...COURSE, "assets/x.png": big, "assets/y.png": big });
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByLabel("Pages")).toBeVisible();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Save to GitHub" }).click();
  await expect(dialog).toContainText("Saved to GitHub.");
  expect(broker.touched).toHaveLength(2);
  expect(broker.touched[1]).toContain("content/open.page.json");
  expect(broker.files["assets/y.png"] === big).toBe(true);
});
