import {
  CONFIG_FILE,
  suggestLayout,
  type Change,
  type Files,
  type Folders,
  type Problem,
  type Suggestion,
} from "@hypomnema/core";
import { useEffect, useRef, useState } from "react";
import { errorText } from "./autosave";
import { Dialog } from "./dialogs";
import {
  brokerUrl,
  commit,
  GitHubError,
  toCommits,
  isInside,
  listRepositories,
  listTree,
  readHead,
  readRemote,
  signOut,
  type Entry,
  type Link,
  type Remote,
  type Repository,
} from "./github";
import { applyRemote, createWorkspace, editWorkspace, getLink, openRemote, readFiles, setLink } from "./store";
import { beginSignIn, finishSignIn, isNative, SIGNED_IN } from "./native";
import { NoteChoice, ProblemList } from "./NoteChoice";
import { addNotes } from "./notes";
import { applyChanges, diff, merge, type Merge } from "./sync";

type Step =
  | { at: "loading" }
  | { at: "signedOut" }
  | { at: "failed"; reason: string }
  | { at: "pick"; repositories: Repository[] }
  | { at: "folders"; link: Link; suggestion: Suggestion; tree: Entry[]; isPrivate: boolean }
  | { at: "imported"; name: string; count: number; problems: Problem[] }
  | { at: "merge"; link: Link; remote: Remote; mine: Files; merge: Merge }
  | { at: "review"; link: Link; mine: Files; changes: Change[]; isPrivate: boolean }
  | { at: "done"; text: string };

const TITLES: Record<Step["at"], string> = {
  loading: "Contacting GitHub…",
  signedOut: "Connect to GitHub",
  failed: "GitHub",
  pick: "GitHub",
  folders: "Choose folders",
  imported: "Your notes are lessons now",
  merge: "Get changes from GitHub",
  review: "Save to GitHub",
  done: "GitHub",
};

const ACTIONS: Partial<Record<Step["at"], string>> = {
  failed: "Try again",
  pick: "Continue",
  folders: "Continue",
  merge: "Get changes",
};

interface Props {
  /** The workspace to save, or `undefined` to open one from GitHub. */
  workspace: string | undefined;
  /** Called after the files of the workspace were changed. */
  onChanged: () => Promise<void>;
  onOpened: (workspace: string) => Promise<void>;
  onClose: () => void;
}

export function GitHubDialog({ workspace, onChanged, onOpened, onClose }: Props) {
  const [step, setStep] = useState<Step>({ at: "loading" });
  const [note, setNote] = useState<string>();
  const [chosen, setChosen] = useState<Repository>();
  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState("");
  const [folders, setFolders] = useState<Folders>();
  /** Notes to turn into lessons. */
  const [notes, setNotes] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("Update lessons");
  /** Conflicting files where the author prefers GitHub's version. */
  const [theirs, setTheirs] = useState<string[]>([]);

  const pick = async () => {
    const repositories = await listRepositories();
    // Never a guess among several: saving to the wrong one would be hard to notice.
    const only = repositories.length === 1 ? repositories[0] : undefined;
    setChosen(only);
    setBranch(only?.default_branch ?? "");
    setStep({ at: "pick", repositories });
  };

  /** Compares the workspace with GitHub and shows what to do next. */
  const compare = async (workspace: string, link: Link) => {
    const { head, private: isPrivate } = await readHead(link);
    const mine = await readFiles(workspace);
    if (head !== link.head) {
      const remote = await readRemote(link, head, link.base);
      const lost = remote.skipped.find((path) => path in link.base);
      if (lost) throw new Error(`${lost} on GitHub can no longer be read. Fix it there first`);
      const merged = merge(link.base, mine, remote.base);
      if (merged.incoming.length > 0 || merged.conflicts.length > 0) {
        setTheirs([]);
        return setStep({ at: "merge", link, remote, mine, merge: merged });
      }
      link = { ...link, ...remote };
      await setLink(workspace, link);
    }
    const changes = diff(link.base, mine);
    if (changes.length === 0) {
      return setStep({ at: "done", text: "Everything is saved on GitHub." });
    }
    const blocked = changes.find(({ path }) => link.skipped.includes(path));
    if (blocked) {
      throw new Error(`GitHub already has another file at ${blocked.path}. Rename one of them first`);
    }
    setStep({ at: "review", link, mine, changes, isPrivate });
  };

  const start = async () => {
    try {
      setStep({ at: "loading" });
      const link = workspace && (await getLink(workspace));
      if (workspace && link) await compare(workspace, link);
      else await pick();
    } catch (error) {
      if (error instanceof GitHubError && error.code === "signedOut") setStep({ at: "signedOut" });
      else setStep({ at: "failed", reason: errorText(error) });
    }
  };
  useEffect(() => void start(), []);

  /** Does what the current step's main button says. Resolves to `false` to stay open. */
  const next = async (): Promise<boolean> => {
    switch (step.at) {
      case "failed":
        await start();
        return false;
      case "pick": {
        const { owner, name } = chosen!;
        const place = { owner, name, branch: branch.trim() };
        const { head, private: isPrivate } = await readHead(place);
        const tree = await listTree(place, head);
        const paths = tree.map(({ path }) => path);
        if (!workspace && paths.includes(CONFIG_FILE)) {
          const remote = await readRemote(place, head);
          await onOpened(await openRemote({ ...place, ...remote }));
          return true;
        }
        const suggestion = suggestLayout(paths);
        if (suggestion.repository === "project") {
          throw new Error("this repository already holds a project. Use “Open from GitHub” instead");
        }
        const link = { ...place, head, base: {}, skipped: [] };
        const { content, simulations, assets } = suggestion.layout;
        setFolders({ content, simulations, assets });
        setNotes(new Set(suggestion.notes));
        setMessage("Add lessons");
        setStep({ at: "folders", link, suggestion, tree, isPrivate });
        return false;
      }
      case "folders": {
        if (!folders) return true;
        const taken = step.tree.map(({ path }) => path);
        const skipped = taken.filter((path) => isInside(folders, path));
        const link = { ...step.link, skipped };
        if (!workspace) {
          let problems: Problem[] = [];
          const fill = async (files: Files) => {
            if (notes.size === 0) return files;
            const added = await addNotes(files, link, step.tree, notes);
            problems = added.problems;
            return added.files;
          };
          await onOpened(await createWorkspace(link.name, folders, link, fill));
          if (notes.size === 0) return true;
          setStep({ at: "imported", name: link.name, count: notes.size, problems });
          return false;
        }
        await editWorkspace(workspace, { type: "setFolders", ...folders });
        await onChanged();
        const mine = await readFiles(workspace);
        const clash = taken.find((path) => path in mine);
        if (clash) throw new Error(`the repository already has a file at ${clash}. Choose another folder`);
        await setLink(workspace, link);
        setStep({ at: "review", link, mine, changes: diff({}, mine), isPrivate: step.isPrivate });
        return false;
      }
      case "merge": {
        if (!workspace) return true;
        const { link, remote, mine, merge } = step;
        const wanted = merge.conflicts.filter(({ path }) => theirs.includes(path));
        const updated = { ...link, ...remote };
        await applyRemote(workspace, mine, [...merge.incoming, ...wanted], updated);
        await onChanged();
        setNote(undefined);
        await compare(workspace, updated);
        return false;
      }
      case "review": {
        if (!workspace) return true;
        let { link } = step;
        try {
          for (const changes of toCommits(step.changes)) {
            const { head } = await commit(link, link.head, message, changes);
            link = { ...link, head, base: applyChanges(link.base, changes) };
            await setLink(workspace, link);
          }
        } catch (error) {
          if (!(error instanceof GitHubError) || error.code !== "stale") throw error;
          setNote("Someone saved to GitHub in the meantime. Nothing was overwritten.");
          await compare(workspace, link);
          return false;
        }
        setNote(undefined);
        setStep({ at: "done", text: "Saved to GitHub." });
        return false;
      }
      default:
        return true;
    }
  };

  const words = search.toLowerCase().split(/\s+/);
  const found =
    step.at === "pick"
      ? step.repositories.filter(({ owner, name }) =>
          words.every((word) => `${owner}/${name}`.toLowerCase().includes(word)),
        )
      : [];
  const nothingToPick = step.at === "pick" && step.repositories.length === 0;
  const isNew = step.at === "folders" && !workspace;
  const action = isNew
    ? notes.size > 0
      ? "Create lessons"
      : "Create workspace"
    : step.at === "review"
      ? "Save to GitHub"
      : ACTIONS[step.at];
  const title = isNew
    ? "Open as a workspace"
    : step.at === "pick"
      ? workspace
        ? "Save to GitHub: choose a repository"
        : "Open from GitHub: choose a repository"
      : TITLES[step.at];
  return (
    <Dialog
      title={title}
      {...(action && !nothingToPick && { action })}
      cancel={step.at === "done" || step.at === "imported" ? "Close" : "Cancel"}
      ready={step.at !== "pick" || (chosen !== undefined && found.includes(chosen))}
      onSubmit={next}
      onClose={onClose}
    >
      {note && <p role="status">{note}</p>}
      {step.at === "signedOut" && (
        <ConnectButton returnTo={workspace ? "saveToGitHub" : "openFromGitHub"} onConnected={start} />
      )}
      {step.at === "failed" && (
        <p role="alert" className="error">
          {step.reason}
        </p>
      )}
      {nothingToPick && (
        <p>Hypomnema has no access to any repository yet. Allow one in GitHub’s settings.</p>
      )}
      {step.at === "pick" && !nothingToPick && (
        <>
          {step.repositories.length > 8 && (
            <label>
              Search
              <input
                type="search"
                autoFocus
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                // Enter would press the main button.
                onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
              />
            </label>
          )}
          <fieldset className="choices">
            <legend>Repository</legend>
            {found.map((repository) => {
              const { owner, name, private: isPrivate } = repository;
              return (
                <label key={`${owner}/${name}`}>
                  <input
                    type="radio"
                    name="repository"
                    checked={repository === chosen}
                    onChange={() => {
                      setChosen(repository);
                      setBranch(repository.default_branch);
                    }}
                  />
                  <span>
                    {owner}/<strong>{name}</strong>
                  </span>
                  <span className="tag">{isPrivate ? "private" : "public"}</span>
                </label>
              );
            })}
            {found.length === 0 && <p className="hint">No repository matches “{search}”.</p>}
          </fieldset>
          <label>
            Branch
            <input required value={branch} onChange={(event) => setBranch(event.target.value)} />
          </label>
        </>
      )}
      {step.at === "folders" && folders && (
        <>
          {!step.isPrivate && <PublicWarning />}
          {isNew && (
            <p>
              {step.link.name} has no Hypomnema pages yet. This makes a new workspace that saves to it. To
              save pages you already have, cancel and use “Save to GitHub” in their workspace.
            </p>
          )}
          {isNew && allNotes(step.suggestion).length > 0 && (
            <>
              <NoteChoice notes={allNotes(step.suggestion)} chosen={notes} onChange={setNotes} />
              <p className="hint">
                Folders become chapters, and all lessons start private. The notes themselves stay as they
                are.
              </p>
            </>
          )}
          {isNew && allNotes(step.suggestion).length > 0 ? (
            <details>
              <summary>Where lessons are saved: {folders.content}</summary>
              <FolderFields suggestion={step.suggestion} folders={folders} onChange={setFolders} />
            </details>
          ) : (
            <FolderFields suggestion={step.suggestion} folders={folders} onChange={setFolders} />
          )}
        </>
      )}
      {step.at === "merge" && (
        <>
          <p>There are newer changes on GitHub.</p>
          <ChangeList changes={step.merge.incoming} known={step.mine} />
          {step.merge.conflicts.length > 0 && (
            <fieldset>
              <legend>Changed both here and on GitHub. Which version do you want to keep?</legend>
              {step.merge.conflicts.map(({ path, source }) => (
                <label key={path}>
                  {path}
                  <select
                    value={theirs.includes(path) ? "theirs" : "mine"}
                    onChange={({ target }) =>
                      setTheirs((paths) => [
                        ...paths.filter((other) => other !== path),
                        ...(target.value === "theirs" ? [path] : []),
                      ])
                    }
                  >
                    <option value="mine">
                      {path in step.mine ? "Mine" : "Mine (deleted)"}; GitHub’s stays in its history
                    </option>
                    <option value="theirs">
                      {source === null ? "GitHub’s (deleted)" : "GitHub’s"}; mine moves to the earlier versions
                    </option>
                  </select>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {step.at === "review" && (
        <>
          {!step.isPrivate && <PublicWarning />}
          <p>
            These files change in {step.link.owner}/{step.link.name} ({step.link.branch}). Nothing else
            is touched.
          </p>
          <ChangeList changes={step.changes} known={step.link.base} />
          <label>
            Description of this change
            <input
              required
              maxLength={100}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
        </>
      )}
      {step.at === "imported" && (
        <>
          <p role="status">
            {step.count === 1 ? "1 note" : `${step.count} notes`} became lessons, all private. So far they
            are only in this browser. Press “Save to GitHub” to put them into {step.name}, beside your
            notes.
          </p>
          {step.problems.length > 0 && (
            <>
              <p>Lessons cannot hold everything that Markdown can. Please check these:</p>
              <ProblemList problems={step.problems} />
            </>
          )}
        </>
      )}
      {step.at === "done" && <p role="status">{step.text}</p>}
      {(step.at === "pick" || step.at === "done") && (
        <button type="button" className="quiet" onClick={() => void signOut().then(start, start)}>
          Sign out of GitHub
        </button>
      )}
    </Dialog>
  );
}

interface FolderFieldsProps {
  suggestion: Suggestion;
  folders: Folders;
  onChange: (folders: Folders) => void;
}

const FolderFields = ({ suggestion, folders, onChange }: FolderFieldsProps) => (
  <>
    {suggestion.repository === "empty" ? (
      <p>This repository is empty, so the standard folders fit well.</p>
    ) : (
      <>
        <p>This repository already holds other work. It will be left exactly as it is:</p>
        <ul>
          {suggestion.folders.map(({ path, kind }) => (
            <li key={path}>
              {path} <span className="hint">({kind})</span>
            </li>
          ))}
        </ul>
        <p>Your lessons get their own place. You can change it:</p>
      </>
    )}
    {(["content", "simulations", "assets"] as const).map((key) => (
      <label key={key}>
        {{ content: "Pages", simulations: "Simulations", assets: "Images and files" }[key]}
        <input
          required
          value={folders[key]}
          onChange={(event) => onChange({ ...folders, [key]: event.target.value.trim() })}
        />
      </label>
    ))}
  </>
);

const allNotes = ({ notes, readmes }: Suggestion) => [...notes, ...readmes].sort();

/** What to return to after signing in, because GitHub sends people to the start page. */
const RETURN_TO = "hypomnema-return-to";
type GitHubDialogKind = "saveToGitHub" | "openFromGitHub" | "publish" | "page";

const rememberPlace = (dialog: GitHubDialogKind) =>
  sessionStorage.setItem(RETURN_TO, JSON.stringify({ address: location.hash, dialog }));

interface ConnectProps {
  returnTo: GitHubDialogKind;
  /** Only in the apps: in a browser, signing in leaves the studio and comes back. */
  onConnected: () => void;
}

export const ConnectButton = ({ returnTo, onConnected }: ConnectProps) => (
  <>
    <p>GitHub will ask which repositories Hypomnema may use. You can change that later.</p>
    {isNative ? <ConnectInBrowser onConnected={onConnected} /> : <a className="button primary" href={`${brokerUrl}/login`} onClick={() => rememberPlace(returnTo)}>
      Connect to GitHub
    </a>}
  </>
);

/** Signs in with the person's own browser, where they may be signed in to GitHub already. */
function ConnectInBrowser({ onConnected }: Pick<ConnectProps, "onConnected">) {
  const [address, setAddress] = useState<string>();
  const [isWaiting, setWaiting] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const connected = useRef(onConnected);
  connected.current = onConnected;
  useEffect(() => {
    void beginSignIn(brokerUrl).then(setAddress);
    const onSignedIn = ({ detail }: CustomEventInit<string>) => (detail ? setError(detail) : connected.current());
    window.addEventListener(SIGNED_IN, onSignedIn);
    return () => window.removeEventListener(SIGNED_IN, onSignedIn);
  }, []);
  const usePasted = () => {
    setError(undefined);
    finishSignIn(brokerUrl, code.trim()).catch((error) => setError(errorText(error)));
  };
  return (
    <>
      <a className="button primary" href={address} onClick={() => setWaiting(true)}>
        Connect to GitHub
      </a>
      {isWaiting && (
        <>
          <p role="status">Sign in with the browser that has opened. It brings you back here.</p>
          <details>
            <summary>It did not bring me back</summary>
            <label>
              Paste a code
              <input
                value={code}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), usePasted())}
              />
            </label>
            <button type="button" disabled={!code.trim()} onClick={usePasted}>
              Use this code
            </button>
          </details>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}

export function takeReturnAddress(): { address: string; dialog: GitHubDialogKind } | null {
  const saved = sessionStorage.getItem(RETURN_TO);
  sessionStorage.removeItem(RETURN_TO);
  return saved && JSON.parse(saved);
}

const PublicWarning = () => (
  <p className="warning">
    This repository is public. Anyone can read everything you save there, including pages marked
    private.
  </p>
);

function ChangeList({ changes, known }: { changes: Change[]; known: Files }) {
  return (
    <ul className="changes">
      {changes.map(({ path, source }) => (
        <li key={path}>
          {source === null ? "Deleted" : path in known ? "Changed" : "New"}: {path}
        </li>
      ))}
    </ul>
  );
}
