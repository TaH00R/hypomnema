import type { BrowserContext } from "@playwright/test";
import { createHash } from "node:crypto";

type Files = Record<string, string>;

/** Git's ID for a file. */
const idOf = (text: string) =>
  createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0${text}`).digest("hex");

/** Stands in for `services/github-auth` and GitHub, with one branch in one repository. */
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
  /** `unknown`: the app may not change the setting. */
  pages: { state: string; url?: string } = { state: "off" };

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

  async serve(context: BrowserContext) {
    await context.route("http://broker.test/**", async (route) => {
      const request = route.request();
      const headers = {
        "access-control-allow-origin": "http://localhost:4173",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type",
      };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const url = new URL(request.url());
      const reply = this.answer(url, request.method() === "POST" ? request.postDataJSON() : null);
      if (!reply) return route.abort();
      const [status, json] = reply;
      if (status === 204) return route.fulfill({ status, headers });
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
      case `${base}/tree`: {
        const { files } = this.commits[parseInt(url.searchParams.get("commit")!, 16) - 1]!;
        const list = Object.entries(files).map(([path, text]) => ({ path, id: idOf(text), size: Buffer.byteLength(text) }));
        return [200, { truncated: false, files: list }];
      }
      case `${base}/files`: {
        const all = new Map(this.commits.flatMap(({ files }) => Object.values(files).map((text) => [idOf(text), text])));
        this.blobsRead += body.blobs.length;
        // A file with a zero byte is not text.
        const read = (id: string) => (all.get(id)!.includes("\0") ? null : all.get(id));
        return [200, { texts: body.blobs.map(read) }];
      }
      case `${base}/site`: {
        const head = this.sites.length ? this.sites.length.toString(16).padStart(40, "f") : null;
        if (!body) {
          const files = Object.entries(this.sites.at(-1) ?? {}).map(([path, text]) => ({ path, id: idOf(text), size: 1 }));
          return [200, { head, private: this.isPrivate, files, pages: this.pages }];
        }
        this.beforeCommit?.();
        this.beforeCommit = undefined;
        const now = this.sites.length ? this.sites.length.toString(16).padStart(40, "f") : null;
        if (body.expectedHead !== now) return [409, { code: "stale", message: "the branch has changed" }];
        this.sites.push(Object.fromEntries(body.files.map((f: any) => [f.path, f.content])));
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
        for (const { path, content } of body.files) files[path] = content;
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
