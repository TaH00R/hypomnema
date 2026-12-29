import {
  CONFIG_FILE,
  editProject,
  newProject,
  type Change,
  type Edit,
  type Files,
  type Folders,
} from "@hypomnema/core";
import { openDB, type DBSchema, type IDBPTransaction } from "idb";
import type { Link } from "./github";
import { newId } from "./ids";
import { diff } from "./sync";

export interface StoredFile {
  workspace: string;
  path: string;
  /** Canonical source text, or the author's own text if we do not know the file. */
  source: string;
  /** Goes up with every save, so a stale tab cannot overwrite newer work. */
  revision: number;
}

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
}

const STORES = ["pages", "workspaces", "files"] as const;
type Write = IDBPTransaction<Schema, typeof STORES, "readwrite">;

const STANDARD: Folders = { content: "content", simulations: "simulations", assets: "assets" };

const db = openDB<Schema>("hypomnema", 2, {
  upgrade(database, from) {
    if (from < 1) database.createObjectStore("pages", { keyPath: "id" });
    database.createObjectStore("workspaces", { keyPath: "id" });
    database.createObjectStore("files", { keyPath: ["workspace", "path"] });
  },
  blocked: () => alert("Close the other HYPOMNEMA tabs to finish updating."),
  // Lets a newer version in another tab update; saving here then fails with a message.
  blocking: (_current, _next, event) => (event.target as IDBDatabase).close(),
});

export class StaleFileError extends Error {
  constructor() {
    super("this page was changed in another tab. Export your version, then reload.");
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
    throw error;
  }
}

const toFiles = (stored: StoredFile[]): Files =>
  Object.fromEntries(stored.map(({ path, source }) => [path, source]));

async function store(tx: Write, workspace: string, changes: Change[]) {
  const files = tx.objectStore("files");
  for (const { path, source } of changes) {
    if (source === null) {
      await files.delete([workspace, path]);
    } else {
      const revision = ((await files.get([workspace, path]))?.revision ?? 0) + 1;
      await files.put({ workspace, path, source, revision });
    }
  }
}

function applyTo(files: Files, changes: Change[]) {
  for (const { path, source } of changes) {
    if (source === null) delete files[path];
    else files[path] = source;
  }
}

/** Makes sure there is a workspace, and moves pages from before workspaces existed into it. */
export function prepare(): Promise<void> {
  return write(async (tx) => {
    if ((await tx.objectStore("workspaces").count()) > 0) return;
    const pages = await tx.objectStore("pages").getAll();
    const id = newId("w");
    const changes = newProject(id, "My workspace", STANDARD);
    const files: Files = {};
    applyTo(files, changes);
    for (const { source } of pages) {
      let added: Change[];
      try {
        added = editProject(files, { type: "addPage", source, parent: null });
      } catch {
        // Keep what cannot be read as it is; the studio shows it as damaged.
        const path = `${STANDARD.content}/${newId("p")}.page.json`;
        added = [{ path, source }];
      }
      applyTo(files, added);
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
): Promise<string> {
  const id = newId("w");
  const changes = newProject(id, title, folders);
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

/** Saves an existing file if `expected` is still its revision; returns the new revision. */
export const saveFile = (workspace: string, path: string, source: string, expected: number) =>
  write(async (tx) => {
    const files = tx.objectStore("files");
    const current = await files.get([workspace, path]);
    if (current?.revision !== expected) throw new StaleFileError();
    await files.put({ ...current, source, revision: expected + 1 });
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
    await store(tx, workspace, changes);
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
