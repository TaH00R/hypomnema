import { joinPage, parsePage, splitPage, validatePage, type Page } from "@hypomnema/core";
import { PageView } from "@hypomnema/renderer";
import type { Node } from "@tiptap/pm/model";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Check,
  Code,
  CodeXml,
  Ellipsis,
  Eye,
  FileDown,
  Italic,
  Radical,
  LoaderCircle,
  Lock,
  Redo2,
  Sigma,
  Strikethrough,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Autosave, errorText, type SaveStatus } from "./autosave";
import { blockToNode, docToEdits } from "./blocks";
import { extensions } from "./extensions";
import { newId } from "./ids";
import { Menu } from "./Menu";
import { saveFile, type StoredFile } from "./store";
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
}

export function PageEditor({ stored, lead, onSaved, onReady }: Props) {
  const parts = useMemo(() => splitPage(stored.source), []);
  const [title, setTitle] = useState(stored.title);
  const [source, setSource] = useState(stored.source);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved" });
  const [preview, setPreview] = useState<Page>();
  const [exportError, setExportError] = useState<string>();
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
      setExportError(undefined);
      const page = parsePage(build());
      download(`${page.slug || page.id}.html`, "text/html", await buildWebPage(page));
    } catch (error) {
      setExportError(errorText(error));
    }
  };

  return (
    <main>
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
          onClick={() => setPreview(preview ? undefined : parsePage(build()))}
        >
          <Eye aria-hidden /> Preview
        </button>
        <Menu label="Page menu" icon={<Ellipsis aria-hidden />}>
          <button className="quiet" onClick={() => void exportWebPage()}>
            <CodeXml aria-hidden /> Save as web page
          </button>
          <button className="quiet" onClick={exportSource}>
            <FileDown aria-hidden /> Export
          </button>
        </Menu>
      </div>
      {!preview && <Toolbar editor={editor} disabled={readOnly} />}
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
      {exportError && (
        <p role="alert" className="error">
          Web page not saved: {exportError}
        </p>
      )}
      {preview && <PageView page={preview} />}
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
        <EditorContent editor={editor} />
      </article>
    </main>
  );
}

function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const STYLES = [
  ["bold", "Bold", Bold, "Ctrl+B"],
  ["italic", "Italic", Italic, "Ctrl+I"],
  ["strike", "Strikethrough", Strikethrough, "Ctrl+Shift+S"],
  ["code", "Code", Code, "Ctrl+E"],
] as const;

function Toolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      marks: STYLES.map(([mark]) => editor.isActive(mark)),
      level: editor.isActive("heading") ? (editor.getAttributes("heading")["level"] as number) : 0,
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });

  const setBlockType = (level: number) => {
    const chain = editor.chain().focus();
    (level ? chain.setNode("heading", { level }) : chain.setNode("paragraph")).run();
  };
  const insertEquation = () => {
    // Leave somewhere to keep typing when the equation would end the page.
    const { $to } = editor.state.selection;
    const atEnd = $to.index(0) >= editor.state.doc.childCount - 1;
    const equation = { type: "equation" };
    // No `.focus()` here: the new equation's own input takes it.
    editor.commands.insertContent(atEnd ? [equation, { type: "paragraph" }] : equation);
  };

  return (
    <div role="group" aria-label="Formatting" className="toolbar">
      <button
        className="quiet icon"
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={disabled || !active.canUndo}
        onClick={() => editor.chain().focus().undo().run()}
      >
        <Undo2 aria-hidden />
      </button>
      <button
        className="quiet icon"
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
        disabled={disabled || !active.canRedo}
        onClick={() => editor.chain().focus().redo().run()}
      >
        <Redo2 aria-hidden />
      </button>
      <hr />
      <select
        className="quiet"
        aria-label="Block type"
        disabled={disabled}
        value={active.level}
        onChange={(event) => setBlockType(Number(event.target.value))}
      >
        <option value={0}>Paragraph</option>
        {[2, 3, 4, 5, 6].map((level) => (
          <option key={level} value={level}>
            Heading {level - 1}
          </option>
        ))}
      </select>
      <hr />
      {STYLES.map(([mark, name, Icon, keys], index) => (
        <button
          key={mark}
          className="quiet icon"
          aria-label={name}
          title={`${name} (${keys})`}
          disabled={disabled}
          aria-pressed={active.marks[index]}
          onClick={() => editor.chain().focus().toggleMark(mark).run()}
        >
          <Icon aria-hidden />
        </button>
      ))}
      <hr />
      <button
        className="quiet"
        aria-label="Insert formula in the text"
        title="Formula inside a sentence (Ctrl+M, or type $x^2$)"
        disabled={disabled}
        onClick={() => editor.commands.insertContent({ type: "inlineMath" })}
      >
        <Radical aria-hidden /> Formula
      </button>
      <button className="quiet" title="Formula on its own line" aria-label="Insert equation" disabled={disabled} onClick={insertEquation}>
        <Sigma aria-hidden /> Equation
      </button>
    </div>
  );
}
