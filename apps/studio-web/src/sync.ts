import type { Change, Files } from "@hypomnema/core";

/** The changes that turn `from` into `to`. */
export function diff(from: Files, to: Files): Change[] {
  const paths = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort();
  return paths
    .filter((path) => from[path] !== to[path])
    .map((path) => ({ path, source: to[path] ?? null }));
}

export interface Merge {
  /** Changes from GitHub to files that were not changed here. */
  incoming: Change[];
  /** Files changed in both places, with GitHub's version. */
  conflicts: Change[];
}

/** Compares both sides with `base`, the last version they agreed on. */
export function merge(base: Files, mine: Files, theirs: Files): Merge {
  const result: Merge = { incoming: [], conflicts: [] };
  for (const change of diff(mine, theirs)) {
    const { path } = change;
    if (mine[path] === base[path]) result.incoming.push(change);
    else if (theirs[path] !== base[path]) result.conflicts.push(change);
  }
  return result;
}
