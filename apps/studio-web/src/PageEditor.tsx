import { joinPage, parsePage, runScene, splitPage, validatePage, type Page } from "@hypomnema/core";
import { PageView, type FindImage } from "@hypomnema/renderer";
import { mountSimulation } from "@hypomnema/renderer/simulation";
import type { Node } from "@tiptap/pm/model";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import {
  Check,
  CodeXml,
  Ellipsis,
  Eye,
  FileDown,
  History,
  LoaderCircle,
  Lock,
  TriangleAlert,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadMathEditor, mathMode } from "./MathInput";
import { Autosave, errorText, type SaveStatus } from "./autosave";
import { docToEdits, pageContent } from "./blocks";
import { download } from "./download";
import { extensions } from "./extensions";
import { addFile, ImagePlaceContext, loadImages, prepareImage } from "./images";
import { useLive, type Live, type LiveState } from "./live";
import { Menu } from "./Menu";
import { saveFile, type StoredFile } from "./store";
import { prepareVideo } from "./videos";
import { ConnectButton } from "./GitHubDialog";
import { insertBlock, SlashMenu, Toolbar, type LinkTarget } from "./Toolbar";
import { buildWebPage } from "./webPage";

export interface OpenPage extends StoredFile {
  id: string;
  title: string;
}

interface Props {
  stored: OpenPage;
  /** Shown at the start of the top bar. */
  lead: ReactNode;
  /** Called after every save; `renamed` if the title changed. */
  onSaved: (renamed: boolean) => void;
  /** Receives a function that saves pending work; call it before leaving the page. */
  onReady: (flush: () => Promise<boolean>) => void;
  onHistory: () => void;
  pages: LinkTarget[];
  /** The folder for pictures. */
  assets: string;
  /** Set while the page is edited together. */
  live: Live | undefined;
  /** Starts or stops editing together. Not set without the GitHub service. */
  onTogether: (() => void) | undefined;
}

export function PageEditor({ stored, lead, onSaved, onReady, onHistory, pages, assets, live, onTogether }: Props) {
  const parts = useMemo(() => splitPage(stored.source), []);
  const content = useMemo(() => pageContent(parts.blocks, live?.emptyId), []);
  const tools = useMemo(() => extensions(live), []);
  const together = useLive(live);
  const isJoining = together?.status === "joining";
  const [mine, setMine] = useState<string>();
  const [title, setTitle] = useState(live?.title ?? stored.title);
  const [source, setSource] = useState(stored.source);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved" });
  const [preview, setPreview] = useState<{ page: Page; findImage: FindImage }>();
  const [failure, setFailure] = useState<string>();
  const { workspace } = stored;
  const place = useMemo(() => ({ workspace, folder: assets, fetchFile: live?.fetchFile }), [workspace, assets]);
  // Autosave outlives a render, but must call the latest version.
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const issues = useMemo(() => validatePage(source), [source]);
  const readOnly = issues.some((issue) => issue.kind.code === "unsupportedPageVersion");

  // What the next save writes. A ref, because saving happens outside React's render cycle.
  const latest = useRef({
    title: live?.title ?? stored.title,
    savedTitle: stored.title,
    /** `null` until something changes, so that only looking at a page never alters it. */
    doc: null as Node | null,
    revision: stored.revision,
  });
  const build = () => {
    const { title, doc } = latest.current;
    return doc ? joinPage(parts.page, title, docToEdits(doc)) : stored.source;
  };

  const [autosave] = useState(
    () =>
      new Autosave(async () => {
        const { title, revision } = latest.current;
        const source = build();
        // The first change after joining others replaces a text that only this device has.
        const keepOld = live?.mine !== undefined;
        latest.current.revision = await saveFile(stored.workspace, stored.path, source, revision, keepOld);
        if (live) Object.assign(live, { savedSource: source, mine: undefined });
        setSource(source);
        const renamed = title !== latest.current.savedTitle;
        latest.current.savedTitle = title;
        saved.current(renamed);
      }, setStatus),
  );

  const isStored = ({ state: { doc, schema } }: Editor) =>
    (live?.title ?? stored.title) === stored.title && doc.eq(schema.nodeFromJSON(content));

  const editor = useEditor({
    extensions: tools,
    editable: !readOnly,
    ...(!live && { content }),
    editorProps: {
      attributes: { "aria-label": "Page content", role: "textbox", "aria-multiline": "true" },
    },
    onUpdate: ({ editor }) => {
      // Shared text arrives as a change, even if it is what is stored here.
      if (live && !latest.current.doc && isStored(editor)) return;
      latest.current.doc = editor.state.doc;
      autosave.changed();
    },
  });

  useEffect(() => editor.setEditable(!readOnly && !isJoining, false), [isJoining]);
  useEffect(() => {
    if (!live) return;
    live.announce();
    // Browsers report a moved cursor a little late. ProseMirror has no public way to ask for it.
    const { view } = editor;
    const { domObserver } = view as unknown as { domObserver: { flush(): void } };
    live.settle = () => !view.composing && domObserver.flush();
    if (!isStored(editor)) {
      // Others changed it before this editor was ready.
      latest.current.doc = editor.state.doc;
      autosave.changed();
      setMine(live.mine);
    } else live.mine = undefined;
    const page = live.doc.getMap("page");
    const onTitle = () => {
      if (live.title === latest.current.title) return;
      setTitle(live.title);
      latest.current.title = live.title;
      latest.current.doc ??= editor.state.doc;
      autosave.changed();
    };
    page.observe(onTitle);
    return () => {
      page.unobserve(onTitle);
      live.settle = undefined;
    };
  }, []);

  editor.storage.image.add = (files) =>
    void (async () => {
      setFailure(undefined);
      try {
        for (const file of files) {
          const type = file.type.startsWith("video/") ? "video" : "image";
          const { name, source, width, height } = await (type === "video" ? prepareVideo : prepareImage)(file);
          const stored = await addFile(place, name, source);
          insertBlock(editor, { type, attrs: { file: stored, width, height } });
        }
      } catch (error) {
        setFailure(`Not added: ${errorText(error)}`);
      }
    })();

  const showPreview = async () => {
    const page = parsePage(build());
    setPreview({ page, findImage: await loadImages(place, page) });
  };

  const main = useRef<HTMLElement>(null);
  // Ready before the first formula, but after the page itself.
  useEffect(() => {
    const timer = setTimeout(() => mathMode() === "visual" && void loadMathEditor().catch(() => {}), 1000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!preview) return;
    const figures = main.current!.querySelectorAll<HTMLElement>(".hyp-page [data-simulation]");
    const ends = [...figures].map((figure) => mountSimulation(figure, runScene));
    return () => ends.forEach((end) => end());
  }, [preview]);

  useEffect(() => {
    onReady(() => autosave.flush());
    const onHide = () => {
      if (document.visibilityState === "hidden") void autosave.flush();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!autosave.dirty) return;
      void autosave.flush();
      event.preventDefault();
    };
    const onClosing = () => void autosave.flush();
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      // The browser would offer to save the studio itself.
      event.preventDefault();
      void autosave.flush();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    // The desktop app says so before it closes, and waits a moment.
    window.addEventListener("hypomnema-closing", onClosing);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("hypomnema-closing", onClosing);
    };
  }, []);

  const exportSource = async () => {
    try {
      setFailure(undefined);
      await download(`${stored.id}.page.json`, "application/json", build());
    } catch (error) {
      setFailure(`Not exported: ${errorText(error)}`);
    }
  };
  const exportWebPage = async () => {
    try {
      setFailure(undefined);
      const page = parsePage(build());
      await download(`${page.slug || page.id}.html`, "text/html", await buildWebPage(page, await loadImages(place, page)));
    } catch (error) {
      setFailure(`Web page not saved: ${errorText(error)}`);
    }
  };

  return (
    <main ref={main}>
      <div className="bar">
        {lead}
        <span role="status" className={status.state === "failed" ? "error" : "hint"}>
          {status.state === "saved" &&
            (readOnly ? (
              <>
                <Lock aria-hidden /> Read only
              </>
            ) : (
              <>
                <Check aria-hidden /> Saved on this device
              </>
            ))}
          {status.state === "saving" && (
            <>
              <LoaderCircle aria-hidden /> Saving…
            </>
          )}
          {status.state === "failed" && (
            <>
              <TriangleAlert aria-hidden /> Not saved: {status.reason}
            </>
          )}
        </span>
        {together && <People {...together} />}
        {onTogether && !readOnly && (
          <button
            aria-pressed={live !== undefined}
            title="Write on this page at the same time as others"
            onClick={onTogether}
          >
            <Users aria-hidden /> <span className="word">Edit together</span>
          </button>
        )}
        <button
          aria-pressed={preview !== undefined}
          onClick={() => (preview ? setPreview(undefined) : void showPreview())}
        >
          <Eye aria-hidden /> Preview
        </button>
        <Menu label="Page menu" icon={<Ellipsis aria-hidden />}>
          <button className="quiet" onClick={onHistory}>
            <History aria-hidden /> Earlier versions
          </button>
          <button className="quiet" onClick={() => void exportWebPage()}>
            <CodeXml aria-hidden /> Save as web page
          </button>
          <button className="quiet" onClick={() => void exportSource()}>
            <FileDown aria-hidden /> Export
          </button>
        </Menu>
      </div>
      {!preview && <Toolbar editor={editor} disabled={readOnly} pages={pages} />}
      {together?.status === "refused" && (
        <div role="alert" className="notice">
          <p>
            You are writing alone: {together.reason}. {!together.signedOut && "Your changes are still saved here."}
          </p>
          {together.signedOut && <ConnectButton returnTo="page" onConnected={() => live?.retry()} />}
        </div>
      )}
      {mine !== undefined && (
        <div role="alert" className="notice">
          <p>
            Others are writing here, so this is their text. Yours was different, and is now in the page menu under
            Earlier versions.
          </p>
          <button
            onClick={() => {
              live!.set(mine);
              setMine(undefined);
            }}
          >
            Use mine for everyone
          </button>
          <button className="quiet" onClick={() => setMine(undefined)}>
            Keep theirs
          </button>
        </div>
      )}
      {issues.length > 0 && (
        <details className="issues">
          <summary>
            {issues.length} {issues.length === 1 ? "problem" : "problems"} on this page
          </summary>
          <ul>
            {issues.map((issue, index) => (
              <li key={index}>
                {issue.blockIndex !== null && `Block ${issue.blockIndex + 1}: `}
                {issue.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {failure && (
        <p role="alert" className="error">
          {failure}
        </p>
      )}
      {preview && <PageView {...preview} canPlay />}
      <article className="editor" hidden={preview !== undefined}>
        <input
          className="title"
          aria-label="Page title"
          placeholder="Untitled"
          readOnly={readOnly || isJoining}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (live) live.title = event.target.value;
            latest.current.title = event.target.value;
            latest.current.doc ??= editor.state.doc;
            autosave.changed();
          }}
        />
        <ImagePlaceContext value={place}>
          <EditorContent editor={editor} />
        </ImagePlaceContext>
        <SlashMenu editor={editor} />
      </article>
    </main>
  );
}

/** Who else is on the page. */
const People = ({ status, people, reason }: LiveState) => (
  <span className="people hint" aria-live="polite">
    {people.map(({ name, color }) => (
      <span key={name} className="person" style={{ background: color }} title={name}>
        <span aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
        <span className="hidden">{name} is here</span>
      </span>
    ))}
    <span className="word">
      {status === "on" && people.length === 0 && "Only you are here"}
      {status === "joining" && "Joining…"}
      {status === "connecting" && (reason ? "Offline, trying again…" : "Connecting…")}
    </span>
  </span>
);
