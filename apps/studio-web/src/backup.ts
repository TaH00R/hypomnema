import { CONFIG_FILE, isBinary, loadProject, type Files } from "@hypomnema/core";
import { unzipSync, zipSync } from "fflate";
import { toBase64, toBytes } from "./bytes";
import { isInside } from "./github";

const MAX_FILES = 20_000;
const MAX_BYTES = 200 * 1024 * 1024;

/** A ZIP with all files in their folders. */
export const pack = (files: Files) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, source]) => [path, toBytes(path, source)])));

/** Reads a backup. `ignored` lists what is not part of a workspace, such as system files. */
export function unpackBackup(zip: Uint8Array): { files: Files; ignored: string[] } {
  let count = 0;
  let size = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      // Before unpacking, because a small file can hold a huge one.
      filter: ({ name, originalSize }) => {
        if (++count > MAX_FILES || (size += originalSize) > MAX_BYTES) throw new TooLarge();
        return !name.endsWith("/");
      },
    });
  } catch (error) {
    if (error instanceof TooLarge) throw error;
    throw new Error("this is not a backup, or it is damaged");
  }
  const read = (path: string) => {
    if (isBinary(path)) return toBase64(entries[path]!);
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(entries[path]);
    } catch {
      throw new Error(`${path} in this backup is damaged`);
    }
  };
  if (!Object.hasOwn(entries, CONFIG_FILE)) throw new Error("this file is not a backup of a workspace");
  const config = read(CONFIG_FILE);
  // Rust checks the folders. This also refuses a backup from a newer version.
  const { layout } = loadProject({ [CONFIG_FILE]: config });
  const paths = Object.keys(entries).filter((path) => path !== CONFIG_FILE);
  const ours = paths.filter((path) => isInside(layout, path));
  const files = Object.fromEntries([[CONFIG_FILE, config], ...ours.map((path) => [path, read(path)])]);
  return { files, ignored: paths.filter((path) => !isInside(layout, path)) };
}

class TooLarge extends Error {
  constructor() {
    super("this backup is too large");
  }
}
