import { joinPage, parsePage, runScene, splitPage, validatePage, type Page } from "@hypomnema/core";
import { PageView, type FindImage } from "@hypomnema/renderer";
import { mountSimulation } from "@hypomnema/renderer/simulation";
import type { Node } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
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
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadMathEditor, mathMode } from "./MathInput";
import { Autosave, errorText, type SaveStatus } from "./autosave";
import { blockToNode, docToEdits } from "./blocks";
import { download } from "./download";
import { extensions } from "./extensions";
import { newId } from "./ids";
import { ImagePlaceContext, loadImages, prepareImage } from "./images";
import { Menu } from "./Menu";
import { addImage, saveFile, type StoredFile } from "./store";
import { prepareVideo } from "./videos";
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
}

export function PageEditor({ stored, lead, onSaved, onReady, onHistory, pages, assets }: Props) {
  const parts = useMemo(() => splitPage(stored.source), []);
  const [title, setTitle] = useState(stored.title);
  const [source, setSource] = useState(stored.source);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved" });
  const [preview, setPreview] = useState<{ page: Page; findImage: FindImage }>();
  const [failure, setFailure] = useState<string>();
  const { workspace } = stored;
  const place = useMemo(() => ({ workspace, folder: assets }), [workspace, assets]);
  // Autosave outlives a render, but must call the latest version.
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const issues = useMemo(() => validatePage(source), [source]);
  const readOnly = issues.some((issue) => issue.kind.code === "unsupportedPageVersion");

  // What the next save writes. A ref, because saving happens outside React's render cycle.
  const latest = useRef({
    title: stored.title,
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
        latest.current.revision = await saveFile(stored.workspace, stored.path, source, revision);
        setSource(source);
        const renamed = title !== latest.current.savedTitle;
        latest.current.savedTitle = title;
        saved.current(renamed);
      }, setStatus),
  );

  const editor = useEditor({
    extensions,
    editable: !readOnly,
    content: {
      type: "doc",
      content: parts.blocks.length
        ? parts.blocks.map(blockToNode)
        : // Somewhere to start typing.
          [{ type: "paragraph", attrs: { blockId: newId("b") } }],
    },
    editorProps: {
      attributes: { "aria-label": "Page content", role: "textbox", "aria-multiline": "true" },
    },
    onUpdate: ({ editor }) => {
      latest.current.doc = editor.state.doc;
      autosave.changed();
    },
  });

  editor.storage.image.add = (files) =>
    void (async () => {
      setFailure(undefined);
      try {
        for (const file of files) {
          const type = file.type.startsWith("video/") ? "video" : "image";
          const { name, source, width, height } = await (type === "video" ? prepareVideo : prepareImage)(file);
          const stored = await addImage(workspace, assets, name, source);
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
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      // The browser would offer to save the studio itself.
      event.preventDefault();
      void autosave.flush();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, []);

  const exportSource = () => download(`${stored.id}.page.json`, "application/json", build());
  const exportWebPage = async () => {
    try {
      setFailure(undefined);
      const page = parsePage(build());
      download(`${page.slug || page.id}.html`, "text/html", await buildWebPage(page, await loadImages(place, page)));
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
          <button className="quiet" onClick={exportSource}>
            <FileDown aria-hidden /> Export
          </button>
        </Menu>
      </div>
      {!preview && <Toolbar editor={editor} disabled={readOnly} pages={pages} />}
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
          readOnly={readOnly}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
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
