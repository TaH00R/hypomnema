import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { FakeBroker } from "./fakeBroker";
import { newPage } from "./helpers";

const dialog = (page: Page) => page.getByRole("dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const publish = (page: Page) => page.getByRole("button", { name: "Publish…" }).click();
const tick = (page: Page, name: string) => page.getByRole("checkbox", { name });

/** A workspace saved to the fake repository, with "Vectors" on the website and "Secret" not. */
async function start(page: Page, broker: FakeBroker) {
  await broker.serve(page.context());
  await page.goto("/");
  await newPage(page, "Vectors");
  await newPage(page, "Secret");
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await press(page, "Continue");
  await expect(dialog(page).getByLabel("Pages")).toBeVisible();
  await press(page, "Continue");
  await press(page, "Save to GitHub");
  await expect(dialog(page)).toContainText("Saved to GitHub.");
  await press(page, "Close");
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await tick(page, "Vectors").check();
}

test("publishing happens only after a review, and again for changes", async ({ page }) => {
  const broker = new FakeBroker({ "README.md": "x" });
  await start(page, broker);
  const lessons = broker.head;
  await publish(page);
  await expect(dialog(page)).toContainText("Anyone on the internet will be able to read these 2 pages");
  await expect(dialog(page)).toContainText("Vectors /vectors");
  await expect(dialog(page)).not.toContainText("Secret");
  await expect(dialog(page)).toContainText("the website will be public");
  const { violations } = await new AxeBuilder({ page }).exclude("iframe").analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await press(page, "Cancel");
  expect(broker.sites).toHaveLength(0);

  await publish(page);
  await press(page, "Publish");
  await expect(dialog(page).getByRole("link", { name: "Open your website" })).toHaveAttribute(
    "href",
    "https://ada.github.io/notes/",
  );
  expect(Object.keys(broker.sites[0]!)).toContain("index.html");
  expect(JSON.stringify(broker.sites[0])).not.toContain("Secret");
  await press(page, "Close");
  await publish(page);
  await expect(dialog(page)).toContainText("up to date");
  await press(page, "Close");

  await tick(page, "Secret").check();
  await publish(page);
  await expect(dialog(page).getByRole("listitem").filter({ hasText: "/secret" })).toContainText("New");
  await press(page, "Publish");
  await expect(dialog(page)).toContainText("is published");
  await press(page, "Close");
  await tick(page, "Secret").uncheck();
  await publish(page);
  await expect(dialog(page)).toContainText("These disappear from the website");
  await press(page, "Publish");
  await expect(dialog(page)).toContainText("is published");
  expect(Object.keys(broker.sites[2]!)).not.toContain("secret/index.html");
  expect(broker.head).toBe(lessons);
});

test("a website published elsewhere in the meantime is not replaced unseen", async ({ page }) => {
  const broker = new FakeBroker({ "README.md": "x" });
  await start(page, broker);
  await publish(page);
  await expect(dialog(page)).toContainText("Anyone on the internet");
  broker.beforeCommit = () => broker.sites.push({ "other/index.html": "x" });
  await press(page, "Publish");
  await expect(dialog(page)).toContainText("Someone published in the meantime");
  await expect(dialog(page)).toContainText("/other");
  expect(broker.sites).toHaveLength(1);
});

test("the author is guided when signed out, not connected, or without the setting", async ({ page }) => {
  const broker = new FakeBroker({ "README.md": "x" });
  await broker.serve(page.context());
  await page.goto("/");
  await newPage(page, "Vectors");
  await page.getByRole("button", { name: "Website", exact: true }).click();
  await tick(page, "Vectors").check();
  await publish(page);
  await expect(dialog(page)).toContainText("Press “Save to GitHub” first");

  const other = await page.context().newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Save to GitHub" }).click();
  await press(other, "Continue");
  await expect(dialog(other).getByLabel("Pages")).toBeVisible();
  await press(other, "Continue");
  await press(other, "Save to GitHub");
  await expect(dialog(other)).toContainText("Saved to GitHub.");

  await press(page, "Close");
  broker.signedIn = false;
  broker.pages = { state: "unknown" };
  await publish(page);
  await page.route("http://broker.test/login", (route) => {
    broker.signedIn = true;
    return route.fulfill({ status: 303, headers: { location: "http://localhost:4173/" } });
  });
  await dialog(page).getByRole("link", { name: "Connect to GitHub" }).click();
  await press(page, "Publish");
  await expect(dialog(page).getByRole("link", { name: /website settings/ })).toHaveAttribute(
    "href",
    "https://github.com/ada/notes/settings/pages",
  );
});
