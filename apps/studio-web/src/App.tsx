import {
  loadCore,
  loadProject,
  parsePage,
  toCanonicalJson,
  type Edit,
  type Item,
  type Project,
} from "@hypomnema/core";
import { useEffect, useRef, useState } from "react";
import { errorText } from "./autosave";
import { ItemDialog, NewItemDialog, WorkspaceDialog } from "./dialogs";
import { brokerUrl } from "./github";
import { GitHubDialog, takeReturnAddress } from "./GitHubDialog";
import { PageEditor, type OpenPage } from "./PageEditor";
import {
  createWorkspace,
  deleteWorkspace,
  editWorkspace,
  getFile,
  listWorkspaces,
  prepare,
  readFiles,
  saveFile,
} from "./store";
import { findItem, parentOf } from "./tree";

type Open =
  | { kind: "page"; page: OpenPage; opening: number }
  | { kind: "damaged"; path: string; source: string; reason: string };

type DialogState =
  | { kind: "newPage" | "newChapter" | "newWorkspace" | "workspace" | "saveToGitHub" | "openFromGitHub" }
  | { kind: "item"; item: Item };

export function App() {
  const [workspaces, setWorkspaces] = useState<{ id: string; title: string }[]>();
  const [workspace, setWorkspace] = useState("");
  /** `undefined` if the workspace cannot be read. */
  const [project, setProject] = useState<Project>();
  // `opening` makes React build a fresh editor even when the same page is opened again.
  const [current, setCurrent] = useState<Open>();
  const [dialog, setDialog] = useState<DialogState & { opening: number }>();
  const [error, setError] = useState<string>();
  const flush = useRef<() => Promise<boolean>>(async () => true);
  const openings = useRef(0);
  /** The workspace on screen, for work that finishes after a switch. */
  const shown = useRef("");
  const currentPath = current?.kind === "page" ? current.page.path : current?.path;

  const attempt = async (action: () => Promise<void>) => {
    try {
      setError(undefined);
      await action();
    } catch (error) {
      setError(errorText(error));
    }
  };

  const mayLeave = async () =>
    (await flush.current()) || confirm("Your latest changes could not be saved. Discard them?");

  /** Reads the workspace's tree again. Returns nothing if it cannot be read. */
  const refresh = async (workspace: string) => {
    const [workspaces, files] = await Promise.all([listWorkspaces(), readFiles(workspace)]);
    setWorkspaces(workspaces);
    if (shown.current !== workspace) return undefined;
    try {
      const project = loadProject(files);
      setProject(project);
      return project;
    } catch (error) {
      setProject(undefined);
      setError(errorText(error));
      return undefined;
    }
  };

  const close = () => {
    flush.current = async () => true;
    setCurrent(undefined);
  };

  const showPage = async (workspace: string, path: string) => {
    const file = await getFile(workspace, path);
    close();
    history.replaceState(null, "", `#${[workspace, path].map(encodeURIComponent).join("/")}`);
    if (!file) return;
    try {
      const { id, title } = parsePage(file.source);
      setCurrent({ kind: "page", page: { ...file, id, title }, opening: ++openings.current });
    } catch (error) {
      setCurrent({ kind: "damaged", path, source: file.source, reason: errorText(error) });
    }
  };

  const showWorkspace = async (id: string) => {
    close();
    history.replaceState(null, "", `#${encodeURIComponent(id)}`);
    shown.current = id;
    setWorkspace(id);
    await refresh(id);
  };

  useEffect(() => {
    void attempt(async () => {
      await loadCore();
      await prepare();
      const returning = takeReturnAddress();
      const [id = "", path] = (location.hash || returning || "").slice(1).split("/").map(decodeURIComponent);
      const all = await listWorkspaces();
      const known = all.find((workspace) => workspace.id === id);
      const { id: workspace } = known ?? all[0]!;
      await showWorkspace(workspace);
      if (known && path) await showPage(workspace, path);
    });
  }, []);

  // Another tab may have changed the workspace in the meantime.
  useEffect(() => {
    if (!workspace) return;
    // Not `attempt`, which would hide an error the author has not read yet.
    const onFocus = () => void refresh(workspace).catch((error) => setError(errorText(error)));
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [workspace]);

  /** Applies a structural edit, then shows page `id` or keeps the current page open. */
  const edit = async (edit: Edit, id?: string) => {
    if (!(await mayLeave())) return;
    await editWorkspace(workspace, edit);
    await showChanges(id);
  };

  /** `reopen`: the open page's own content may have changed too. */
  const showChanges = async (id?: string, reopen = false) => {
    const project = await refresh(workspace);
    if (!project) return close();
    if (id === undefined) {
      if (!currentPath) return;
      if (!reopen && findItem(project, (item) => item.path === currentPath)) return;
      // The page moved with this edit, or was deleted.
      id = current?.kind === "page" ? current.page.id : undefined;
    }
    const item = id && findItem(project, (item) => item.id === id && item.kind === "page");
    if (item) await showPage(workspace, item.path);
    else await showWorkspace(workspace);
  };

  const openFile = (file: File) =>
    attempt(async () => {
      if (!project) return;
      const source = toCanonicalJson(await file.text());
      const { id } = parsePage(source);
      const existing = findItem(project, (item) => item.id === id && item.kind === "page");
      if (!existing) return edit({ type: "addPage", source, parent: null }, id);
      if (!(await mayLeave())) return;
      const stored = await getFile(workspace, existing.path);
      if (stored && stored.source !== source) {
        if (!confirm(`Replace your saved copy of “${existing.title}”?`)) return;
        await saveFile(workspace, existing.path, source, stored.revision);
        await refresh(workspace);
      }
      await showPage(workspace, existing.path);
    });

  if (!workspaces) return <p className="loading">{error ?? "Loading…"}</p>;
  const openDialog = (dialog: DialogState) =>
    setDialog({ ...dialog, opening: ++openings.current });
  // Browsers report a closed dialog a little late, when the next one may already be open.
  const closeDialog = () => setDialog((now) => (now === dialog ? undefined : now));
  const title = workspaces.find(({ id }) => id === workspace)?.title ?? "";
  const leaveTo = (show: () => Promise<void>) =>
    void attempt(async () => void ((await mayLeave()) && (await show())));

  const list = (items: Item[]) => (
    <ul>
      {items.map((item) => (
        <li key={item.path}>
          <div className="row">
            {item.kind === "page" ? (
              <button
                aria-current={item.path === currentPath ? "page" : undefined}
                onClick={() => leaveTo(() => showPage(workspace, item.path))}
              >
                {item.title || "Untitled"}
              </button>
            ) : (
              <span className="chapter">{item.title || "Untitled"}</span>
            )}
            <button
              aria-label={`Settings for ${item.title || "Untitled"}`}
              onClick={() => openDialog({ kind: "item", item })}
            >
              ⋯
            </button>
          </div>
          {item.children.length > 0 && list(item.children)}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="studio">
      <nav aria-label="Pages">
        <h1>HYPOMNEMA</h1>
        <div className="row">
          <select
            aria-label="Workspace"
            value={workspace}
            onChange={(event) => {
              const { value } = event.target;
              leaveTo(() => showWorkspace(value));
            }}
          >
            {workspaces.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
          <button aria-label="Workspace settings" onClick={() => openDialog({ kind: "workspace" })}>
            ⋯
          </button>
        </div>
        <div className="actions">
          <button onClick={() => openDialog({ kind: "newWorkspace" })}>New workspace</button>
          {project && (
            <>
              <button onClick={() => openDialog({ kind: "newPage" })}>New page</button>
              <button onClick={() => openDialog({ kind: "newChapter" })}>New chapter</button>
              <label className="button">
                Open file…
                <input
                  type="file"
                  accept=".json"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void openFile(file);
                  }}
                />
              </label>
            </>
          )}
        </div>
        {brokerUrl && (
          <div className="actions">
            {project && (
              <button onClick={() => leaveTo(async () => openDialog({ kind: "saveToGitHub" }))}>
                Save to GitHub
              </button>
            )}
            <button onClick={() => leaveTo(async () => openDialog({ kind: "openFromGitHub" }))}>
              Open from GitHub
            </button>
          </div>
        )}
        {project && list(project.children)}
        {project && project.issues.length > 0 && (
          <details className="issues">
            <summary>Problems in this workspace: {project.issues.length}</summary>
            <ul>
              {project.issues.map(({ path, message }, index) => (
                <li key={index}>
                  {path}: {message}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="hint">Pages are stored in this browser only. Export the ones you want to keep safe.</p>
      </nav>
      <div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!current && <p className="loading">Create a page or open one to start writing.</p>}
        {current?.kind === "damaged" && (
          <main className="loading">
            <p>This page is damaged and cannot be edited: {current.reason}</p>
            <pre>{current.source}</pre>
          </main>
        )}
        {current?.kind === "page" && (
          <PageEditor
            key={current.opening}
            stored={current.page}
            onReady={(save) => (flush.current = save)}
            onRenamed={() => void attempt(async () => void (await refresh(workspace)))}
          />
        )}
      </div>
      {project && (dialog?.kind === "newPage" || dialog?.kind === "newChapter") && (
        <NewItemDialog
          key={dialog.opening}
          kind={dialog.kind === "newPage" ? "page" : "module"}
          project={project}
          parent={currentPath ? parentOf(project, currentPath) : null}
          onEdit={edit}
          onClose={closeDialog}
        />
      )}
      {project && dialog?.kind === "item" && (
        <ItemDialog
          key={dialog.opening}
          project={project}
          item={dialog.item}
          onEdit={edit}
          onClose={closeDialog}
        />
      )}
      {(dialog?.kind === "saveToGitHub" || dialog?.kind === "openFromGitHub") && (
        <GitHubDialog
          key={dialog.opening}
          workspace={dialog.kind === "saveToGitHub" ? workspace : undefined}
          onChanged={() => showChanges(undefined, true)}
          onOpened={showWorkspace}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "newWorkspace" && (
        <WorkspaceDialog
          key={dialog.opening}
          onSave={async (title) => {
            if (await mayLeave()) await showWorkspace(await createWorkspace(title));
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "workspace" && (
        <WorkspaceDialog
          key={dialog.opening}
          title={title}
          onSave={(title) => edit({ type: "renameProject", title })}
          onRemove={async () => {
            await deleteWorkspace(workspace);
            await prepare();
            await showWorkspace((await listWorkspaces())[0]!.id);
          }}
          onClose={closeDialog}
        />
      )}
    </div>
  );
}
