import { CONFIG_FILE, loadProject, type Files, type Folders } from "@hypomnema/core";

// The browser never sees a GitHub token; the broker in `services/github-auth` holds it (D13).

export const brokerUrl = __BROKER_URL__;

export interface Repository {
  owner: string;
  name: string;
  private: boolean;
  default_branch: string;
}

/** Where a workspace is saved, and what it looked like there when we last agreed. */
export interface Link {
  owner: string;
  name: string;
  branch: string;
  head: string;
  /** Files at `head` that are part of the project. */
  base: Files;
  /** Other files in the project's folders, such as images. They are left alone. */
  skipped: string[];
}

export type Place = Pick<Link, "owner" | "name" | "branch">;
export type Remote = Pick<Link, "head" | "base" | "skipped">;

export class GitHubError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(brokerUrl + path, {
      credentials: "include",
      ...(body !== undefined && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new GitHubError("offline", "the GitHub connection service cannot be reached");
  }
  if (response.status === 204) return undefined as T;
  if (response.status === 413) {
    throw new GitHubError("tooLarge", "these changes are too large to save at once");
  }
  const reply = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok) return reply as T;
  const { code, message } = reply;
  throw new GitHubError(
    typeof code === "string" ? code : "unknown",
    typeof message === "string" ? message : `the connection service answered ${response.status}`,
  );
}

const at = ({ owner, name }: Omit<Place, "branch">) =>
  `/api/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

export const listRepositories = () => call<Repository[]>("/api/repositories");
export const signOut = () => call<void>("/logout", {});

export const readHead = (place: Place) =>
  call<{ head: string; private: boolean }>(
    `${at(place)}/head?branch=${encodeURIComponent(place.branch)}`,
  );

interface Entry {
  path: string;
  id: string;
  size: number;
}

export async function listTree(place: Place, head: string): Promise<Entry[]> {
  const { files, truncated } = await call<{ files: Entry[]; truncated: boolean }>(
    `${at(place)}/tree?commit=${head}`,
  );
  if (truncated) throw new Error("this repository has too many files");
  return files;
}

/** Git's own ID for a file with this text. */
export async function gitId(text: string): Promise<string> {
  const content = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const all = new Uint8Array(header.length + content.length);
  all.set(header);
  all.set(content, header.length);
  const digest = await crypto.subtle.digest("SHA-1", all);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const MAX_FILE = 1024 * 1024;
const MAX_BATCH = 2 * MAX_FILE;
const MAX_BATCH_FILES = 50;

/** Reads `entries`; leaves out those that are not text or did not arrive exactly. */
async function readTexts(place: Place, entries: Entry[], known: Files): Promise<Files> {
  const files: Files = {};
  const batches: Entry[][] = [];
  let size = Infinity;
  for (const entry of entries) {
    const text = known[entry.path];
    if (text !== undefined && (await gitId(text)) === entry.id) {
      files[entry.path] = text;
      continue;
    }
    if (entry.size > MAX_FILE) continue;
    if (size + entry.size > MAX_BATCH || batches.at(-1)!.length === MAX_BATCH_FILES) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(entry);
    size += entry.size;
  }
  for (const batch of batches) {
    const { texts } = await call<{ texts: (string | null)[] }>(`${at(place)}/files`, {
      blobs: batch.map(({ id }) => id),
    });
    for (const [i, { path, id }] of batch.entries()) {
      const text = texts[i];
      if (typeof text === "string" && (await gitId(text)) === id) files[path] = text;
    }
  }
  return files;
}

export const isInside = (folders: Folders, path: string) =>
  [folders.content, folders.simulations, folders.assets].some((f) => path.startsWith(`${f}/`));

/** Reads the project in a repository. `known` saves reading files again that have not changed. */
export async function readRemote(place: Place, head: string, known: Files = {}): Promise<Remote> {
  const tree = await listTree(place, head);
  const configEntry = tree.filter(({ path }) => path === CONFIG_FILE);
  const config = await readTexts(place, configEntry, known);
  if (!(CONFIG_FILE in config)) {
    throw new Error("this repository does not hold a HYPOMNEMA project");
  }
  // Rust checks the folders, so a repository cannot make us read or write anywhere else.
  const { layout } = loadProject(config);
  const entries = tree.filter(({ path }) => isInside(layout, path));
  const base = { ...config, ...(await readTexts(place, entries, known)) };
  const skipped = entries.map(({ path }) => path).filter((path) => !(path in base));
  return { head, base, skipped };
}

export const commit = (
  place: Place,
  expectedHead: string,
  message: string,
  files: { path: string; content: string }[],
  deletions: string[],
) =>
  call<{ head: string }>(`${at(place)}/commits`, {
    branch: place.branch,
    expectedHead,
    message,
    files,
    deletions,
  });

/** `unknown`: the author has to look at the setting on GitHub. */
export type Pages = { state: "on"; url: string } | { state: "off" | "unknown" };

/** The published website. */
export interface Site {
  head: string | null;
  private: boolean;
  files: Entry[];
  pages: Pages;
}

type Repo = Omit<Place, "branch">;

export const readSite = (place: Repo) => call<Site>(`${at(place)}/site`);

/** Makes `website` public in place of the one at `expectedHead`. */
export const publishSite = (place: Repo, expectedHead: string | null, website: Files) =>
  call<{ head: string; pages: Pages }>(`${at(place)}/site`, {
    expectedHead,
    files: Object.entries(website).map(([path, content]) => ({ path, content })),
  });
