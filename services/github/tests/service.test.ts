import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { fakeGitHub, NEXT, PUBLISHED, SECRET, START, TOKEN } from "./fakeGitHub.ts";
import { Browser, startService, STUDIO } from "./service.ts";

const NOTES = "/api/repositories/ada/notes";
const SITE = `${NOTES}/site`;
const LIVE = `${NOTES}/live?branch=main&page=p_1&lineage=`;

let gitHub: Awaited<ReturnType<typeof fakeGitHub>>;
let service: Awaited<ReturnType<typeof startService>>;
let browser: Browser;

beforeAll(async () => {
  gitHub = await fakeGitHub();
  service = await startService(gitHub.url, { STUDIO_URL: STUDIO });
});
afterAll(async () => {
  await service?.stop();
  gitHub.stop();
});
beforeEach(() => {
  gitHub.reset();
  browser = new Browser(service.url);
});
afterEach(() => expect(gitHub.state.unexpected).toEqual([]));

const pause = (time: number) => new Promise((done) => setTimeout(done, time));
const page = { path: "content/a.page.json", content: '{"é": 1}\n' };
const commit = (change: object = {}) =>
  browser.post(`${NOTES}/commits`, {
    branch: "main",
    expectedHead: START,
    message: "Add a page",
    files: [page],
    ...change,
  });
const website = (expectedHead: string | null, more: object = {}) => ({
  expectedHead,
  files: [{ path: "index.html", content: "<p>é" }],
  ...more,
});
/** What our own code logged: Wrangler adds lines of its own, which exist only locally. */
const logged = () =>
  service.printed.split("\n").filter((line) => !line.startsWith("[wrangler:")).join("\n");

test("signing in and committing works without showing secrets", async () => {
  const authorize = (await browser.login()).searchParams;
  expect(authorize.get("code_challenge_method")).toBe("S256");
  expect(authorize.get("redirect_uri")).toBe(`${service.url}/callback`);
  const state = authorize.get("state")!;
  const response = await browser.get(`/callback?code=good&state=${state}`);
  expect(response.headers.get("Location")).toBe(`${STUDIO}/`);
  expect(response.headers.getSetCookie().join()).toContain("HttpOnly; SameSite=Strict");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("Cache-Control")).toBe("no-store");

  // The verifier sent to GitHub belongs to the challenge the browser carried there.
  const verifier = gitHub.state.exchanges[0]!.get("code_verifier")!;
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(authorize.get("code_challenge"));

  const list = await (await browser.get("/api/repositories")).json();
  expect(list).toEqual([{ owner: "ada", name: "notes", private: true, default_branch: "main" }]);
  const head = await (await browser.get(`${NOTES}/head?branch=main`)).json();
  expect(head).toEqual({ head: START, private: true });

  expect(await commit()).toEqual([200, { head: NEXT }]);
  const [sent] = gitHub.state.commits;
  expect(sent.branch).toEqual({ repositoryNameWithOwner: "ada/notes", branchName: "main" });
  expect(sent.fileChanges.additions).toEqual([{ path: page.path, contents: "eyLDqSI6IDF9Cg==" }]);

  // Whoever reads the storage finds neither the token nor what unlocks it.
  const secret = [...browser.cookies.values()][0]!;
  const files = readdirSync(service.folder, { recursive: true, encoding: "utf8" })
    .map((file) => join(service.folder, file))
    .filter((file) => file.includes("Session") && statSync(file).isFile());
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) for (const text of [TOKEN, secret]) expect(readFileSync(file).includes(text)).toBe(false);

  const old = browser.cookie;
  expect((await browser.post("/logout", {}))[0]).toBe(204);
  expect(gitHub.state.revoked[0]).toContain(TOKEN);
  expect(browser.cookies.size).toBe(0);
  const again = await fetch(`${service.url}/api/repositories`, { headers: { Cookie: old } });
  expect(again.status).toBe(401);

  expect(logged()).toContain("POST /api/repositories/{owner}/{name}/commits 200");
  for (const text of [SECRET, TOKEN, verifier]) {
    expect(browser.seen).not.toContain(text);
    expect(service.printed).not.toContain(text);
  }
  for (const text of ["code=good", state, secret, page.path, "Add a page", "ada"]) expect(logged()).not.toContain(text);
});

test("files are listed, read and deleted", async () => {
  const wanted = { blobs: [START, NEXT, START, NEXT] };
  expect((await browser.post(`${NOTES}/files`, wanted))[0]).toBe(401);
  await browser.signIn();
  const tree = await (await browser.get(`${NOTES}/tree?commit=${START}`)).json();
  // Links and submodules are left out.
  expect(tree).toEqual({
    truncated: false,
    files: [page.path, "run.sh"].map((path) => ({ path, id: NEXT, size: 3 })),
  });
  expect(await browser.post(`${NOTES}/files`, wanted)).toEqual([200, { texts: ["é\n", null, null, null] }]);
  for (const blobs of [[], ["main"], Array(51).fill(START)]) {
    expect((await browser.post(`${NOTES}/files`, { blobs }))[0]).toBe(400);
  }
  expect((await browser.get(`${NOTES}/tree?commit=main`)).status).toBe(400);
  // The last one is also being written.
  for (const path of ["../x", ".github/x", page.path]) {
    expect([400, 403]).toContain((await commit({ deletions: [path] }))[0]);
  }
  expect((await commit({ files: [], deletions: ["old.json"] }))[0]).toBe(200);
  expect(gitHub.state.commits[0].fileChanges).toEqual({ additions: [], deletions: [{ path: "old.json" }] });
});

test("a website goes to its own branch and can be replaced", async () => {
  expect((await browser.post(SITE, website(null)))[0]).toBe(401);
  await browser.signIn();
  const before = await (await browser.get(SITE)).json();
  expect(before).toEqual({ head: null, private: true, files: [], pages: { state: "off" } });
  expect(gitHub.state.writes).toEqual([]);

  const pages = { state: "on", url: "https://ada.github.io/notes/" };
  expect(await browser.post(SITE, website(null))).toEqual([200, { head: PUBLISHED, pages }]);
  const writes = gitHub.state.writes.splice(0);
  expect(writes.map(({ path }) => path)).toEqual(["git/trees", "git/commits", "git/refs", "pages"]);
  expect(writes[0]!.body).not.toHaveProperty("base_tree");
  expect(writes[1]!.body.parents).toEqual([]);
  expect(writes[2]!.body.ref).toBe("refs/heads/gh-pages");

  // The second one starts at the first, keeps the domain, and does not touch the setting.
  gitHub.state.siteFiles = ["site-files/hypomnema.txt", "CNAME", "old/index.html"];
  expect((await browser.post(SITE, website(PUBLISHED)))[0]).toBe(200);
  const [tree, made, branch, ...rest] = gitHub.state.writes;
  expect(tree!.body.tree.map(({ path }: any) => path)).toEqual([
    "site-files/hypomnema.txt",
    ".nojekyll",
    "index.html",
    "CNAME",
  ]);
  expect(tree!.body.tree[3].sha).toBe(NEXT);
  expect(made!.body.parents).toEqual([PUBLISHED]);
  expect(branch).toMatchObject({ method: "PATCH", body: { force: false } });
  expect(rest).toEqual([]);
  expect(gitHub.state.head).toBe(START);
});

test("pictures are read and stored unchanged", async () => {
  await browser.signIn();
  const read = await browser.get(`${NOTES}/blob?id=${NEXT}`);
  expect(Buffer.from(await read.arrayBuffer()).toString("base64")).toBe("iVBORw==");
  // Opened by itself it can do nothing.
  expect(read.headers.get("Content-Type")).toBe("application/octet-stream");
  expect(read.headers.get("Content-Security-Policy")).toContain("sandbox");
  expect((await browser.get(`${NOTES}/blob?id=../x`)).status).toBe(400);

  const picture = { path: "assets/a.png", content: "iVBORw==", base64: true };
  expect((await commit({ files: [picture] }))[0]).toBe(200);
  expect(gitHub.state.commits[0].fileChanges.additions[0].contents).toBe("iVBORw==");

  const [index] = website(null).files;
  expect((await browser.post(SITE, website(null, { files: [index, picture] })))[0]).toBe(200);
  const [blob, tree] = gitHub.state.writes.splice(0);
  expect(blob!.body).toEqual({ content: "iVBORw==", encoding: "base64" });
  expect(tree!.body.tree.at(-1)).toMatchObject({ path: "assets/a.png", sha: "b".repeat(40) });

  // One that is there already is not sent again.
  gitHub.state.siteFiles = ["site-files/hypomnema.txt"];
  const kept = (id: string) => website(PUBLISHED, { kept: [{ path: "assets/a.png", id }] });
  expect((await browser.post(SITE, kept(NEXT)))[0]).toBe(200);
  const second = gitHub.state.writes.splice(0);
  expect(second[0]).toMatchObject({ path: "git/trees" });
  expect(second[0]!.body.tree.at(-1)).toMatchObject({ path: "assets/a.png", sha: NEXT });
  expect((await browser.post(SITE, kept("blob")))[0]).toBe(400);
  const broken = { ...picture, content: "not base64!" };
  expect((await browser.post(SITE, website(PUBLISHED, { files: [index, broken] })))[0]).toBe(400);
  const many = Array.from({ length: 31 }, (_, i) => ({ ...picture, path: `assets/${i}.png` }));
  expect((await browser.post(SITE, website(PUBLISHED, { files: many })))[0]).toBe(400);
  expect(gitHub.state.writes).toEqual([]);
});

test("a video of 10 MB arrives whole", async () => {
  await browser.signIn();
  const content = Buffer.alloc(10 * 1024 * 1024, 7).toString("base64");
  expect(await browser.post(`${NOTES}/blob`, { content })).toEqual([200, { id: "b".repeat(40) }]);
  expect(gitHub.state.writes.pop()!.body.content === content).toBe(true);
  expect((await commit({ files: [{ path: "assets/a.mp4", content, base64: true }] }))[0]).toBe(200);
  expect(gitHub.state.commits[0].fileChanges.additions[0].contents === content).toBe(true);
  expect((await browser.post(`${NOTES}/blob`, { content }, null))[0]).toBe(403);
  for (const bad of ["not base64!", "a", "====", `${content}=`]) {
    expect((await browser.post(`${NOTES}/blob`, { content: bad }))[0]).toBe(400);
  }
  expect(gitHub.state.writes).toEqual([]);
});

test("a website from elsewhere or a newer one is not replaced", async () => {
  await browser.signIn();
  // A branch that someone else made.
  Object.assign(gitHub.state, { siteHead: START, siteFiles: ["index.html"] });
  expect((await browser.get(SITE)).status).toBe(403);
  expect((await browser.post(SITE, website(START)))[0]).toBe(403);
  // Pages serves something else.
  gitHub.state.siteHead = null;
  for (const [build_type, branch, path] of [["legacy", "main", "/docs"], ["workflow", "gh-pages", "/"]]) {
    gitHub.state.pages = { build_type, source: { branch, path } };
    expect((await browser.post(SITE, website(null)))[0]).toBe(403);
  }
  gitHub.state.pages = undefined;
  // Not what the author was shown.
  expect(await browser.post(SITE, website(NEXT))).toMatchObject([409, { code: "stale" }]);
  for (const path of [".github/workflows/x.yml", "../x", "CNAME", ".nojekyll", "site-files/hypomnema.txt"]) {
    expect([400, 403]).toContain((await browser.post(SITE, website(null, { files: [{ path, content: "" }] })))[0]);
  }
  expect((await browser.post(SITE, website(null), "https://evil.example"))[0]).toBe(403);
  expect(gitHub.state.writes).toEqual([]);

  gitHub.state.siteRace = true;
  expect(await browser.post(SITE, website(null))).toMatchObject([409, { currentHead: START }]);
});

test("without permission for the setting the website is still stored", async () => {
  await browser.signIn();
  gitHub.state.pagesRefused = true;
  expect(await browser.post(SITE, website(null))).toMatchObject([200, { pages: { state: "unknown" } }]);
  expect(gitHub.state.siteHead).toBe(PUBLISHED);
});

test("a stale commit is refused and names the new head", async () => {
  await browser.signIn();
  gitHub.state.head = NEXT;
  expect(await commit()).toMatchObject([409, { code: "stale", currentHead: NEXT }]);
  expect(gitHub.state.commits).toEqual([]);
});

test("sign-in links work once and only in the same browser", async () => {
  // Another browser: an attacker sends a victim their own link.
  const link = `/callback?code=good&state=${(await browser.login()).searchParams.get("state")}`;
  const own = browser.cookies;
  browser.cookies = new Map();
  expect((await browser.get(link)).status).toBe(400);
  browser.cookies = new Map([["hypomnema_login", "wrong"]]);
  expect((await browser.get(link)).status).toBe(400);
  // The failed attempt used the link up, even for the right browser.
  browser.cookies = own;
  expect((await browser.get(link)).status).toBe(400);
  expect((await browser.get("/callback?code=good&state=x")).status).toBe(400);
  expect(gitHub.state.exchanges).toEqual([]);

  // A code GitHub rejects, and pressing Cancel, both leave the person signed out.
  const state = async () => (await browser.login()).searchParams.get("state");
  expect((await browser.get(`/callback?code=bad&state=${await state()}`)).status).toBe(502);
  const cancelled = await browser.get(`/callback?error=access_denied&state=${await state()}`);
  expect(cancelled.headers.get("Location")).toBe(`${STUDIO}/`);
  expect((await browser.get("/api/repositories")).status).toBe(401);
  // The two kinds of secret cannot stand in for each other.
  browser.cookies.set("hypomnema_session", (await state())!);
  expect((await browser.get("/api/repositories")).status).not.toBe(200);
});

test("other sites cannot make changes or read replies", async () => {
  await browser.signIn();
  const evil = ["https://evil.example", "http://localhost:5173.evil.example", "null", null];
  for (const origin of evil) {
    const body = { branch: "main", expectedHead: START, message: "m", files: [page] };
    expect((await browser.post(`${NOTES}/commits`, body, origin))[0]).toBe(403);
    expect((await browser.post("/logout", {}, origin))[0]).toBe(403);
  }
  expect(gitHub.state.commits).toEqual([]);
  const response = await browser.fetch("/api/repositories", { headers: { Origin: evil[0]! } });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(STUDIO);
  // Nor hand us a secret of their own choice in the header we use inside.
  const forged = await fetch(`${service.url}/api/repositories`, { headers: { "X-Session-Secret": "x" } });
  expect(forged.status).toBe(401);
});

test("unsafe requests never reach GitHub", async () => {
  expect((await commit())[0]).toBe(401);
  await browser.signIn();
  const at = (path: string) => commit({ files: [{ path, content: "" }] });
  for (const path of ["../x", "/etc/passwd", "a//b", "a/./b", "", "a\\b", ".git/config", "a/.GIT/x", "a\nb"]) {
    expect((await at(path))[0], path).toBe(400);
  }
  for (const path of [".github/workflows/x.yml", ".GitHub/x"]) expect((await at(path))[0], path).toBe(403);
  for (const branch of ["", "-x", "a..b", "a b", "/a", "a/", "x.lock", "a@{1}", "a:b"]) {
    expect((await commit({ branch }))[0], branch).toBe(400);
  }
  for (const files of [[], [page, page], Array(501).fill(page)]) expect((await commit({ files }))[0]).toBe(400);
  expect((await commit({ expectedHead: "main" }))[0]).toBe(400);
  expect((await commit({ force: true }))[0]).toBe(422);
  expect((await commit({ files: "x" }))[0]).toBe(422);
  expect((await commit({ files: [{ path: "a", content: "x".repeat(21 * 1024 * 1024) }] }))[0]).toBe(413);
  expect(gitHub.state.commits).toEqual([]);
  expect((await browser.get("/api/repositories/ada/a%2Fb/head?branch=main")).status).toBe(400);
  expect((await browser.get("/api/repositories/ada/other/head?branch=main")).status).toBe(404);
  expect((await browser.get(`${NOTES}/constructor`)).status).toBe(404);
});

test("a commit is finished even if the page closes", async () => {
  await browser.signIn();
  const body = JSON.stringify({ branch: "main", expectedHead: START, message: "slow", files: [page] });
  const head = [
    `POST ${NOTES}/commits HTTP/1.1`,
    "Host: localhost",
    `Origin: ${STUDIO}`,
    `Cookie: ${browser.cookie}`,
    "Content-Type: application/json",
    `Content-Length: ${Buffer.byteLength(body)}`,
  ];
  // A plain connection, to be sure that it really closes.
  const socket = connect(Number(new URL(service.url).port), "localhost");
  socket.write(`${head.join("\r\n")}\r\n\r\n${body}`);
  await pause(300);
  socket.destroy();
  await expect.poll(() => gitHub.state.commits.length, { timeout: 5000 }).toBe(1);
});

/** Someone on a page, and the messages that arrived. */
async function enter(lineage: string, origin = STUDIO, secret?: string) {
  const headers = { Origin: origin, ...(secret ? {} : { Cookie: browser.cookie }) };
  const protocols = secret ? ["hypomnema", secret] : [];
  // Node allows headers here, which browsers do not.
  const socket = new WebSocket(service.url.replace("http", "ws") + LIVE + lineage, { headers, protocols } as any);
  socket.binaryType = "arraybuffer";
  const waiting: any[] = [];
  let wake = () => {};
  socket.onmessage = ({ data }) => (waiting.push(data), wake());
  await new Promise((done, fail) => Object.assign(socket, { onopen: done, onerror: () => fail(new Error("refused")) }));
  const next = async () => {
    while (waiting.length === 0) await new Promise<void>((done) => (wake = done));
    return waiting.shift();
  };
  return { socket, next, hello: async () => JSON.parse(await next()) };
}

test("people on a page get each other's messages, also after a silence", { timeout: 40_000 }, async () => {
  await browser.signIn();
  await expect(enter("one", "https://evil.example")).rejects.toThrow();
  const first = await enter("one");
  expect(await first.hello()).toEqual({ login: "ada", lineage: "one", others: 0 });
  const second = await enter("two");
  expect(await second.hello()).toEqual({ login: "ada", lineage: "one", others: 1 });
  // Large enough for a video.
  first.socket.send(new Uint8Array(14 * 1024 * 1024).fill(7));
  const large = new Uint8Array(await second.next());
  expect([large.length, large.at(-1)]).toEqual([14 * 1024 * 1024, 7]);
  first.socket.send("ping");
  expect(await first.next()).toBe("pong");

  // The room is put to sleep after 10 seconds, and has to remember who is in it.
  await pause(13_000);
  second.socket.send(new Uint8Array([1, 2, 3]));
  expect([...new Uint8Array(await first.next())]).toEqual([1, 2, 3]);
  const late = await enter("late");
  expect(await late.hello()).toEqual({ login: "ada", lineage: "one", others: 2 });

  // When everyone has left, the next person's document counts.
  for (const { socket } of [first, second, late]) socket.close();
  await pause(500);
  const third = await enter("three");
  expect(await third.hello()).toMatchObject({ lineage: "three", others: 0 });
  third.socket.close();
  gitHub.state.readOnly = true;
  await expect(enter("one")).rejects.toThrow();
});

test("it says why someone cannot edit together", async () => {
  const ask = async (path: string) => {
    const response = await browser.get(path);
    return [response.status, await response.text()] as const;
  };
  expect((await ask(`${LIVE}one`))[0]).toBe(401);
  await browser.signIn();
  expect((await ask(`${LIVE}one`))[0]).toBe(204);
  expect((await ask(`${LIVE}a%20b`))[0]).toBe(400);
  gitHub.state.readOnly = true;
  const [status, text] = await ask(`${LIVE}one`);
  expect(status).toBe(403);
  expect(text).toContain("only people who can change this repository");
  expect(logged()).toContain("/live 403");
  expect(logged()).not.toContain("p_1");
});

const APP = "tauri://localhost";
const hash = (text: string) => createHash("sha256").update(text).digest("base64url");

test("an app gets the sign-in that a browser made for it, once", async () => {
  const verifier = randomBytes(32).toString("base64url");
  const signIn = async (code = "good") => {
    const start = await browser.get(`/login?app=${hash(verifier)}`);
    const state = new URL(start.headers.get("Location")!).searchParams.get("state");
    return browser.get(`/callback?code=${code}&state=${state}`);
  };
  const page = await signIn();
  const html = await page.text();
  const code = /hypomnema:\/\/signed-in\?code=([\w-]{43})"/.exec(html)![1]!;
  expect(page.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  // The browser itself is not signed in, and is shown nothing that would be enough.
  expect(browser.cookies.size).toBe(0);
  expect(html).not.toContain(TOKEN);

  const app = new Browser(service.url, APP);
  const claim = (body: object, origin?: string) => app.post("/session", body, origin);
  expect((await claim({ code, verifier }, "https://evil.example"))[0]).toBe(403);
  const [status, session] = await claim({ code, verifier });
  expect([status, session.lifetime]).toEqual([200, 28_800]);
  expect(Object.keys(session).sort()).toEqual(["lifetime", "secret"]);
  expect((await claim({ code, verifier }))[0]).toBe(400);

  // Whoever sees the code but did not begin gets nothing, and uses it up.
  const other = /code=([\w-]{43})"/.exec(await (await signIn()).text())![1]!;
  expect((await claim({ code: other, verifier: "wrong" }))[0]).toBe(400);
  expect((await claim({ code: other, verifier }))[0]).toBe(400);
  expect((await browser.get("/login?app=x")).status).toBe(400);

  const ask = (path: string, headers: Record<string, string>, method = "GET") =>
    fetch(service.url + path, { method, headers });
  const bearer = { Origin: APP, Authorization: `Bearer ${session.secret}` };
  const listed = await ask("/api/repositories", bearer);
  expect(listed.status).toBe(200);
  expect(listed.headers.get("Access-Control-Allow-Origin")).toBe(APP);
  expect(listed.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  // Only the apps may use a secret this way, and a cookie does nothing for them.
  expect((await ask("/api/repositories", { ...bearer, Origin: "https://evil.example" })).status).toBe(401);
  const cookie = { Origin: APP, Cookie: `hypomnema_session=${session.secret}` };
  expect((await ask("/api/repositories", cookie)).status).toBe(401);
  const asked = await ask("/api/repositories", { Origin: APP }, "OPTIONS");
  expect(asked.headers.get("Access-Control-Allow-Headers")).toContain("authorization");

  const person = await enter("one", APP, session.secret);
  expect(person.socket.protocol).toBe("hypomnema");
  expect(await person.hello()).toMatchObject({ login: "ada", others: 0 });
  person.socket.close();
  await expect(enter("one", APP, "wrong")).rejects.toThrow();

  expect((await ask("/logout", bearer, "POST")).status).toBe(204);
  expect((await ask("/api/repositories", bearer)).status).toBe(401);
  expect(gitHub.state.revoked.length).toBe(1);
  for (const text of [session.secret, code, verifier]) expect(logged()).not.toContain(text);
});
