import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECRET } from "./fakeGitHub.ts";

export const STUDIO = "http://localhost:5173";

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });

/** Runs the real service in Cloudflare's own local runtime. */
export async function startService(gitHub: string, settings: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "hypomnema-"));
  mkdirSync(join(folder, "assets"));
  writeFileSync(join(folder, "assets", "index.html"), "<title>studio</title>");
  const variables = {
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: SECRET,
    GITHUB_URL: gitHub,
    GITHUB_API_URL: gitHub,
    ...settings,
  };
  const file = join(folder, "settings.env");
  writeFileSync(file, Object.entries(variables).map(([name, value]) => `${name}="${value}"\n`).join(""));
  const port = await freePort();
  const options = ["--port", port, "--inspector-port", await freePort(), "--env-file", file];
  const command = ["exec", "wrangler", "dev", ...options, "--persist-to", folder, "--assets", join(folder, "assets")];
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" };
  // Its own group, because the program that listens is a grandchild.
  const child = spawn("pnpm", command.map(String), { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const service = {
    url: `http://localhost:${port}`,
    folder,
    printed: "",
    async stop() {
      const ended = new Promise((done) => child.on("close", done));
      process.kill(-child.pid!, "SIGTERM");
      await ended;
      rmSync(folder, { recursive: true, force: true });
    },
  };
  await new Promise<void>((done, fail) => {
    const note = (part: Buffer) => {
      service.printed += part;
      if (service.printed.includes("Ready on")) done();
    };
    child.stdout.on("data", note);
    child.stderr.on("data", note);
    child.on("close", () => fail(new Error(service.printed)));
  });
  return service;
}

/** Keeps cookies like a browser, and does not follow redirects. */
export class Browser {
  cookies = new Map<string, string>();
  /** Everything it was sent. */
  seen = "";

  constructor(
    readonly url: string,
    readonly origin: string = STUDIO,
  ) {}

  get cookie() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Cookie", this.cookie);
    const response = await fetch(this.url + path, { ...init, headers, redirect: "manual" });
    this.seen += JSON.stringify([...response.headers]) + (await response.clone().text());
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      if (value) this.cookies.set(name!, value);
      else this.cookies.delete(name!);
    }
    return response;
  }

  get = (path: string) => this.fetch(path);

  async post(path: string, body: unknown, origin: string | null = this.origin): Promise<[number, any]> {
    const headers = { "Content-Type": "application/json", ...(origin !== null && { Origin: origin }) };
    const response = await this.fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
    return [response.status, await response.json().catch(() => null)];
  }

  /** Starts a sign-in and returns the address at GitHub. */
  async login() {
    const response = await this.get("/login");
    if (response.status !== 303) throw new Error(`login answered ${response.status}`);
    return new URL(response.headers.get("Location")!);
  }

  async signIn() {
    const state = (await this.login()).searchParams.get("state");
    return this.get(`/callback?code=good&state=${state}`);
  }
}
