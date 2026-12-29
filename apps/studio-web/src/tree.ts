import type { Item, Project } from "@hypomnema/core";

/** Every item with its depth, in reading order. */
export function flatten(items: Item[], depth = 0): { item: Item; depth: number }[] {
  return items.flatMap((item) => [{ item, depth }, ...flatten(item.children, depth + 1)]);
}

export const findItem = (project: Project, match: (item: Item) => boolean) =>
  flatten(project.children).find(({ item }) => match(item))?.item;

/** The folder of the chapter that holds `path`, or `null` at the top level. */
export function parentOf(project: Project, path: string): string | null {
  const folder = path.slice(0, path.lastIndexOf("/"));
  return folder === project.layout.content ? null : folder;
}
