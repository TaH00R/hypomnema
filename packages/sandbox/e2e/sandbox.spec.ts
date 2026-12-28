import { expect, test as base, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { RunOptions } from "../src/index";

/** A server that anything on the web may read, and that notes every contact. */
const test = base.extend<{ canary: { url: string; hits: string[] } }>({
  canary: async ({}, use) => {
    const hits: string[] = [];
    const server = createServer((request, response) => {
      hits.push(request.url!);
      response.writeHead(200, {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "text/javascript",
      });
      response.end("export default 1");
    });
    server.on("upgrade", (request, socket) => (hits.push(request.url!), socket.destroy()));
    await new Promise<void>((done) => server.listen(0, "localhost", done));
    await use({ url: `http://localhost:${(server.address() as AddressInfo).port}`, hits });
    server.closeAllConnections();
    server.close();
  },
});

type Job = Pick<RunOptions, "language" | "code" | "timeoutMs" | "maxOutput">;
const run = (page: Page, job: Job) => page.evaluate((job) => window.run(job), job);
const js = (page: Page, code: string, more: Partial<Job> = {}) =>
  run(page, { language: "javascript", code, ...more });
const python = (page: Page, code: string, more: Partial<Job> = {}) =>
  run(page, { language: "python", code, ...more });

const text = (result: { output: { stream: string; text: string }[] }, stream = "stdout") =>
  result.output
    .filter((part) => part.stream === stream)
    .map((part) => part.text)
    .join("");

/** The run is over: no frame, no worker still using the processor. */
async function expectCleanedUp(page: Page) {
  expect(await page.locator("iframe").count()).toBe(0);
  await expect.poll(() => page.workers().length).toBe(0);
}

test.beforeEach(async ({ page }) => {
  await page.goto("");
  await page.waitForFunction(() => "run" in window);
  // Nothing here may depend on headers a static host cannot send.
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
});

test("JavaScript output, results and errors come back", async ({ page }) => {
  const good = await js(
    page,
    `console.log("a", { b: 1 }); console.error("careful"); await null; return [1, 2];`,
  );
  expect(good).toMatchObject({ status: "finished", result: "[1,2]" });
  expect(text(good)).toBe('a {"b":1}\n');
  expect(text(good, "stderr")).toBe("careful\n");
  expect(await js(page, "missing()")).toMatchObject({
    status: "failed",
    error: expect.stringContaining("ReferenceError"),
  });
  expect(await js(page, "if (")).toMatchObject({
    status: "failed",
    error: expect.stringContaining("SyntaxError"),
  });
  await expectCleanedUp(page);
});

test("Python output, results and errors come back", async ({ page }) => {
  const good = await python(
    page,
    `import sys, math\nprint("π ≈", round(math.pi, 3))\nprint("careful", file=sys.stderr)\n{"n": 2**70}`,
  );
  expect(good).toMatchObject({ status: "finished", result: "{'n': 1180591620717411303424}" });
  expect(text(good)).toBe("π ≈ 3.142\n");
  expect(text(good, "stderr")).toBe("careful\n");
  const bad = await python(page, "x = 1\nx / 0");
  expect(bad).toMatchObject({ status: "failed" });
  expect((bad as { error: string }).error).toMatch(
    /^Traceback .*\n  File "example.py", line 2.*ZeroDivisionError: division by zero$/s,
  );
  // Each run starts fresh.
  expect(await python(page, "x")).toMatchObject({ status: "failed" });
  await expectCleanedUp(page);
});

test("a snippet cannot read the site's storage or page", async ({ page }) => {
  await page.evaluate(async () => {
    localStorage.setItem("secret", "hunter2");
    document.cookie = "secret=hunter2";
    await new Promise((done) => {
      const request = indexedDB.open("hypomnema", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("pages").put("hunter2", 1);
      request.onsuccess = done;
    });
    new BroadcastChannel("studio").onmessage = () => (document.title = "reached");
  });
  const result = await js(
    page,
    `const found = {};
    const attempt = async (name, action) => {
      try { found[name] = String(await action()); } catch (error) { found[name] = "blocked"; }
    };
    await attempt("origin", () => self.origin);
    await attempt("document", () => document.title);
    await attempt("parent", () => parent.document);
    await attempt("localStorage", () => localStorage.getItem("secret"));
    await attempt("indexedDB", () => new Promise((done, fail) => {
      const request = indexedDB.open("hypomnema");
      request.onsuccess = () => done([...request.result.objectStoreNames].join());
      request.onerror = fail;
    }));
    await attempt("caches", () => caches.keys());
    await attempt("files", () => navigator.storage.getDirectory());
    await attempt("channel", () => new BroadcastChannel("studio").postMessage("hi"));
    return JSON.stringify(found);`,
  );
  const found = JSON.parse((result as { result: string }).result);
  expect(found.origin).toBe("null");
  for (const name of ["document", "parent", "localStorage", "indexedDB", "caches", "files"]) {
    expect(["blocked", ""], `${name}: ${found[name]}`).toContain(found[name]);
  }
  await page.waitForTimeout(100);
  expect(await page.title()).toBe("Sandbox test page");
});

test("a snippet cannot reach the network", async ({ page, canary, browserName }) => {
  // Prove the canary works from the page itself.
  await page.evaluate((url) => fetch(url + "/control"), canary.url);
  expect(canary.hits).toEqual(["/control"]);

  const attempts = `
    const outcome = {};
    const attempt = async (name, action) => {
      const slow = new Promise((done) => setTimeout(done, 1500, "no answer"));
      try { await Promise.race([action(), slow]); outcome[name] = "tried"; }
      catch { outcome[name] = "blocked"; }
    };
    const events = (target) => new Promise((done, fail) => {
      target.onopen = target.onmessage = done; target.onerror = fail;
    });
    const nested = "fetch('" + url + "/nested')";
    await Promise.all([
      attempt("fetch", () => fetch(url + "/fetch")),
      attempt("no-cors", () => fetch(url + "/no-cors", { mode: "no-cors" })),
      attempt("own site", () => fetch(site + "sandbox.html")),
      attempt("xhr", async () => { const x = new XMLHttpRequest(); x.open("GET", url + "/xhr", false); x.send(); }),
      attempt("socket", () => events(new WebSocket(url.replace("http", "ws") + "/socket"))),
      attempt("events", () => events(new EventSource(url + "/events"))),
      attempt("importScripts", async () => importScripts(url + "/scripts.js")),
      attempt("import", () => import(url + "/import.js")),
      attempt("worker", () => events(new Worker(url + "/worker.js"))),
      attempt("nested", () => events(new Worker(URL.createObjectURL(new Blob([nested]))))),
    ]);
    return JSON.stringify(outcome);`;
  const setup = `const url = ${JSON.stringify(canary.url)}, site = ${JSON.stringify(page.url())};`;
  const result = await js(page, setup + attempts);
  const outcome = JSON.parse((result as { result: string }).result);
  for (const name of ["fetch", "no-cors", "own site", "xhr", "importScripts", "import"]) {
    expect(outcome[name], name).toBe("blocked");
  }

  const attemptInPython = (line: string) =>
    python(
      page,
      `from js import fetch\nfrom pyodide.http import open_url\nseen = "reached"\n` +
        `try:\n    ${line}\nexcept Exception:\n    seen = "blocked"\nseen`,
      { timeoutMs: 3_000 },
    );
  expect(await attemptInPython(`open_url("${canary.url}/py-open")`)).toMatchObject({
    result: "'blocked'",
  });
  const fetched = await attemptInPython(`await fetch("${canary.url}/py-fetch")`);
  // In WebKit, Python never hears that a browser call failed, so the time limit ends the run.
  if (browserName === "webkit") expect(fetched.status).toBe("timedOut");
  else expect(fetched).toMatchObject({ result: "'blocked'" });
  await page.waitForTimeout(300);
  expect(canary.hits).toEqual(["/control"]);
});

for (const [language, code] of [
  ["javascript", "console.log('before'); while (true) {}"],
  ["javascript", "const spin = () => Promise.resolve().then(spin); console.log('before'); await spin(); await new Promise(() => {})"],
  ["python", "print('before', flush=True)\nwhile True: pass"],
] as const) {
  test(`an endless loop is stopped: ${language} ${code.slice(0, 24)}`, async ({ page }) => {
    const ticks = page.evaluate(
      () =>
        new Promise<number>((done) => {
          let count = 0;
          const timer = setInterval(() => count++, 50);
          setTimeout(() => (clearInterval(timer), done(count)), 1000);
        }),
    );
    const result = await run(page, { language, code, timeoutMs: 700 });
    expect(result.status).toBe("timedOut");
    expect(text(result)).toBe("before\n");
    expect(await ticks).toBeGreaterThan(5); // The page kept working meanwhile.
    await expectCleanedUp(page);
  });
}

test("a run can be cancelled", async ({ page }) => {
  const status = await page.evaluate(async () => {
    const stop = new AbortController();
    const result = await window.run({
      language: "javascript",
      code: "console.log('up'); while (true) {}",
      signal: stop.signal,
      onOutput: () => stop.abort(),
    });
    return result.status;
  });
  expect(status).toBe("cancelled");
  await expectCleanedUp(page);
});

test("output is limited, even when sent behind the console's back", async ({ page }) => {
  const loud = await js(page, "while (true) console.log('x'.repeat(100))", { maxOutput: 1000 });
  expect(loud.status).toBe("tooMuchOutput");
  // Every message also costs one character, so floods of empty ones run out too.
  expect(text(loud).length).toBeGreaterThan(900);
  expect(text(loud).length).toBeLessThanOrEqual(1000);
  const sly = await js(page, "while (true) postMessage({ junk: 1 })", { maxOutput: 1000 });
  expect(sly).toEqual({ status: "tooMuchOutput", output: [] });
  await expectCleanedUp(page);
});

test("a snippet cannot buy itself more time", async ({ page }) => {
  const start = Date.now();
  const code = "setInterval(() => postMessage({ type: 'started' }), 50); await new Promise(() => {})";
  expect((await js(page, code, { timeoutMs: 500 })).status).toBe("timedOut");
  expect(Date.now() - start).toBeLessThan(5_000);
});

test("the sandbox page does nothing when opened directly", async ({ page }) => {
  await page.goto("sandbox.html");
  await page.evaluate(() => postMessage({ language: "javascript", code: "1", maxOutput: 9 }, "*"));
  await page.waitForTimeout(200);
  expect(page.workers()).toHaveLength(0);
});

test("the sandbox page does nothing in a frame that is not sandboxed", async ({ page }) => {
  const heard = await page.evaluate(async () => {
    const types: string[] = [];
    addEventListener("message", (event) => types.push(event.data.type));
    for (const sandbox of ["allow-scripts allow-same-origin", null, "allow-scripts"]) {
      const frame = document.createElement("iframe");
      if (sandbox) frame.setAttribute("sandbox", sandbox);
      frame.src = "sandbox.html";
      const loaded = new Promise((done) => (frame.onload = done));
      document.body.append(frame);
      await loaded;
      await new Promise((done) => setTimeout(done, 100));
      types.push(`end of ${sandbox}`);
    }
    return types;
  });
  // Only the properly sandboxed one answers.
  expect(heard).toEqual([
    "end of allow-scripts allow-same-origin",
    "end of null",
    "ready",
    "end of allow-scripts",
  ]);
});
