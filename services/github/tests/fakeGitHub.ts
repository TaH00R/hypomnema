import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export const SECRET = "app-secret-value";
export const TOKEN = "ghu_token_value";
export const START = "1".repeat(40);
export const NEXT = "2".repeat(40);
export const PUBLISHED = "3".repeat(40);

const newState = () => ({
  head: START,
  exchanges: [] as URLSearchParams[],
  commits: [] as any[],
  revoked: [] as string[],
  /** The branch `gh-pages` and the paths in it. */
  siteHead: null as string | null,
  siteFiles: [] as string[],
  /** Requests that write Git objects, branches or settings. */
  writes: [] as { method: string; path: string; body: any }[],
  pages: undefined as any,
  pagesRefused: false,
  /** Someone else publishes just before the branch is moved. */
  siteRace: false,
  /** This person may only read the repository. */
  readOnly: false,
  /** Requests that should never have been made. */
  unexpected: [] as string[],
});

async function read(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts).toString();
}

/** Keeps one branch and checks what it is sent. */
export async function fakeGitHub() {
  const fake = { state: newState(), reset: () => void (fake.state = newState()), url: "", stop: () => {} };
  const server = createServer(async (request, response) => {
    const text = await read(request);
    const reply = await answer(fake.state, request, text);
    if (Buffer.isBuffer(reply.body)) return response.writeHead(reply.status).end(reply.body);
    response.writeHead(reply.status, { "Content-Type": "application/json" });
    response.end(reply.status === 204 ? undefined : JSON.stringify(reply.body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.stop = () => (server.closeAllConnections(), server.close());
  return fake;
}

const entry = (path: string, mode = "100644") => ({ path, mode, type: "blob", sha: NEXT, size: 3 });

async function answer(state: ReturnType<typeof newState>, request: IncomingMessage, text: string) {
  const ok = (body: unknown) => ({ status: 200, body });
  const fail = (status: number) => ({ status, body: {} });
  const url = new URL(request.url!, "http://github");
  if (url.pathname === "/login/oauth/access_token") {
    const form = new URLSearchParams(text);
    state.exchanges.push(form);
    const isGood = form.get("code") === "good" && form.get("client_secret") === SECRET;
    return ok(isGood ? { access_token: TOKEN, expires_in: 28_800 } : { error: "bad_verification_code" });
  }
  if (url.pathname === "/applications/client-id/token") {
    state.revoked.push(text);
    return { status: 204, body: null };
  }
  if (request.headers.authorization !== `Bearer ${TOKEN}`) return fail(401);
  if (!request.headers["user-agent"]) return fail(403);
  if (url.pathname === "/graphql") return ok(await graphql(state, JSON.parse(text).variables));
  if (url.pathname === "/user") return ok({ login: "ada" });
  if (url.pathname === "/user/installations") return ok({ installations: [{ id: 7 }] });
  if (url.pathname === "/user/installations/7/repositories") {
    return ok({ repositories: [{ name: "notes", private: true, default_branch: "main", owner: { login: "ada" } }] });
  }
  if (url.pathname === "/repos/ada/notes") return ok({ permissions: { push: !state.readOnly } });

  const method = request.method!;
  const path = url.pathname.replace("/repos/ada/notes/", "");
  const body = text ? JSON.parse(text) : undefined;
  if (method !== "GET") state.writes.push({ method, path, body });
  if (path === "pages") {
    if (state.pagesRefused) return fail(403);
    if (method === "POST") state.pages = { ...body, html_url: "https://ada.github.io/notes/" };
    return state.pages ? ok(state.pages) : fail(404);
  }
  switch (`${method} ${path}`) {
    case "POST git/blobs":
      return ok({ sha: "b".repeat(40) });
    case `GET git/blobs/${NEXT}`:
      if (!request.headers.accept!.includes("raw")) return fail(400);
      return ok(Buffer.from("iVBORw==", "base64"));
    case "POST git/trees":
      return ok({ sha: "tree" });
    case "POST git/commits":
      return ok({ sha: PUBLISHED });
    case "POST git/refs":
    case "PATCH git/refs/heads/gh-pages":
      state.siteHead = state.siteRace ? START : PUBLISHED;
      return state.siteRace ? fail(422) : ok({});
    case `GET git/trees/${START}`:
      if (state.siteHead === START) break;
      return ok({
        truncated: false,
        tree: [
          entry("content/a.page.json"),
          entry("run.sh", "100755"),
          entry("link", "120000"),
          { path: "content", mode: "040000", type: "tree", sha: NEXT },
          { path: "module", mode: "160000", type: "commit", sha: NEXT },
        ],
      });
  }
  if (method === "GET" && path.startsWith("git/trees/")) {
    return ok({ truncated: false, tree: state.siteFiles.map((file) => entry(file)) });
  }
  state.unexpected.push(`${method} ${url.pathname}`);
  return fail(500);
}

async function graphql(state: ReturnType<typeof newState>, variables: any) {
  const { input, f0, name, ref } = variables;
  if (f0) {
    const f = [
      { text: "é\n", isBinary: false, isTruncated: false },
      { text: null, isBinary: true, isTruncated: false },
      { text: "cut o", isBinary: false, isTruncated: true },
      null,
    ];
    return { data: { repository: Object.fromEntries(f.map((blob, i) => [`f${i}`, blob])) } };
  }
  if (!input) {
    if (name !== "notes") return { data: { repository: null }, errors: [{ message: "unknown" }] };
    const head = ref === "refs/heads/main" ? state.head : ref === "refs/heads/gh-pages" ? state.siteHead : null;
    return { data: { repository: { isPrivate: true, ref: head && { target: { oid: head } } } } };
  }
  if (input.message.headline === "slow") await new Promise((done) => setTimeout(done, 600));
  if (input.expectedHeadOid !== state.head) {
    return { data: { createCommitOnBranch: null }, errors: [{ message: "moved" }] };
  }
  state.commits.push(input);
  state.head = NEXT;
  return { data: { createCommitOnBranch: { commit: { oid: NEXT } } } };
}
