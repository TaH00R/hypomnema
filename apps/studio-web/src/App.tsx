import {
  loadCore,
  loadProject,
  parsePage,
  toCanonicalJson,
  validatePage,
  type Edit,
  type Item,
  type Project,
} from "@hypomnema/core";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  CopyMinus,
  Ellipsis,
  FilePlus,
  FileText,
  FileUp,
  FolderDown,
  FolderPlus,
  FolderSync,
  Globe,
  PanelLeft,
  Plus,
  Settings,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { AppearanceMenu } from "./appearance";
import { errorText } from "./autosave";
import { pack, unpackBackup } from "./backup";
import { ItemDialog, NewItemDialog, WorkspaceDialog } from "./dialogs";
import { download } from "./download";
import { ask } from "./ask";
import { brokerUrl, type Place } from "./github";
import { GitHubDialog, takeReturnAddress } from "./GitHubDialog";
import { DeletedDialog, PageHistoryDialog } from "./HistoryDialogs";
import { isTogether, Live, setTogether } from "./live";
import { Menu } from "./Menu";
import { PageEditor, type OpenPage } from "./PageEditor";
import {
  addNote,
  createWorkspace,
  deleteWorkspace,
  editWorkspace,
  getFile,
  getLink,
  listWorkspaces,
  openBackup,
  prepare,
  readFiles,
  saveFile,
} from "./store";
import { diff } from "./sync";
import { findItem, flatten, parentOf } from "./tree";

/** Loaded on demand: writing does not need the website's fonts and HTML renderer. */
const SiteView = lazy(async () => ({ default: (await import("./SiteView")).SiteView }));

type Open =
  | { kind: "site"; publishing?: boolean }
  | { kind: "page"; page: OpenPage; opening: number }
  | { kind: "damaged"; path: string; source: string; reason: string };

type DialogState =
  /** `parent` is the chapter to suggest, instead of the open page's. */
  | { kind: "newPage"; parent?: string }
  | { kind: "newChapter" | "newWorkspace" | "workspace" | "deleted" | "saveToGitHub" | "openFromGitHub" }
  | { kind: "history"; page: OpenPage }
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
  /** The workspace's repository, and how many files differ from it. */
  const [remote, setRemote] = useState<{ name: string; unsaved: number }>();
  /** Folders of chapters whose pages are hidden. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  /** Only matters on small screens, where the page list covers the page. */
  const [navOpen, setNavOpen] = useState(false);
  const flush = useRef<() => Promise<boolean>>(async () => true);
  const openings = useRef(0);
  /** Only while the open page is edited together. */
  const live = useRef<Live>(undefined);
  const backupInput = useRef<HTMLInputElement>(null);
  /** The folder for pictures. */
  const assets = useRef("");
  /** The workspace on screen, for work that finishes after a switch. */
  const shown = useRef("");
  const currentPath =
    current?.kind === "page"
      ? current.page.path
      : current?.kind === "damaged"
        ? current.path
        : undefined;

  const openDialog = (dialog: DialogState) =>
    setDialog({ ...dialog, opening: ++openings.current });

  const attempt = async (action: () => Promise<void>) => {
    try {
      setError(undefined);
      await action();
    } catch (error) {
      setError(errorText(error));
    }
  };

  const endLive = () => {
    live.current?.end();
    live.current = undefined;
  };

  const mayLeave = async () =>
    (await flush.current()) || ask("Leave this page?", "Your latest changes could not be saved. If you leave, they are lost.", "Discard them");

  /** Reads the workspace's tree again. Returns nothing if it cannot be read. */
  const refresh = async (workspace: string) => {
    const [workspaces, files, link] = await Promise.all([
      listWorkspaces(),
      readFiles(workspace),
      getLink(workspace),
    ]);
    setWorkspaces(workspaces);
    if (shown.current !== workspace) return undefined;
    setRemote(
      link && { name: `${link.owner}/${link.name}`, unsaved: diff(link.base, files).length },
    );
    try {
      const project = loadProject(files);
      setProject(project);
      assets.current = project.layout.assets;
      return project;
    } catch (error) {
      setProject(undefined);
      setError(errorText(error));
      return undefined;
    }
  };

  /** `keepLive`: the same page will be shown again. */
  const close = (keepLive = false) => {
    if (!keepLive) endLive();
    flush.current = async () => true;
    setCurrent(undefined);
  };

  const showPage = async (workspace: string, path: string) => {
    const file = await getFile(workspace, path);
    const link = brokerUrl && isTogether(workspace) ? await getLink(workspace) : undefined;
    close(true);
    setNavOpen(false);
    history.replaceState(null, "", `#${[workspace, path].map(encodeURIComponent).join("/")}`);
    if (!file) return endLive();
    try {
      const { id, title } = parsePage(file.source);
      const { page: joined, workspace: place } = live.current?.options ?? {};
      if (!link || joined !== id || place !== workspace) endLive();
      if (live.current && file.source !== live.current.savedSource) {
        // An earlier version, or changes from GitHub. They are for everyone.
        live.current.set(file.source);
        live.current.savedSource = file.source;
      }
      const isKnown = !validatePage(file.source).some(({ kind }) => kind.code === "unsupportedPageVersion");
      if (link && isKnown) live.current ??= startLive(workspace, path, id, file.source, link);
      setCurrent({ kind: "page", page: { ...file, id, title }, opening: ++openings.current });
    } catch (error) {
      endLive();
      setCurrent({ kind: "damaged", path, source: file.source, reason: errorText(error) });
    }
  };

  const startLive = (workspace: string, path: string, page: string, source: string, link: Place) => {
    const session: Live = new Live({
      workspace,
      folder: assets.current,
      page,
      source,
      link,
      onReplaced: async (take) => {
        if (!(await flush.current())) throw new Error("your text could not be saved");
        const file = await getFile(workspace, path);
        if (live.current !== session) return;
        if (!file) throw new Error("the page is no longer here");
        take();
        session.mine = session.savedSource = file.source;
        const { title } = parsePage(file.source);
        setCurrent({ kind: "page", page: { ...file, id: page, title }, opening: ++openings.current });
      },
    });
    return session;
  };

  const toggleTogether = () =>
    leaveTo(async () => {
      if (!currentPath) return;
      if (!(await getLink(workspace))) {
        setError("People edit together through GitHub. Save this workspace there first, then press Edit together again.");
        return openDialog({ kind: "saveToGitHub" });
      }
      endLive();
      setTogether(workspace, !isTogether(workspace));
      await showPage(workspace, currentPath);
    });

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
      const [id = "", path] = (location.hash || returning?.address || "").slice(1).split("/").map(decodeURIComponent);
      const all = await listWorkspaces();
      const known = all.find((workspace) => workspace.id === id);
      const { id: workspace } = known ?? all[0]!;
      await showWorkspace(workspace);
      if (known && path) await showPage(workspace, path);
      if (returning?.dialog === "publish") setCurrent({ kind: "site", publishing: true });
      else if (returning && returning.dialog !== "page") openDialog({ kind: returning.dialog });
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
      if (/\.(md|markdown)$/i.test(file.name)) {
        if (!(await mayLeave())) return;
        const { problems, changes } = await addNote(workspace, file.name, await file.text());
        const page = changes.find(({ path }) => path.endsWith(".page.json"))!;
        await showChanges(parsePage(page.source!).id);
        if (problems.length > 0) {
          const parts = problems.map(({ message }) => message).join(". ");
          setError(`The note is a lesson now. Please check it. ${parts}.`);
        }
        return;
      }
      const source = toCanonicalJson(await file.text());
      const { id } = parsePage(source);
      const existing = findItem(project, (item) => item.id === id && item.kind === "page");
      if (!existing) return edit({ type: "addPage", source, parent: null }, id);
      if (!(await mayLeave())) return;
      const stored = await getFile(workspace, existing.path);
      if (stored && stored.source !== source) {
        const text = `Your saved copy of “${existing.title}” is different. It stays under Earlier versions.`;
        if (!(await ask("Replace your saved copy?", text, "Replace"))) return;
        await saveFile(workspace, existing.path, source, stored.revision, true);
        await refresh(workspace);
      }
      await showPage(workspace, existing.path);
    });

  const downloadBackup = () =>
    leaveTo(async () => {
      const files = await readFiles(workspace);
      const name = title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "workspace";
      const day = new Date().toLocaleDateString("sv");
      await download(`${name}-backup-${day}.zip`, "application/zip", pack(files));
    });

  const openBackupFile = (file: File) =>
    leaveTo(async () => {
      const { files, ignored } = unpackBackup(new Uint8Array(await file.arrayBuffer()));
      await showWorkspace(await openBackup(files));
      if (ignored.length > 0) {
        const names = ignored.slice(0, 3).join(", ") + (ignored.length > 3 ? ", …" : "");
        setError(`The backup was opened. Files that do not belong to a workspace were left out: ${names}`);
      }
    });

  if (!workspaces) return <p className="loading">{error ?? "Loading…"}</p>;
  // Browsers report a closed dialog a little late, when the next one may already be open.
  const closeDialog = () => setDialog((now) => (now === dialog ? undefined : now));
  const title = workspaces.find(({ id }) => id === workspace)?.title ?? "";
  const leaveTo = (show: () => Promise<void>) =>
    void attempt(async () => void ((await mayLeave()) && (await show())));

  const toggle = (path: string) =>
    setCollapsed((paths) => {
      const next = new Set(paths);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const addPageTo = ({ path }: Item) => {
    // The new page should be seen in the list.
    if (collapsed.has(path)) toggle(path);
    openDialog({ kind: "newPage", parent: path });
  };

  const list = (items: Item[], depth = 0) => (
    <ul style={{ "--depth": depth } as CSSProperties}>
      {items.map((item) => {
        const name = item.title || "Untitled";
        const isOpen = !collapsed.has(item.path);
        // Without an ID its `_module.json` is damaged, and it takes no pages.
        const takesPages = item.kind === "module" && item.id !== null;
        return (
          <li key={item.path}>
            <div className="row">
              {item.kind === "page" ? (
                <button
                  className="quiet"
                  title={name}
                  aria-current={item.path === currentPath ? "page" : undefined}
                  onClick={() => leaveTo(() => showPage(workspace, item.path))}
                >
                  <FileText aria-hidden />
                  <span className="name">{name}</span>
                  {item.public && <Globe className="public" role="img" aria-label="on the website" />}
                </button>
              ) : (
                <button
                  className="quiet chapter"
                  title={name}
                  aria-expanded={isOpen}
                  onClick={() => toggle(item.path)}
                >
                  <ChevronRight aria-hidden />
                  <span className="name">{name}</span>
                </button>
              )}
              <button
                className="quiet icon"
                aria-label={`Settings for ${name}`}
                title="Rename, move or delete"
                onClick={() => openDialog({ kind: "item", item })}
              >
                <Ellipsis aria-hidden />
              </button>
              {takesPages && (
                <button
                  className="quiet icon add"
                  aria-label={`Add a page to ${name}`}
                  title="Add a page here"
                  onClick={() => addPageTo(item)}
                >
                  <Plus aria-hidden />
                </button>
              )}
            </div>
            {isOpen && item.children.length > 0 && list(item.children, depth + 1)}
            {isOpen && item.children.length === 0 && takesPages && (
              <button className="quiet first" onClick={() => addPageTo(item)}>
                <Plus aria-hidden /> Add its first page
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );

  const pages = flatten(project?.children ?? []).flatMap(({ item: { kind, id, title } }) =>
    kind === "page" && id ? [{ id, title }] : [],
  );
  const chapters = flatten(project?.children ?? []).flatMap(({ item: { kind, path } }) =>
    kind === "module" ? [path] : [],
  );
  const openFromGitHub = () => leaveTo(async () => openDialog({ kind: "openFromGitHub" }));
  const parent = project && currentPath ? parentOf(project, currentPath) : null;
  const chapter = project && parent && findItem(project, (item) => item.path === parent)?.title;
  const lead = (
    <>
      <button
        className="quiet icon show-nav"
        aria-label="Show pages"
        aria-expanded={navOpen}
        onClick={() => setNavOpen(true)}
      >
        <PanelLeft aria-hidden />
      </button>
      <span className="place">
        {title}
        {chapter && ` / ${chapter}`}
      </span>
    </>
  );

  return (
    <div
      className="studio"
      data-nav={navOpen ? "open" : undefined}
      onKeyDown={(event) => {
        // Not for dialogs, which are inside this element too.
        if (event.key === "Escape" && !dialog) setNavOpen(false);
      }}
    >
      <nav aria-label="Pages">
        <h1>
          <Mark />
          Hypomnema
          <AppearanceMenu />
        </h1>
        <div className="row workspace">
          <select
            aria-label="Workspace"
            title={title}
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
          <Menu label="Workspace menu" icon={<Ellipsis aria-hidden />}>
            <button className="quiet" onClick={() => openDialog({ kind: "newWorkspace" })}>
              <Plus aria-hidden /> New workspace
            </button>
            {brokerUrl && (
              <button className="quiet" onClick={openFromGitHub}>
                <FolderDown aria-hidden /> Open from GitHub
              </button>
            )}
            <button className="quiet" onClick={downloadBackup}>
              <Archive aria-hidden /> Download backup
            </button>
            <button className="quiet" onClick={() => backupInput.current?.click()}>
              <ArchiveRestore aria-hidden /> Open backup…
            </button>
            <button className="quiet" onClick={() => openDialog({ kind: "deleted" })}>
              <Trash2 aria-hidden /> Deleted pages
            </button>
            <button className="quiet" onClick={() => openDialog({ kind: "workspace" })}>
              <Settings aria-hidden /> Workspace settings
            </button>
          </Menu>
          <input
            ref={backupInput}
            type="file"
            accept=".zip"
            hidden
            aria-label="Open backup"
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              event.target.value = "";
              if (file) openBackupFile(file);
            }}
          />
        </div>
        {project && (
          <>
            <button className="primary" onClick={() => openDialog({ kind: "newPage" })}>
              <FilePlus aria-hidden /> New page
            </button>
            <div className="row section">
              <h2>Pages</h2>
              <button
                className="quiet icon"
                aria-label="New chapter"
                title="New chapter"
                onClick={() => openDialog({ kind: "newChapter" })}
              >
                <FolderPlus aria-hidden />
              </button>
              <label className="button quiet icon" title="Open a page file">
                <FileUp aria-hidden />
                <input
                  type="file"
                  aria-label="Open file…"
                  accept=".json,.md,.markdown"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void openFile(file);
                  }}
                />
              </label>
              <button
                className="quiet icon"
                aria-label="Fold all chapters"
                title="Fold all chapters"
                onClick={() => setCollapsed(new Set(chapters))}
              >
                <CopyMinus aria-hidden />
              </button>
            </div>
          </>
        )}
        <div className="tree">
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
        </div>
        <div className="foot">
          {project && (
            <button
              className="quiet"
              aria-pressed={current?.kind === "site"}
              onClick={() =>
                leaveTo(async () => {
                  close();
                  setNavOpen(false);
                  setCurrent({ kind: "site" });
                })
              }
            >
              <Globe aria-hidden /> Website
            </button>
          )}
          {brokerUrl && project && (
            <button
              className="quiet"
              onClick={() => leaveTo(async () => openDialog({ kind: "saveToGitHub" }))}
            >
              <FolderSync aria-hidden /> Save to GitHub
            </button>
          )}
          <p className="hint">
            {remote
              ? `${remote.name}: ${remote.unsaved === 0 ? "up to date" : `${remote.unsaved} unsaved ${remote.unsaved === 1 ? "file" : "files"}`}`
              : "Stored in this browser only."}
          </p>
        </div>
      </nav>
      <div className="backdrop" onClick={() => setNavOpen(false)} />
      <div className="work">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {(!current || current.kind === "damaged") && <header className="bar">{lead}</header>}
        {!current && (
          <main className="empty">
            <Mark />
            <h2>{project?.children.length === 0 ? "Write your first page" : "Pick up where you left off"}</h2>
            <p>Create a page or open one to start writing.</p>
            <div className="actions">
              {project && (
                <button className="primary" onClick={() => openDialog({ kind: "newPage" })}>
                  <FilePlus aria-hidden /> New page
                </button>
              )}
              {brokerUrl && (
                <button onClick={openFromGitHub}>
                  <FolderDown aria-hidden /> Open from GitHub
                </button>
              )}
            </div>
          </main>
        )}
        {current?.kind === "damaged" && (
          <main className="empty">
            <h2>This page is damaged</h2>
            <p>It cannot be edited: {current.reason}</p>
            <pre>{current.source}</pre>
          </main>
        )}
        {current?.kind === "site" && project && (
          <Suspense fallback={<main className="loading">Loading…</main>}>
            <SiteView
              key={workspace}
              workspace={workspace}
              project={project}
              lead={lead}
              publishing={current.publishing ?? false}
              onEdit={edit}
            />
          </Suspense>
        )}
        {current?.kind === "page" && (
          <PageEditor
            key={current.opening}
            stored={current.page}
            onReady={(save) => (flush.current = save)}
            onHistory={() => leaveTo(async () => openDialog({ kind: "history", page: current.page }))}
            lead={lead}
            pages={pages}
            assets={project?.layout.assets ?? ""}
            live={live.current}
            onTogether={brokerUrl ? toggleTogether : undefined}
            onSaved={(renamed) => {
              if (renamed || remote) {
                void refresh(workspace).catch((error) => setError(errorText(error)));
              }
            }}
          />
        )}
      </div>
      {project && (dialog?.kind === "newPage" || dialog?.kind === "newChapter") && (
        <NewItemDialog
          key={dialog.opening}
          kind={dialog.kind === "newPage" ? "page" : "module"}
          project={project}
          parent={
            (dialog.kind === "newPage" && dialog.parent) || (currentPath ? parentOf(project, currentPath) : null)
          }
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
          onClose={() => {
            closeDialog();
            void refresh(workspace).catch((error) => setError(errorText(error)));
          }}
        />
      )}
      {dialog?.kind === "history" && (
        <PageHistoryDialog
          key={dialog.opening}
          workspace={workspace}
          page={dialog.page}
          assets={project?.layout.assets ?? ""}
          onRestored={async () => {
            await refresh(workspace);
            await showPage(workspace, dialog.page.path);
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "deleted" && (
        <DeletedDialog
          key={dialog.opening}
          workspace={workspace}
          onRestored={async (id) => {
            if (await mayLeave()) await showChanges(id);
            else await refresh(workspace);
          }}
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

/** An H whose bar is a curve with a point on it. Also in `public/icon.svg`. */
const Mark = () => (
  <svg className="mark" viewBox="0 0 24 24" aria-hidden>
    <rect width="24" height="24" rx="6" />
    <path d="M7 5.5v13M17 5.5v13M7 15c6 0 4-6 10-6" />
    <circle cx="12" cy="12" r="2.6" />
  </svg>
);
