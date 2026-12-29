import type { Problem } from "@hypomnema/core";

interface Props {
  notes: string[];
  chosen: ReadonlySet<string>;
  onChange: (chosen: ReadonlySet<string>) => void;
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** The notes of a repository by folder, to choose which become lessons. */
export function NoteChoice({ notes, chosen, onChange }: Props) {
  const folders = [...new Set(notes.map(folderOf))].sort();
  const set = (paths: string[], wanted: boolean) => {
    const next = new Set(chosen);
    for (const path of paths) wanted ? next.add(path) : next.delete(path);
    onChange(next);
  };
  return (
    <fieldset className="notes" tabIndex={0}>
      <legend>
        Notes to turn into lessons ({chosen.size} of {notes.length})
      </legend>
      {folders.map((folder) => {
        const inside = notes.filter((path) => folderOf(path) === folder);
        const on = inside.filter((path) => chosen.has(path)).length;
        return (
          <div key={folder}>
            <label>
              <input
                type="checkbox"
                checked={on === inside.length}
                ref={(box) => {
                  if (box) box.indeterminate = on > 0 && on < inside.length;
                }}
                onChange={({ target }) => set(inside, target.checked)}
              />
              <strong>{folder || "Outside any folder"}</strong>
            </label>
            {inside.map((path) => (
              <label key={path}>
                <input
                  type="checkbox"
                  checked={chosen.has(path)}
                  onChange={({ target }) => set([path], target.checked)}
                />
                {path.slice(folder.length)}
              </label>
            ))}
          </div>
        );
      })}
    </fieldset>
  );
}

/** What could not be taken over exactly, by note. */
export function ProblemList({ problems }: { problems: Problem[] }) {
  const notes = [...new Set(problems.map(({ note }) => note))];
  return (
    <ul className="changes" tabIndex={0}>
      {notes.map((note) => (
        <li key={note}>
          <strong>{note}</strong>
          <ul>
            {problems
              .filter((problem) => problem.note === note)
              .map(({ message }) => (
                <li key={message}>{message}</li>
              ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
