import { importNotes, type Files, type Problem } from "@hypomnema/core";
import { readEntries, type Entry, type Place } from "./github";
import { newId } from "./ids";
import { hasProgram } from "./images";
import { applyChanges } from "./sync";

/** Adds lessons made from notes in a repository. Only reads there. */
export async function addNotes(
  files: Files,
  place: Place,
  tree: Entry[],
  chosen: ReadonlySet<string>,
): Promise<{ files: Files; problems: Problem[] }> {
  const texts = await readEntries(place, tree.filter(({ path }) => chosen.has(path)));
  const problems: Problem[] = [...chosen]
    .filter((path) => !(path in texts))
    .map((note) => ({ note, message: "This note is too large or not text, so it was left out" }));
  const branch = place.branch.split("/").map(encodeURIComponent).join("/");
  const added = importNotes(files, {
    texts,
    paths: tree.map(({ path }) => path),
    baseUrl: `https://github.com/${place.owner}/${place.name}/blob/${branch}/`,
    seed: newId("n"),
  });
  const wanted = new Set(added.pictures.map(({ from }) => from));
  const pictures = await readEntries(place, tree.filter(({ path }) => wanted.has(path)));
  const result = applyChanges(files, added.changes);
  for (const { from, to } of added.pictures) {
    const source = pictures[from];
    if (source === undefined) {
      problems.push({ note: from, message: "This picture is too large, so it was left out" });
    } else if (from.toLowerCase().endsWith(".svg") && hasProgram(source)) {
      problems.push({ note: from, message: "This picture contains a program, so it was left out" });
    } else {
      result[to] = source;
    }
  }
  return { files: result, problems: [...problems, ...added.problems] };
}
