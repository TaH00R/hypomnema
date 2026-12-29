import type { BrowserContext, WebSocketRoute } from "@playwright/test";
import { createHash } from "node:crypto";

type Files = Record<string, string>;

/** Git's ID for a file. */
const isPicture = (path: string) => /\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(path);
/** Pictures are kept as Base64, like in the studio. */
const bytesOf = (path: string, text: string) => Buffer.from(text, isPicture(path) ? "base64" : "utf8");
const idOf = (path: string, text: string) => {
  const bytes = bytesOf(path, text);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
};
const received = ({ path, content, base64 = false }: any) => {
  if (base64 !== isPicture(path)) throw new Error(`${path} was sent in the wrong way`);
  return [path, content] as const;
};

/** Stands in for `services/github` and GitHub, with one branch in one repository. */
export class FakeBroker {
  signedIn = true;
  isPrivate = true;
  commits: { message: string; files: Files }[];
  /** Paths each commit wrote or deleted. */
  touched: string[][] = [];
  /** Runs once, just before the next commit is checked. */
  beforeCommit: (() => void) | undefined;
  /** Commits the next one, but loses the reply. */
  loseReply = false;
  blobsRead = 0;
  /** Names of more repositories, which only appear in the list. */
  others: string[] = [];
  /** The published website, one entry for each time. */
  sites: Files[] = [];
  /** Large files sent before the website that names them. */
  sentAhead = new Map<string, string>();
  /** Files that the last website did not send again. */
  kept = 0;
  /** `unknown`: the app may not change the setting. */
  pages: { state: string; url?: string } = { state: "off" };

  /** People on the same page, by its room. */
  rooms = new Map<string, { lineage: string; people: Set<WebSocketRoute> }>();
  mayWrite = true;
  /** The live connection cannot be reached. */
  liveIsDown = false;

  /** What an app has to show, if this stands in for an app's service. */
  secret: string | undefined;

  constructor(files: Files) {
    this.commits = [{ message: "start", files }];
  }

  get head() {
    return this.commits.length.toString(16).padStart(40, "0");
  }
  get files() {
    return this.commits.at(-1)!.files;
  }
  push(files: Files, message = "elsewhere") {
    this.commits.push({ message, files: { ...this.files, ...files } });
  }

  /** Ends all live connections, as if the network failed. */
  async dropLive() {
    this.liveIsDown = true;
    for (const { people } of [...this.rooms.values()]) for (const person of [...people]) await person.close();
    this.rooms.clear();
  }

  private live(socket: WebSocketRoute, login: string) {
    const query = new URL(socket.url()).searchParams;
    if (!this.signedIn || !this.mayWrite || this.liveIsDown) return void socket.close();
    const key = `${query.get("branch")} ${query.get("page")}`;
    const room = this.rooms.get(key) ?? { lineage: query.get("lineage")!, people: new Set() };
    this.rooms.set(key, room);
    socket.send(JSON.stringify({ login, lineage: room.lineage, others: room.people.size }));
    room.people.add(socket);
    socket.onMessage((message) => {
      if (message === "ping") return socket.send("pong");
      room.people.forEach((person) => person !== socket && person.send(message));
    });
    socket.onClose(() => {
      room.people.delete(socket);
      if (room.people.size === 0 && this.rooms.get(key) === room) this.rooms.delete(key);
    });
  }

  async serve(context: BrowserContext, login = "ada") {
    await context.routeWebSocket(/^ws:\/\/broker\.test\//, (socket) => this.live(socket, login));
    await context.route("http://broker.test/**", async (route) => {
      const request = route.request();
      const headers = {
        "access-control-allow-origin": this.secret ? "http://localhost:4174" : "http://localhost:4173",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "authorization, content-type",
      };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const url = new URL(request.url());
      if (this.secret) {
        const isClaim = url.pathname === "/session";
        if (isClaim && request.postDataJSON().code === "good") this.signedIn = true;
        if (isClaim && this.signedIn) return route.fulfill({ headers, json: { secret: this.secret, lifetime: 600 } });
        if (isClaim || request.headers()["authorization"] !== `Bearer ${this.secret}`) {
          return route.fulfill({ status: 401, headers, json: { code: "signedOut", message: "connect to GitHub first" } });
        }
      }
      const reply = this.answer(url, request.method() === "POST" ? request.postDataJSON() : null);
      if (!reply) return route.abort();
      const [status, json] = reply;
      if (status === 204) return route.fulfill({ status, headers });
      if (Buffer.isBuffer(json)) return route.fulfill({ status, headers, body: json });
      return route.fulfill({ status, headers, json });
    });
  }

  private answer(url: URL, body: any): [number, unknown] | undefined {
    if (url.pathname === "/logout") {
      this.signedIn = false;
      return [204, null];
    }
    if (!this.signedIn) return [401, { code: "signedOut", message: "connect to GitHub first" }];
    const base = "/api/repositories/ada/notes";
    switch (url.pathname) {
      case "/api/repositories":
        return [200, [...this.others, "notes"].map((name) => ({ owner: "ada", name, private: this.isPrivate, default_branch: "main" }))];
      case `${base}/head`:
        if (url.searchParams.get("branch") !== "main") return [404, { code: "notFound", message: "no such branch" }];
        return [200, { head: this.head, private: this.isPrivate }];
      case `${base}/live`:
        if (this.liveIsDown) return undefined;
        if (!this.mayWrite) {
          return [403, { code: "forbidden", message: "only people who can change this repository can edit together" }];
        }
        return [204, null];
      case `${base}/tree`: {
        const { files } = this.commits[parseInt(url.searchParams.get("commit")!, 16) - 1]!;
        const list = Object.entries(files).map(([path, text]) => ({ path, id: idOf(path, text), size: bytesOf(path, text).length }));
        return [200, { truncated: false, files: list }];
      }
      case `${base}/files`: {
        const all = new Map(this.commits.flatMap(({ files }) => Object.entries(files).map(([path, text]) => [idOf(path, text), text])));
        this.blobsRead += body.blobs.length;
        // A file with a zero byte is not text.
        const read = (id: string) => (all.get(id)!.includes("\0") ? null : all.get(id));
        return [200, { texts: body.blobs.map(read) }];
      }
      case `${base}/blob`: {
        if (body) {
          const id = idOf("x.png", body.content);
          this.sentAhead.set(id, body.content);
          return [200, { id }];
        }
        const id = url.searchParams.get("id");
        const all = this.commits.flatMap(({ files }) => Object.entries(files));
        const [path, text] = all.find((file) => idOf(...file) === id)!;
        this.blobsRead += 1;
        return [200, bytesOf(path, text)];
      }
      case `${base}/site`: {
        const head = this.sites.length ? this.sites.length.toString(16).padStart(40, "f") : null;
        if (!body) {
          const files = Object.entries(this.sites.at(-1) ?? {}).map(([path, text]) => ({ path, id: idOf(path, text), size: 1 }));
          return [200, { head, private: this.isPrivate, files, pages: this.pages }];
        }
        this.beforeCommit?.();
        this.beforeCommit = undefined;
        const now = this.sites.length ? this.sites.length.toString(16).padStart(40, "f") : null;
        if (body.expectedHead !== now) return [409, { code: "stale", message: "the branch has changed" }];
        const old = this.sites.at(-1) ?? {};
        const kept = body.kept.map(({ path, id }: any) => {
          const sent = this.sentAhead.get(id);
          if (sent) return [path, sent];
          if (idOf(path, old[path]!) !== id) throw new Error(`${path} is not on the website`);
          return [path, old[path]];
        });
        this.kept = kept.length;
        this.sites.push(Object.fromEntries([...body.files.map(received), ...kept]));
        if (this.pages.state === "off") this.pages = { state: "on", url: "https://ada.github.io/notes/" };
        return [200, { head, pages: this.pages }];
      }
      case `${base}/commits`: {
        this.beforeCommit?.();
        this.beforeCommit = undefined;
        if (body.expectedHead !== this.head) {
          return [409, { code: "stale", message: "the branch has changed", currentHead: this.head }];
        }
        const files = { ...this.files };
        Object.assign(files, Object.fromEntries(body.files.map(received)));
        for (const path of body.deletions) delete files[path];
        this.commits.push({ message: body.message, files });
        this.touched.push([...body.files.map((f: any) => f.path), ...body.deletions].sort());
        if (this.loseReply) {
          this.loseReply = false;
          return undefined;
        }
        return [200, { head: this.head }];
      }
    }
    return [404, { code: "notFound", message: "not found" }];
  }
}
