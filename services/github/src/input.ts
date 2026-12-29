import { Failure, forbidden, invalid } from "./error.ts";
import { OUR_SITE_FILES } from "./site.ts";

// Checks everything a browser sends before any of it reaches GitHub.

/** Fits a video of 10 MB as Base64. An object has 128 MB of memory, and holds a few copies. */
const MAX_BODY = 20 * 1024 * 1024;
const MAX_FILES = 500;
const MAX_SITE_FILES = 2000;
const MAX_BLOBS = 50;
/** Each needs a request of its own, and a call may make 50. */
const MAX_SITE_BINARIES = 30;

export interface File {
  path: string;
  content: string;
  /** `content` is Base64, for files that are not text. */
  base64: boolean;
}
export interface Commit {
  branch: string;
  /** The commit the author's changes are based on. */
  expectedHead: string;
  message: string;
  files: File[];
  deletions: string[];
}
export interface Website {
  /** The commit of the website the author was shown, or `null` if there was none. */
  expectedHead: string | null;
  files: File[];
  /** Files that GitHub has already: from the website before it, or sent ahead. */
  kept: { path: string; id: string }[];
}

type Read<T> = (value: unknown) => T;
const shape = (what: string) => new Failure(422, "invalid", `the request is not valid: ${what}`);
const text: Read<string> = (value) => {
  if (typeof value !== "string") throw shape("a text is missing");
  return value;
};
const flag: Read<boolean> = (value = false) => {
  if (typeof value !== "boolean") throw shape("a switch is neither on nor off");
  return value;
};
const list = <T>(read: Read<T>): Read<T[]> => (value) => {
  if (!Array.isArray(value)) throw shape("a list is missing");
  return value.map(read);
};
const optional = <T>(read: Read<T[]>): Read<T[]> => (value) => (value === undefined ? [] : read(value));
/** Unknown fields are refused, because ignoring one could do something else than was asked. */
const object = <T extends object>(fields: { [K in keyof T]: Read<T[K]> }): Read<T> => (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw shape("an object is missing");
  const unknown = Object.keys(value).find((key) => !Object.hasOwn(fields, key));
  if (unknown !== undefined) throw shape("it has an unknown field");
  const read = Object.entries<Read<unknown>>(fields).map(([key, read]) => [
    key,
    read(Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined),
  ]);
  return Object.fromEntries(read) as T;
};

const file = object<File>({ path: text, content: text, base64: flag });
const commit = object<Commit>({
  branch: text,
  expectedHead: text,
  message: text,
  files: optional(list(file)),
  deletions: optional(list(text)),
});
const website = object<Website>({
  expectedHead: (value) => (value === null || value === undefined ? null : text(value)),
  files: list(file),
  kept: optional(list(object({ path: text, id: text }))),
});

async function readBody<T>(request: Request, read: Read<T>): Promise<T> {
  const length = request.headers.get("Content-Length");
  if (length === null || Number(length) > MAX_BODY) {
    // Browsers see a broken connection instead of the answer if nobody takes what they send.
    await request.body?.pipeTo(new WritableStream()).catch(() => {});
    throw new Failure(413, "tooLarge", "that is too much at once");
  }
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw invalid("the request is not valid JSON");
  }
  return read(value);
}

export async function readBlobs(request: Request): Promise<string[]> {
  const { blobs } = await readBody(request, object<{ blobs: string[] }>({ blobs: list(text) }));
  if (blobs.length === 0 || blobs.length > MAX_BLOBS) throw invalid(`ask for 1 to ${MAX_BLOBS} files at a time`);
  blobs.forEach(checkOid);
  return blobs;
}

/** One large file, sent before the website that names it in `kept`. */
export async function readBlob(request: Request): Promise<string> {
  const { content } = await readBody(request, object<{ content: string }>({ content: text }));
  if (!isBase64(content)) throw invalid("the file is not Base64");
  return content;
}

/** What an app shows to get the sign-in that a browser made for it. */
export async function readClaim(request: Request): Promise<{ code: string; verifier: string }> {
  return readBody(request, object<{ code: string; verifier: string }>({ code: text, verifier: text }));
}

export async function readCommit(request: Request): Promise<Commit> {
  const body = await readBody(request, commit);
  const { branch, expectedHead, message, files, deletions } = body;
  checkBranch(branch);
  checkOid(expectedHead);
  if (!message.trim() || message.length > 200) throw invalid("the message must have 1 to 200 characters");
  const count = files.length + deletions.length;
  if (count === 0 || count > MAX_FILES) throw invalid(`a commit must change 1 to ${MAX_FILES} files`);
  files.forEach(checkFile);
  deletions.forEach(checkPath);
  checkOnce([...files.map(({ path }) => path), ...deletions], []);
  return body;
}

export async function readWebsite(request: Request): Promise<Website> {
  const body = await readBody(request, website);
  const { expectedHead, files, kept } = body;
  if (expectedHead !== null) checkOid(expectedHead);
  if (files.length === 0 || files.length + kept.length > MAX_SITE_FILES) {
    throw invalid(`a website must have 1 to ${MAX_SITE_FILES} files`);
  }
  files.forEach(checkFile);
  if (files.filter(({ base64 }) => base64).length > MAX_SITE_BINARIES) {
    throw invalid(`send more than ${MAX_SITE_BINARIES} pictures ahead of the website`);
  }
  for (const { path, id } of kept) {
    checkPath(path);
    checkOid(id);
  }
  checkOnce([...files, ...kept].map(({ path }) => path), OUR_SITE_FILES);
  return body;
}

function checkOnce(paths: string[], reserved: string[]) {
  const seen = new Set(reserved);
  for (const path of paths) {
    if (seen.has(path)) throw invalid(`${JSON.stringify(path)} is reserved or listed twice`);
    seen.add(path);
  }
}

function checkFile({ path, content, base64 }: File) {
  checkPath(path);
  if (base64 && !isBase64(content)) throw invalid(`${JSON.stringify(path)} is not Base64`);
}

/** Looks for a wrong character instead of matching the whole, which is slow for a long text. */
const isBase64 = (content: string) =>
  content.length % 4 === 0 &&
  !/[^A-Za-z0-9+/]/.test(content.slice(0, -2)) &&
  /^([A-Za-z0-9+/]{2}|[A-Za-z0-9+/]=|==)?$/.test(content.slice(-2));

/** The ID of a page, or of a document that is edited together. */
export function checkId(id: string) {
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(id)) throw invalid("that is not an ID");
}

/** A full Git object ID. */
export function checkOid(id: string) {
  if (!/^[0-9a-f]{40}$/i.test(id)) throw invalid("that is not a full commit or file ID");
}

export function checkRepository(owner: string, name: string) {
  if (!/^[\w-]{1,100}$/.test(owner) || !/^[\w.-]{1,100}$/.test(name) || name === "." || name === "..") {
    throw invalid("that is not a repository name");
  }
}

/** Git's rules for branch names, slightly stricter. */
export function checkBranch(branch: string) {
  const isBad =
    branch.length > 200 ||
    /^-|\.\.|@\{|[\p{Cc}\s~^:?*[\\]/u.test(branch) ||
    branch.split("/").some((part) => /^$|^\.|\.$|\.lock$/.test(part));
  if (isBad) throw invalid("that is not a branch name");
}

function checkPath(path: string) {
  const parts = path.split("/");
  if (path.length > 500 || /[\p{Cc}\\]/u.test(path) || parts.some((part) => /^(|\.|\.\.|\.git)$/i.test(part))) {
    throw invalid(`${JSON.stringify(path)} is not a path inside the repository`);
  }
  // Workflows run code with access to the repository. Adding one needs its own review step.
  if (parts[0]!.toLowerCase() === ".github") throw forbidden("files in .github cannot be changed here");
}
