import { openDB, type DBSchema } from "idb";

export interface StoredPage {
  id: string;
  title: string;
  /** Canonical source text. */
  source: string;
  /** Goes up with every save, so a stale tab cannot overwrite newer work. */
  revision: number;
}

interface Schema extends DBSchema {
  pages: { key: string; value: StoredPage };
}

const db = openDB<Schema>("hypomnema", 1, {
  upgrade: (database) => void database.createObjectStore("pages", { keyPath: "id" }),
});

export class StalePageError extends Error {
  constructor() {
    super("this page was changed in another tab. Export your version, then reload.");
  }
}

export const listPages = async () => (await db).getAll("pages");
export const getPage = async (id: string) => (await db).get("pages", id);

/** Saves if `expected` is still the stored revision (0 for a new page); returns the new one. */
export async function putPage(page: Omit<StoredPage, "revision">, expected: number) {
  const tx = (await db).transaction("pages", "readwrite", { durability: "strict" });
  const current = (await tx.store.get(page.id))?.revision ?? 0;
  if (current !== expected) {
    await tx.done;
    throw new StalePageError();
  }
  await tx.store.put({ ...page, revision: expected + 1 });
  await tx.done;
  return expected + 1;
}
