import { CONFIG_FILE, isBinary, loadProject, type Change, type Files, type Folders } from "@hypomnema/core";

import { toBase64, toBytes } from "./bytes";
import { forgetSecret, isNative, readSecret } from "./native";

// The browser never sees a GitHub token; `services/github` holds it (D13).

/** Address of the GitHub service, or "" if this build has none. */
export const brokerUrl = __BROKER_URL__ === "." ? location.origin : __BROKER_URL__;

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
  /** Other files in the project's folders, such as videos. They are left alone. */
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

async function request(path: string, body?: unknown): Promise<Response> {
  const secret = isNative ? readSecret() : undefined;
  if (isNative && !secret) throw new GitHubError("signedOut", "connect to GitHub first");
  const headers = {
    ...(body !== undefined && { "Content-Type": "application/json" }),
    ...(secret && { Authorization: `Bearer ${secret}` }),
  };
  let response: Response;
  try {
    response = await fetch(brokerUrl + path, {
      credentials: isNative ? "omit" : "include",
      headers,
      ...(body !== undefined && {
        method: "POST",
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new GitHubError("offline", "the GitHub connection service cannot be reached");
  }
  if (response.status === 413) {
    throw new GitHubError("tooLarge", "these changes are too large to save at once");
  }
  if (response.ok) return response;
  if (isNative && response.status === 401) forgetSecret();
  const { code, message } = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  throw new GitHubError(
    typeof code === "string" ? code : "unknown",
    typeof message === "string" ? message : `the connection service answered ${response.status}`,
  );
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await request(path, body);
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

const at = ({ owner, name }: Omit<Place, "branch">) =>
  `/api/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

export const listRepositories = () => call<Repository[]>("/api/repositories");
export async function signOut(): Promise<void> {
  await call<void>("/logout", {});
  if (isNative) forgetSecret();
}

export const readHead = (place: Place) =>
  call<{ head: string; private: boolean }>(
    `${at(place)}/head?branch=${encodeURIComponent(place.branch)}`,
  );

const livePath = (place: Place, room: string, lineage: string) =>
  `${at(place)}/live?${new URLSearchParams({ branch: place.branch, page: room, lineage })}`;

/** Connects to where people who edit a page together meet. */
export function openLive(place: Place, room: string, lineage: string): WebSocket {
  const secret = isNative && readSecret();
  // Browsers let a page send nothing else along.
  const protocols = secret ? ["hypomnema", secret] : [];
  return new WebSocket(brokerUrl.replace(/^http/, "ws") + livePath(place, room, lineage), protocols);
}

/** Fails with the reason if this person may not edit together. */
export const checkLive = (place: Place, room: string, lineage: string) =>
  call<void>(livePath(place, room, lineage));

export interface Entry {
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

/** Git's own ID for a file. */
export async function gitId(path: string, source: string): Promise<string> {
  const content = toBytes(path, source);
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const all = new Uint8Array(header.length + content.length);
  all.set(header);
  all.set(content, header.length);
  const digest = await crypto.subtle.digest("SHA-1", all);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const MAX_FILE = 1024 * 1024;
const MAX_PICTURE = 20 * MAX_FILE;
const PICTURES_AT_ONCE = 6;
const MAX_BATCH = 2 * MAX_FILE;
const MAX_BATCH_FILES = 50;

/** Reads `entries`; leaves out those that are neither text nor pictures, or did not arrive exactly. */
export async function readEntries(place: Place, entries: Entry[], known: Files = {}): Promise<Files> {
  const files: Files = {};
  const batches: Entry[][] = [];
  const pictures: Entry[] = [];
  let size = Infinity;
  for (const entry of entries) {
    const text = known[entry.path];
    if (text !== undefined && (await gitId(entry.path, text)) === entry.id) {
      files[entry.path] = text;
      continue;
    }
    if (isBinary(entry.path)) {
      if (entry.size <= MAX_PICTURE) pictures.push(entry);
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
      if (typeof text === "string" && (await gitId(path, text)) === id) files[path] = text;
    }
  }
  const readPictures = async () => {
    for (let entry = pictures.pop(); entry; entry = pictures.pop()) {
      const { path, id } = entry;
      const response = await request(`${at(place)}/blob?id=${id}`);
      const content = toBase64(new Uint8Array(await response.arrayBuffer()));
      if ((await gitId(path, content)) === id) files[path] = content;
    }
  };
  await Promise.all(Array.from({ length: PICTURES_AT_ONCE }, readPictures));
  return files;
}

export const isInside = (folders: Folders, path: string) =>
  [folders.content, folders.simulations, folders.assets].some((f) => path.startsWith(`${f}/`));

/** Reads the project in a repository. `known` saves reading files again that have not changed. */
export async function readRemote(place: Place, head: string, known: Files = {}): Promise<Remote> {
  const tree = await listTree(place, head);
  const configEntry = tree.filter(({ path }) => path === CONFIG_FILE);
  const config = await readEntries(place, configEntry, known);
  if (!(CONFIG_FILE in config)) {
    throw new Error("this repository does not hold a Hypomnema project");
  }
  // Rust checks the folders, so a repository cannot make us read or write anywhere else.
  const { layout } = loadProject(config);
  const entries = tree.filter(({ path }) => isInside(layout, path));
  const base = { ...config, ...(await readEntries(place, entries, known)) };
  const skipped = entries.map(({ path }) => path).filter((path) => !(path in base));
  return { head, base, skipped };
}

export const commit = (
  place: Place,
  expectedHead: string,
  message: string,
  changes: Change[],
) =>
  call<{ head: string }>(`${at(place)}/commits`, {
    branch: place.branch,
    expectedHead,
    message,
    files: changes.flatMap(({ path, source }) => (source === null ? [] : [toFile(path, source)])),
    deletions: changes.filter(({ source }) => source === null).map(({ path }) => path),
  });

const toFile = (path: string, content: string) => ({
  path,
  content,
  ...(isBinary(path) && { base64: true }),
});

const MAX_COMMIT = 10 * 1024 * 1024;
const MAX_COMMIT_FILES = 400;
/** The service sends each of these to GitHub by itself, and may only make 50 requests at a time. */
const MAX_SITE_BINARIES = 30;

/** Splits changes that are too large for one commit. Pictures come before the pages with them. */
export function toCommits(changes: Change[]): Change[][] {
  const [pictures, others] = [true, false].map((wanted) =>
    changes.filter(({ path }) => /\.(svg|png|jpe?g|gif|webp|mp4|webm)$/i.test(path) === wanted),
  );
  const commits: Change[][] = [[]];
  let size = 0;
  for (const change of [...pictures!, ...others!]) {
    const length = change.source?.length ?? 0;
    const last = commits.at(-1)!;
    if (last.length > 0 && (size + length > MAX_COMMIT || last.length === MAX_COMMIT_FILES)) {
      commits.push([]);
      size = 0;
    }
    commits.at(-1)!.push(change);
    size += length;
  }
  return commits;
}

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

/** Makes `website` public in place of `site`. */
export async function publishSite(place: Repo, site: Site, website: Files) {
  const old = new Map(site.files.map(({ path, id }) => [path, id]));
  const files = [];
  const kept = [];
  let size = 0;
  let binaries = 0;
  for (const [path, content] of Object.entries(website)) {
    const id = isBinary(path) && (await gitId(path, content));
    if (id && old.get(path) === id) kept.push({ path, id });
    else if (id && (size + content.length > MAX_COMMIT || binaries === MAX_SITE_BINARIES)) {
      // Too much for one request. Readers see nothing of it before the website itself is sent.
      const sent = await call<{ id: string }>(`${at(place)}/blob`, { content });
      kept.push({ path, id: sent.id });
    } else {
      files.push(toFile(path, content));
      if (id) {
        size += content.length;
        binaries += 1;
      }
    }
  }
  const body = { expectedHead: site.head, files, kept };
  return call<{ head: string; pages: Pages }>(`${at(place)}/site`, body);
}
