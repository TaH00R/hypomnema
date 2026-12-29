import { Failure, forbidden, fromGitHub, notFound, refused, signedOut, stale, unexpected } from "./error.ts";
import type { Commit } from "./input.ts";

const API_VERSION = "2026-03-10";
const list = (value: any): any[] => (Array.isArray(value) ? value : []);

export interface Env {
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** Only for tests. */
  GITHUB_URL?: string;
  GITHUB_API_URL?: string;
  /** Where the studio is, if it is not at the same address as this service. */
  STUDIO_URL?: string;
  /** This service's own address, if it is not the one in the request. */
  PUBLIC_URL?: string;
}

export const gitHubUrl = (env: Env) => env.GITHUB_URL ?? "https://github.com";
const apiUrl = (env: Env) => env.GITHUB_API_URL ?? "https://api.github.com";

export interface Entry {
  path: string;
  id: string;
  size: number;
}

/** Error texts are our own: a library's message could include an address or a header. */
async function send(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-GitHub-Api-Version", API_VERSION);
  headers.set("User-Agent", "hypomnema-github");
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  let response: Response;
  try {
    // A redirect could carry credentials to another host. Pictures take a while.
    response = await fetch(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(60_000) });
  } catch {
    throw fromGitHub("GitHub could not be reached, or did not answer in time");
  }
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 401) throw signedOut();
  if (response.status === 404) throw notFound();
  if (response.status === 403 || response.status === 429) throw refused();
  throw fromGitHub(`GitHub answered ${response.status}`);
}

async function json(response: Response): Promise<any> {
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch {
    throw unexpected();
  }
}

export async function exchangeCode(env: Env, code: string, verifier: string, callback: string) {
  const body = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    client_secret: env.GITHUB_CLIENT_SECRET,
    code,
    redirect_uri: callback,
    code_verifier: verifier,
  });
  const reply = await json(await send(`${gitHubUrl(env)}/login/oauth/access_token`, { method: "POST", body }));
  // GitHub reports a bad code with status 200 and no token.
  if (typeof reply?.access_token !== "string") throw fromGitHub("GitHub did not accept the sign-in. Try again");
  const lifetime = typeof reply.expires_in === "number" ? reply.expires_in : 8 * 60 * 60;
  return { token: reply.access_token as string, lifetime };
}

export async function revoke(env: Env, token: string) {
  await send(`${apiUrl(env)}/applications/${env.GITHUB_CLIENT_ID}/token`, {
    method: "DELETE",
    headers: { Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}` },
    body: JSON.stringify({ access_token: token }),
  });
}

/** What one signed-in person asks of GitHub. */
export class Account {
  constructor(
    private readonly env: Env,
    private readonly token: string,
  ) {}

  private raw(path: string, method = "GET", body?: unknown, accept?: string) {
    return send(apiUrl(this.env) + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(accept && { Accept: accept }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }

  private async call(path: string, method?: string, body?: unknown) {
    return json(await this.raw(path, method, body));
  }

  private graphql(query: string, variables: object) {
    return this.call("/graphql", "POST", { query, variables });
  }

  /** Repositories that both the person and the app installation can reach. */
  async repositories() {
    const found = [];
    const { installations } = await this.call("/user/installations?per_page=100");
    for (const { id } of list(installations)) {
      if (!Number.isInteger(id)) continue;
      for (let page = 1; ; page++) {
        const reply = await this.call(`/user/installations/${id}/repositories?per_page=100&page=${page}`);
        const repositories = list(reply.repositories);
        for (const { name, owner, private: isPrivate, default_branch } of repositories) {
          found.push({ owner: owner.login, name, private: isPrivate, default_branch });
        }
        if (repositories.length < 100) break;
      }
    }
    return found;
  }

  repository(owner: string, name: string) {
    return new Repository(
      { owner, name },
      (path, method, body) => this.call(path, method, body),
      (query, variables) => this.graphql(query, variables),
      (path) => this.raw(path, "GET", undefined, "application/vnd.github.raw+json"),
    );
  }
}

type Call = (path: string, method?: string, body?: unknown) => Promise<any>;

export class Repository {
  constructor(
    private readonly place: { owner: string; name: string },
    private readonly call: Call,
    private readonly graphql: (query: string, variables: object) => Promise<any>,
    private readonly raw: (path: string) => Promise<Response>,
  ) {}

  /** Calls GitHub below this repository's address. */
  api(path: string, method?: string, body?: unknown) {
    return this.call(this.path(path), method, body);
  }

  private path(path: string) {
    return `/repos/${this.place.owner}/${this.place.name}${path && `/${path}`}`;
  }

  /** The name of the person, if they may change the repository. */
  async writer(): Promise<string> {
    const { permissions } = await this.api("");
    if (permissions?.push !== true) {
      throw forbidden("only people who can change this repository can edit together");
    }
    const { login } = await this.call("/user");
    if (typeof login !== "string") throw unexpected();
    return login;
  }

  /** The commit a branch points to, if there is such a branch, and whether the repository is private. */
  async findHead(branch: string): Promise<{ head: string | null; private: boolean }> {
    const query = `query($owner: String!, $name: String!, $ref: String!) {
      repository(owner: $owner, name: $name) { isPrivate ref(qualifiedName: $ref) { target { oid } } }
    }`;
    const reply = await this.graphql(query, { ...this.place, ref: `refs/heads/${branch}` });
    const repository = reply?.data?.repository;
    // Without a repository there is no answer to whether it is private.
    if (typeof repository?.isPrivate !== "boolean") throw notFound();
    return { head: repository.ref?.target?.oid ?? null, private: repository.isPrivate };
  }

  async head(branch: string) {
    const { head, private: isPrivate } = await this.findHead(branch);
    if (head === null) throw notFound();
    // Checked every time, because a repository can be made public later.
    return { head, private: isPrivate };
  }

  /** All ordinary files at a commit. Leaves out symbolic links and submodules, which could point anywhere. */
  async tree(commit: string): Promise<{ files: Entry[]; truncated: boolean }> {
    const { tree, truncated } = await this.api(`git/trees/${commit}?recursive=1`);
    const files = list(tree)
      .filter(({ mode, size }) => (mode === "100644" || mode === "100755") && typeof size === "number")
      .map(({ path, sha, size }) => ({ path, id: sha, size }));
    // Missing means that we cannot be sure we have everything.
    return { files, truncated: truncated !== false };
  }

  /** Texts of files by ID, in the same order; `null` for anything that is not text. */
  async texts(ids: string[]): Promise<(string | null)[]> {
    const parameters = ids.map((_, i) => `, $f${i}: GitObjectID!`).join("");
    const fields = ids.map((_, i) => `f${i}: object(oid: $f${i}) { ...text }`).join(" ");
    const query = `query($owner: String!, $name: String!${parameters}) {
      repository(owner: $owner, name: $name) { ${fields} }
    } fragment text on Blob { text isBinary isTruncated }`;
    const variables = Object.fromEntries(ids.map((id, i) => [`f${i}`, id]));
    const reply = await this.graphql(query, { ...this.place, ...variables });
    const repository = reply?.data?.repository;
    if (!repository) throw notFound();
    // Otherwise a failed read would look like a file that is not text.
    if (list(reply.errors).length > 0) throw fromGitHub("GitHub could not read some of the files");
    return ids.map((_, i) => {
      const blob = repository[`f${i}`];
      const isWhole = blob?.isTruncated === false && blob.isBinary !== true;
      return isWhole && typeof blob.text === "string" ? blob.text : null;
    });
  }

  /** The bytes of any file, passed on as they arrive. */
  async blob(id: string): Promise<Response> {
    const { body } = await this.raw(this.path(`git/blobs/${id}`));
    return new Response(body, {
      headers: {
        "Content-Type": "application/octet-stream",
        // Someone else's file must never become a page of ours.
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Content-Disposition": "attachment",
      },
    });
  }

  /** Stores one Base64 file and returns its ID. Nobody sees it until something names it. */
  async addBlob(content: string): Promise<string> {
    return shaOf(await this.api("git/blobs", "POST", { content, encoding: "base64" }));
  }

  /**
   * Adds one commit, only if the branch still points to `expectedHead`. GitHub checks and moves
   * the branch in a single step, so no one else's work can be lost.
   */
  async commit({ branch, expectedHead, message, files, deletions }: Commit): Promise<string> {
    const mutation = `mutation($input: CreateCommitOnBranchInput!) {
      createCommitOnBranch(input: $input) { commit { oid } }
    }`;
    const input = {
      branch: { repositoryNameWithOwner: `${this.place.owner}/${this.place.name}`, branchName: branch },
      expectedHeadOid: expectedHead,
      message: { headline: message },
      fileChanges: {
        additions: files.map(({ path, content, base64 }) => ({ path, contents: base64 ? content : toBase64(content) })),
        deletions: deletions.map((path) => ({ path })),
      },
    };
    const reply = await this.graphql(mutation, { input });
    const created = reply?.data?.createCommitOnBranch?.commit?.oid;
    if (typeof created === "string") return created;
    // GitHub does not document its error for a moved branch, so look at the branch itself.
    const { head } = await this.head(branch);
    if (head !== expectedHead) throw stale(head);
    throw fromGitHub(`GitHub refused the commit: ${reply?.errors?.[0]?.message ?? "unknown"}`);
  }
}

export function shaOf(reply: any): string {
  if (typeof reply?.sha !== "string") throw unexpected();
  return reply.sha;
}

export const isFailure = (error: unknown, code: string) => error instanceof Failure && error.code === code;

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let result = "";
  // `btoa` takes characters, and a call only so many arguments. Whole groups of three bytes join up.
  for (let i = 0; i < bytes.length; i += 24_576) result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576)));
  return result;
}
