import {
  CONFIG_FILE,
  editProject,
  importNotes,
  newProject,
  parsePage,
  toCanonicalJson,
  type Change,
  type Edit,
  type Files,
  type Folders,
  type Import,
} from "@hypomnema/core";
import { openDB, type DBSchema, type IDBPTransaction } from "idb";
import type { Link } from "./github";
import { newId } from "./ids";
import { applyChanges, diff } from "./sync";

export interface StoredFile {
  workspace: string;
  path: string;
  /** Canonical source text, or the author's own text if we do not know the file. */
  source: string;
  /** Goes up with every save, so a stale tab cannot overwrite newer work. */
  revision: number;
  /** When, in milliseconds. Missing in files from before this was stored. */
  saved?: number;
}

/** What a page was before it was changed or deleted. */
interface Version {
  workspace: string;
  /** The page's ID, which stays the same when it moves. Its path if it is damaged. */
  page: string;
  title: string;
  source: string;
  /** When this source was saved. */
  saved: number;
  /** When it was replaced or deleted. */
  kept: number;
  deleted: boolean;
}
export type OldVersion = Version & { key: number };

/** While someone keeps writing, there is one version for each such time. */
const VERSION_EVERY = 10 * 60 * 1000;
const MAX_VERSIONS = 50;

/** `id` is only for this browser: the same project may be opened twice. */
export interface Workspace {
  id: string;
  /** The GitHub repository it is saved to. */
  link?: Link;
}

interface Schema extends DBSchema {
  /** Only used by the first version of the studio, which had no workspaces. */
  pages: { key: string; value: { id: string; title: string; source: string; revision: number } };
  workspaces: { key: string; value: Workspace };
  files: { key: [string, string]; value: StoredFile };
  versions: { key: number; value: Version; indexes: { page: [string, string, number] } };
}

const STORES = ["pages", "workspaces", "files", "versions"] as const;
type Write = IDBPTransaction<Schema, typeof STORES, "readwrite">;

const STANDARD: Folders = { content: "content", simulations: "simulations", assets: "assets" };

const db = openDB<Schema>("hypomnema", 3, {
  upgrade(database, from) {
    if (from < 1) database.createObjectStore("pages", { keyPath: "id" });
    if (from < 2) {
      database.createObjectStore("workspaces", { keyPath: "id" });
      database.createObjectStore("files", { keyPath: ["workspace", "path"] });
    }
    const versions = database.createObjectStore("versions", { autoIncrement: true });
    versions.createIndex("page", ["workspace", "page", "kept"]);
  },
  blocked: () => alert("Close the other Hypomnema tabs to finish updating."),
  // Lets a newer version in another tab update; saving here then fails with a message.
  blocking: (_current, _next, event) => (event.target as IDBDatabase).close(),
});

export class StaleFileError extends Error {
  constructor() {
    super("this page was changed in another tab. Export your version, then reload.");
  }
}

export class StorageFullError extends Error {
  constructor() {
    super(
      "this device has no space left. Keep this tab open, make space, then change something to save again.",
    );
  }
}

const inside = (workspace: string) => IDBKeyRange.bound([workspace], [workspace, []]);

/** Runs `action` so that either all of its changes are stored or none are. */
async function write<T>(action: (tx: Write) => Promise<T>): Promise<T> {
  const tx = (await db).transaction(STORES, "readwrite", { durability: "strict" });
  try {
    const result = await action(tx);
    await tx.done;
    return result;
  } catch (error) {
    // Otherwise the abort below would also be reported as an unhandled error.
    tx.done.catch(() => {});
    try {
      tx.abort();
    } catch {
      // The browser has already ended it, for example because the disk is full.
    }
    const cause = error instanceof DOMException && error.name === "AbortError" ? tx.error : error;
    if (cause instanceof DOMException && cause.name === "QuotaExceededError") throw new StorageFullError();
    throw error;
  }
}

const toFiles = (stored: StoredFile[]): Files =>
  Object.fromEntries(stored.map(({ path, source }) => [path, source]));

/** `keepAll`: every replaced page becomes a version, however recent the last one is. */
async function store(tx: Write, workspace: string, changes: Change[], keepAll = false) {
  const files = tx.objectStore("files");
  // A page that is also written somewhere has only moved.
  const written = new Set(
    changes.map(({ path, source }) => (source === null ? undefined : describe(path, source).page)),
  );
  for (const { path, source } of changes) {
    const old = await files.get([workspace, path]);
    if (source === null) {
      if (old && !written.has(describe(path, old.source).page)) await keep(tx, old, "deleted");
      await files.delete([workspace, path]);
    } else {
      if (old && old.source !== source) await keep(tx, old, keepAll ? "always" : "sometimes");
      const revision = (old?.revision ?? 0) + 1;
      await files.put({ workspace, path, source, revision, saved: Date.now() });
    }
  }
}

function describe(path: string, source: string): { page: string; title: string } {
  if (!path.endsWith(".page.json")) return { page: path, title: path };
  try {
    const { id, title } = parsePage(source);
    return { page: id, title };
  } catch {
    return { page: path, title: path };
  }
}

const versionsOf = (workspace: string, page: string) =>
  IDBKeyRange.bound([workspace, page], [workspace, page, []]);

/** Keeps `old`, which is about to be replaced or deleted. */
async function keep(tx: Write, old: StoredFile, how: "sometimes" | "always" | "deleted") {
  const { workspace, path, source } = old;
  if (!path.endsWith(".page.json")) return;
  const now = Date.now();
  const { page, title } = describe(path, source);
  const versions = tx.objectStore("versions");
  const range = versionsOf(workspace, page);
  const last = (await versions.index("page").openCursor(range, "prev"))?.value;
  if (how === "sometimes" && last && now - last.kept < VERSION_EVERY) return;
  if (how !== "deleted" && last?.source === source) return;
  const saved = old.saved ?? now;
  await versions.add({ workspace, page, title, source, saved, kept: now, deleted: how === "deleted" });
  const keys = await versions.index("page").getAllKeys(range);
  for (const key of keys.slice(0, -MAX_VERSIONS)) await versions.delete(key);
}

async function readVersions(range: IDBKeyRange): Promise<OldVersion[]> {
  const index = (await db).transaction("versions").store.index("page");
  const found: OldVersion[] = [];
  for await (const { primaryKey, value } of index.iterate(range, "prev")) {
    found.push({ ...value, key: primaryKey });
  }
  return found;
}

/** Newest first. */
export const listVersions = (workspace: string, page: string) =>
  readVersions(versionsOf(workspace, page));

/** Pages that were deleted and are still gone, the last one first. */
export async function listDeleted(workspace: string): Promise<OldVersion[]> {
  const files = await readFiles(workspace);
  const seen = new Set(Object.entries(files).map(([path, source]) => describe(path, source).page));
  const deleted = (await readVersions(inside(workspace))).filter((version) => {
    if (!version.deleted || seen.has(version.page)) return false;
    seen.add(version.page);
    return true;
  });
  return deleted.sort((a, b) => b.kept - a.kept);
}

/** Brings back title and content. The address and who can see the page stay as they are now. */
export const restoreVersion = (workspace: string, path: string, version: OldVersion) =>
  write(async (tx) => {
    const current = await tx.objectStore("files").get([workspace, path]);
    if (!current) throw new Error("this page was moved or deleted in another tab.");
    const { visibility, slug } = JSON.parse(current.source) as Record<string, unknown>;
    const restored = { ...(JSON.parse(version.source) as object), visibility, slug };
    const source = toCanonicalJson(JSON.stringify(restored));
    await store(tx, workspace, [{ path, source }], true);
  });

/** Adds a deleted page at the top level, private. Returns its ID. */
export const restoreDeleted = (workspace: string, version: OldVersion) =>
  write(async (tx) => {
    const files = toFiles(await tx.objectStore("files").getAll(inside(workspace)));
    let changes: Change[];
    if (version.page.endsWith(".page.json")) {
      // Damaged, so it goes back unread to where it was.
      if (version.page in files) throw new Error("there is another page in its place now.");
      changes = [{ path: version.page, source: version.source }];
    } else {
      const page = { ...(JSON.parse(version.source) as object), visibility: "private" };
      const source = toCanonicalJson(JSON.stringify(page));
      changes = editProject(files, { type: "addPage", source, parent: null });
    }
    await store(tx, workspace, changes);
    return version.page;
  });

export const clearHistory = (workspace: string) => write((tx) => deleteVersions(tx, workspace));

async function deleteVersions(tx: Write, workspace: string) {
  const versions = tx.objectStore("versions");
  for (const key of await versions.index("page").getAllKeys(inside(workspace))) await versions.delete(key);
}

/** Makes sure there is a workspace, and moves pages from before workspaces existed into it. */
export function prepare(): Promise<void> {
  return write(async (tx) => {
    if ((await tx.objectStore("workspaces").count()) > 0) return;
    const pages = await tx.objectStore("pages").getAll();
    const id = newId("w");
    const changes = newProject(id, "My workspace", STANDARD);
    let files = applyChanges({}, changes);
    for (const { source } of pages) {
      let added: Change[];
      try {
        added = editProject(files, { type: "addPage", source, parent: null });
      } catch {
        // Keep what cannot be read as it is; the studio shows it as damaged.
        const path = `${STANDARD.content}/${newId("p")}.page.json`;
        added = [{ path, source }];
      }
      files = applyChanges(files, added);
    }
    const all = Object.entries(files).map(([path, source]) => ({ path, source }));
    await tx.objectStore("workspaces").put({ id });
    await store(tx, id, all);
    await tx.objectStore("pages").clear();
  });
}

/** All workspaces with the title from their config file. */
export async function listWorkspaces(): Promise<(Workspace & { title: string })[]> {
  const database = await db;
  const workspaces = await database.getAll("workspaces");
  return Promise.all(
    workspaces.map(async (workspace) => {
      const config = await database.get("files", [workspace.id, CONFIG_FILE]);
      return { ...workspace, title: titleOf(config?.source) };
    }),
  );
}

function titleOf(config = "") {
  try {
    const { title } = JSON.parse(config) as { title?: unknown };
    if (typeof title === "string" && title) return title;
  } catch {
    // Shown under the name below, so that it can still be opened and exported.
  }
  return "Damaged workspace";
}

export async function createWorkspace(
  title: string,
  folders = STANDARD,
  link?: Link,
  /** Adds the first pages. */
  fill = async (files: Files) => files,
): Promise<string> {
  const id = newId("w");
  const changes = diff({}, await fill(applyChanges({}, newProject(id, title, folders))));
  await write(async (tx) => {
    await tx.objectStore("workspaces").put({ id, ...(link && { link }) });
    await store(tx, id, changes);
  });
  return id;
}

export const deleteWorkspace = (id: string) =>
  write(async (tx) => {
    await tx.objectStore("workspaces").delete(id);
    await tx.objectStore("files").delete(inside(id));
    await deleteVersions(tx, id);
  });

export const readFiles = async (workspace: string) =>
  toFiles(await (await db).getAll("files", inside(workspace)));

export const getFile = async (workspace: string, path: string) =>
  (await db).get("files", [workspace, path]);

/** Changes the structure, always starting from what is stored now rather than what is shown. */
export const editWorkspace = (workspace: string, edit: Edit) =>
  write(async (tx) => {
    const files = toFiles(await tx.objectStore("files").getAll(inside(workspace)));
    await store(tx, workspace, editProject(files, edit));
  });

/** Stores a picture under a free name in `folder`, and returns that name. */
export const addImage = (workspace: string, folder: string, name: string, source: string) =>
  write(async (tx) => {
    const taken = new Set<string>();
    for (const file of await tx.objectStore("files").getAllKeys(inside(workspace))) {
      taken.add(file[1].toLowerCase());
    }
    const link = (await tx.objectStore("workspaces").get(workspace))?.link;
    for (const path of link?.skipped ?? []) taken.add(path.toLowerCase());
    const dot = name.lastIndexOf(".");
    let free = name;
    for (let i = 2; taken.has(`${folder}/${free}`.toLowerCase()); i++) {
      free = `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
    }
    await store(tx, workspace, [{ path: `${folder}/${free}`, source }]);
    return free;
  });

/** Stores a picture or video of a page that is edited together, unless it is here already. */
export const putFile = (workspace: string, path: string, source: string) =>
  write(async (tx) => {
    if (!(await tx.objectStore("files").getKey([workspace, path]))) await store(tx, workspace, [{ path, source }]);
  });

/** Adds a lesson made from a Markdown file on this device. */
export const addNote = (workspace: string, name: string, text: string): Promise<Import> =>
  write(async (tx) => {
    const files = toFiles(await tx.objectStore("files").getAll(inside(workspace)));
    const seed = newId("n");
    const notes = { texts: { [name]: text }, paths: [name], baseUrl: null, seed };
    const added = importNotes(files, notes);
    await store(tx, workspace, added.changes);
    return added;
  });

/** Saves an existing file if `expected` is still its revision; returns the new revision. */
export const saveFile = (
  workspace: string,
  path: string,
  source: string,
  expected: number,
  keepOld = false,
) =>
  write(async (tx) => {
    const files = tx.objectStore("files");
    const current = await files.get([workspace, path]);
    if (current?.revision !== expected) throw new StaleFileError();
    await store(tx, workspace, [{ path, source }], keepOld);
    return expected + 1;
  });

export const getLink = async (workspace: string) =>
  (await (await db).get("workspaces", workspace))?.link;

export const setLink = (workspace: string, link: Link) =>
  write(async (tx) => {
    // Not brought back if it was deleted in another tab.
    if (await tx.objectStore("workspaces").get(workspace)) {
      await tx.objectStore("workspaces").put({ id: workspace, link });
    }
  });

/** Takes over changes from GitHub, if the workspace is still as it was when compared. */
export const applyRemote = (workspace: string, compared: Files, changes: Change[], link: Link) =>
  write(async (tx) => {
    const files = toFiles(await tx.objectStore("files").getAll(inside(workspace)));
    if (diff(compared, files).length > 0) {
      throw new Error("the workspace was changed in another tab. Please start again.");
    }
    await store(tx, workspace, changes, true);
    await tx.objectStore("workspaces").put({ id: workspace, link });
  });

/** Creates a workspace from a project on GitHub. */
export async function openRemote(link: Link): Promise<string> {
  const id = newId("w");
  await write(async (tx) => {
    await tx.objectStore("workspaces").put({ id, link });
    await store(tx, id, diff({}, link.base));
  });
  return id;
}

/** Creates a workspace from a backup, beside those that are already here. */
export async function openBackup(files: Files): Promise<string> {
  const id = newId("w");
  await write(async (tx) => {
    await tx.objectStore("workspaces").put({ id });
    await store(tx, id, diff({}, files));
  });
  return id;
}
