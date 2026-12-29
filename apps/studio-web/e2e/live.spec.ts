import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { FakeBroker } from "./fakeBroker";
import { content, exported, fixture, LATEX, saved, seed } from "./helpers";

test.use(LATEX);

const PATH = "content/lesson.page.json";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const paragraph = (id: string, text: string) => ({ id, type: "paragraph", version: 1, data: { text: [{ text }] } });
const lesson = (...blocks: object[]) =>
  JSON.stringify({ schemaVersion: 1, id: "p_l", slug: "lesson", title: "Lesson", visibility: "private", status: "draft", blocks });
const TEXT = lesson(paragraph("b_1", "One"), paragraph("b_2", "Two"));

/** Opens the page as `login`, on a device of their own. */
async function person(browser: Browser, broker: FakeBroker, login: string, source = TEXT, files = {}) {
  const page = await (await browser.newContext(LATEX)).newPage();
  page.on("pageerror", (error) => {
    throw error;
  });
  await broker.serve(page.context(), login);
  await seed(page, { [PATH]: source, ...files });
  await page.evaluate(
    (head) =>
      new Promise<void>((done) => {
        const request = indexedDB.open("hypomnema");
        request.onsuccess = () => {
          const store = request.result.transaction("workspaces", "readwrite").objectStore("workspaces");
          store.getAllKeys().onsuccess = (event) => {
            const [id] = (event.target as IDBRequest<IDBValidKey[]>).result;
            const link = { owner: "ada", name: "notes", branch: "main", head, base: {}, skipped: [] };
            store.put({ id, link }).onsuccess = () => (request.result.close(), done());
          };
        };
      }),
    broker.head,
  );
  await page.reload();
  await page.getByRole("navigation").getByRole("button", { name: "Lesson", exact: true }).click();
  await expect(content(page)).toBeVisible();
  return page;
}

const together = (page: Page) => page.getByRole("button", { name: "Edit together" });
const join = async (page: Page) => {
  await together(page).click();
  await expect(together(page)).toHaveAttribute("aria-pressed", "true");
};
const texts = async (page: Page) => (await content(page).locator("> *").allInnerTexts()).map((text) => text.trim());
/** Browsers ignore cursor keys for a moment after a click. */
async function clickOn(page: Page, text: string) {
  await content(page).getByText(text).click();
  await page.waitForTimeout(300);
}
const blocks = async (page: Page) => JSON.parse(await exported(page)).blocks;
const plain = async (page: Page) =>
  (await blocks(page)).map((b: any) => b.data.text.map((part: any) => part.text).join(""));

async function pair(browser: Browser, broker: FakeBroker, source = TEXT, files = {}) {
  const [ada, bob] = await Promise.all([
    person(browser, broker, "ada", source, files),
    person(browser, broker, "bob", source),
  ]);
  await join(ada!);
  await expect(ada!.getByText("Only you are here")).toBeVisible();
  await join(bob!);
  await expect(ada!.getByText("bob is here")).toBeAttached();
  await expect(bob!.getByText("ada is here")).toBeAttached();
  return [ada!, bob!] as const;
}

test("two people write on one page and see each other", async ({ browser }) => {
  const [ada, bob] = await pair(browser, new FakeBroker({}));
  // The same text on both sides is nothing to ask about.
  await expect(bob.getByText("Others are writing here")).toHaveCount(0);
  await clickOn(ada, "One");
  await ada.keyboard.press("End");
  await clickOn(bob, "Two");
  await bob.keyboard.press("End");
  await Promise.all([
    ada.keyboard.type(" and some more", { delay: 15 }),
    bob.keyboard.type(" and even more", { delay: 15 }),
  ]);
  await expect(content(ada).locator(".collaboration-carets__label")).toHaveText("bob");
  for (const page of [ada, bob]) {
    await expect.poll(() => plain(page)).toEqual(["One and some more", "Two and even more"]);
    await saved(page);
  }
  expect(await exported(ada)).toBe(await exported(bob));

  // Undo takes back one's own words only.
  await clickOn(ada, "One");
  await expect(async () => {
    await ada.keyboard.press("Control+z");
    expect(await content(ada).locator("p").first().evaluate((p) => p.firstChild!.textContent)).toBe("One");
  }).toPass({ intervals: [100] });
  await expect.poll(() => plain(bob)).toEqual(["One", "Two and even more"]);
  await bob.getByLabel("Page title").fill("Our lesson");
  await expect(ada.getByLabel("Page title")).toHaveValue("Our lesson");
  await saved(ada);
  await expect(ada.getByRole("navigation").getByRole("button", { name: "Our lesson", exact: true })).toBeVisible();
  const { violations } = await new AxeBuilder({ page: ada }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html.slice(0, 150))])).toEqual([]);
  if (process.env["SHOT"]) await ada.screenshot({ path: process.env["SHOT"] });

  await together(bob).click();
  await expect(ada.getByText("Only you are here")).toBeVisible();
  await expect(content(ada).locator(".collaboration-carets__label")).toHaveCount(0);
});

test("both can write in the same sentence", async ({ browser }) => {
  const [ada, bob] = await pair(browser, new FakeBroker({}));
  await clickOn(ada, "One");
  await ada.keyboard.press("Home");
  await clickOn(bob, "One");
  await bob.keyboard.press("End");
  await Promise.all([ada.keyboard.type("12345 ", { delay: 20 }), bob.keyboard.type(" 67890", { delay: 20 })]);
  for (const page of [ada, bob]) await expect.poll(() => plain(page)).toEqual(["12345 One 67890", "Two"]);
});

test("the cursor stays under control while someone else writes fast", async ({ browser }) => {
  const [ada, bob] = await pair(browser, new FakeBroker({}));
  await clickOn(ada, "One");
  await clickOn(bob, "Two");
  let isDone = false;
  const writing = (async () => {
    while (!isDone) await bob.keyboard.type("a", { delay: 5 });
  })();
  for (let i = 0; i < 25; i++) {
    for (const [key, place] of [["End", 3], ["Home", 0]] as const) {
      await ada.keyboard.press(key);
      await ada.waitForTimeout(30);
      expect(await ada.evaluate(() => getSelection()!.anchorOffset)).toBe(place);
    }
  }
  isDone = true;
  await writing;
  // A new line can be taken back too.
  await ada.keyboard.press("End");
  await ada.keyboard.press("Enter");
  await expect.poll(async () => (await texts(ada)).length).toBe(3);
  await ada.keyboard.press("Control+z");
  await expect.poll(async () => (await texts(ada)).length).toBe(2);
});

test("without the switch nothing leaves this device", async ({ browser }) => {
  const broker = new FakeBroker({});
  const page = await person(browser, broker, "ada");
  let connections = 0;
  page.on("websocket", () => connections++);
  await clickOn(page, "One");
  await page.keyboard.type("x");
  await saved(page);
  await page.reload();
  await expect(content(page)).toBeVisible();
  expect(connections).toBe(0);
  expect(broker.rooms.size).toBe(0);
  // The choice holds for the workspace, until it is taken back.
  await join(page);
  await expect(page.getByText("Only you are here")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Only you are here")).toBeVisible();
  await together(page).click();
  await expect.poll(() => broker.rooms.size).toBe(0);
});

// Also unknown blocks and fields.
for (const name of ["all-blocks", "unknown-block", "empty"]) {
  test(`opening a page together changes nothing in it: ${name}`, async ({ browser }) => {
    const made = name === "empty" ? lesson() : await fixture(name);
    const source = JSON.stringify({ ...JSON.parse(made), id: "p_l", title: "Lesson" });
    const [ada, bob] = await pair(browser, new FakeBroker({}), source);
    await ada.waitForTimeout(700);
    const read = (page: Page) =>
      page.evaluate(
        (path) =>
          new Promise((done) => {
            const request = indexedDB.open("hypomnema");
            request.onsuccess = () => {
              request.result.transaction("files").objectStore("files").getAll().onsuccess = (event) => {
                const files = (event.target as IDBRequest<any[]>).result;
                request.result.close();
                done(files.find((file) => file.path === path));
              };
            };
          }),
        PATH,
      );
    for (const page of [ada, bob]) expect(await read(page)).toMatchObject({ source, revision: 1 });
    await content(ada).click({ position: { x: 5, y: 5 } });
    await ada.keyboard.press("Control+Home");
    await ada.keyboard.type("New ");
    await expect(content(bob)).toContainText("New ");
    await saved(bob);
    await saved(ada);
    const [one, two] = [JSON.parse(await exported(ada)), JSON.parse(await exported(bob))];
    expect(two).toEqual(one);
    if (name !== "empty") expect(two.blocks.slice(1)).toEqual(JSON.parse(source).blocks.slice(1));
  });
}

test("whoever joins with another text gets the shared one and keeps their own", async ({ browser }) => {
  const broker = new FakeBroker({});
  const ada = await person(browser, broker, "ada");
  const bob = await person(browser, broker, "bob", lesson(paragraph("b_1", "Bob's own")));
  await join(ada);
  await expect(ada.getByText("Only you are here")).toBeVisible();
  await join(bob);
  await expect(bob.getByRole("alert")).toContainText("Yours was different");
  expect(await texts(bob)).toEqual(["One", "Two"]);
  await saved(bob);
  await bob.getByRole("button", { name: "Page menu" }).click();
  await bob.getByRole("button", { name: "Earlier versions" }).click();
  await expect(bob.getByRole("dialog")).toContainText("Bob's own");
  await bob.keyboard.press("Escape");
  await bob.getByRole("button", { name: "Use mine for everyone" }).click();
  await expect.poll(() => texts(ada)).toEqual(["Bob's own"]);
  await expect(bob.getByRole("alert")).toHaveCount(0);
  // Bringing back an earlier version is for everyone too.
  await saved(ada);
  await ada.getByRole("button", { name: "Page menu" }).click();
  await ada.getByRole("button", { name: "Earlier versions" }).click();
  await expect(ada.getByRole("dialog")).toContainText("Two");
  await ada.getByRole("button", { name: "Restore this version" }).click();
  for (const page of [ada, bob]) await expect.poll(() => texts(page)).toEqual(["One", "Two"]);
});

test("what both write while the connection is lost comes together", async ({ browser }) => {
  const broker = new FakeBroker({});
  const [ada, bob] = await pair(browser, broker);
  await broker.dropLive();
  await expect(ada.getByText("Offline, trying again…")).toBeVisible();
  await clickOn(ada, "One");
  await ada.keyboard.press("End");
  await ada.keyboard.type(" from Ada");
  await clickOn(bob, "Two");
  await bob.keyboard.press("End");
  await bob.keyboard.type(" from Bob");
  await saved(ada);
  expect(await plain(ada)).toEqual(["One from Ada", "Two"]);
  broker.liveIsDown = false;
  for (const page of [ada, bob]) {
    await expect.poll(() => plain(page), { timeout: 9000 }).toEqual(["One from Ada", "Two from Bob"]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("pictures come along, but no other files", async ({ browser }) => {
  const source = lesson(paragraph("b_1", "One"), { id: "b_i", type: "image", version: 1, data: { file: "dot.png", alt: "A dot" } });
  const files = { "assets/dot.png": PNG, "assets/secret.png": PNG };
  const [ada, bob] = await pair(browser, new FakeBroker({}), source, files);
  await expect(bob.locator(".block.image img, .editor img")).toHaveAttribute("src", /^data:image\/png/);
  const paths = await bob.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const request = indexedDB.open("hypomnema");
        request.onsuccess = () =>
          (request.result.transaction("files").objectStore("files").getAll().onsuccess = (event) =>
            done((event.target as IDBRequest<any[]>).result.map(({ path }) => path)));
      }),
  );
  expect(paths).toContain("assets/dot.png");
  expect(paths).not.toContain("assets/secret.png");
  await expect(ada.getByRole("alert")).toHaveCount(0);
});

test("a formula that someone else adds does not take the keyboard", async ({ browser }) => {
  const [ada, bob] = await pair(browser, new FakeBroker({}));
  await clickOn(ada, "One");
  await ada.keyboard.press("End");
  await clickOn(bob, "Two");
  await bob.keyboard.press("End");
  await bob.keyboard.press("Enter");
  await bob.keyboard.type("/equation");
  await bob.keyboard.press("Enter");
  await bob.keyboard.type("x^2");
  await expect(content(ada).locator(".equation")).toBeVisible();
  await expect(content(bob).locator(".katex").first()).toBeVisible();
  await ada.keyboard.type(" more");
  await expect(content(bob).getByText("One more")).toBeVisible();
});

test("people who may not take part are told why", async ({ browser }) => {
  const broker = new FakeBroker({});
  broker.mayWrite = false;
  const page = await person(browser, broker, "eve");
  await join(page);
  await expect(page.getByRole("alert")).toContainText("only people who can change this repository can edit together");
  await clickOn(page, "One");
  await page.keyboard.type("x");
  await saved(page);
  broker.mayWrite = true;
  broker.signedIn = false;
  await page.reload();
  await expect(page.getByRole("alert").getByRole("link", { name: "Connect to GitHub" })).toBeVisible();
});

test("a workspace that is not on GitHub is told to go there first", async ({ page, context }) => {
  await new FakeBroker({}).serve(context);
  await seed(page, { [PATH]: TEXT });
  await page.getByRole("navigation").getByRole("button", { name: "Lesson", exact: true }).click();
  await together(page).click();
  await expect(page.getByText("People edit together through GitHub")).toBeVisible();
  await expect(page.getByRole("dialog")).toBeVisible();
});
