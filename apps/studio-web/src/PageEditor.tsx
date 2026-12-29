import { joinPage, parsePage, splitPage, validatePage, type Page } from "@hypomnema/core";
import { PageView } from "@hypomnema/renderer";
import type { Node } from "@tiptap/pm/model";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Autosave, errorText, type SaveStatus } from "./autosave";
import { blockToNode, docToEdits } from "./blocks";
import { extensions } from "./extensions";
import { newId } from "./ids";
import { saveFile, type StoredFile } from "./store";
import { buildWebPage } from "./webPage";

export interface OpenPage extends StoredFile {
  id: string;
  title: string;
}

interface Props {
  stored: OpenPage;
  /** Called after a save that changed the title. */
  onRenamed: () => void;
  /** Receives a function that saves pending work; call it before leaving the page. */
  onReady: (flush: () => Promise<boolean>) => void;
}

export function PageEditor({ stored, onRenamed, onReady }: Props) {
  const parts = useMemo(() => splitPage(stored.source), []);
  const [title, setTitle] = useState(stored.title);
  const [source, setSource] = useState(stored.source);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved" });
  const [preview, setPreview] = useState<Page>();
  const [exportError, setExportError] = useState<string>();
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
        if (title !== latest.current.savedTitle) {
          latest.current.savedTitle = title;
          onRenamed();
        }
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
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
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
        <Toolbar editor={editor} disabled={readOnly || preview !== undefined} />
        <button
          aria-pressed={preview !== undefined}
          onClick={() => setPreview(preview ? undefined : parsePage(build()))}
        >
          Preview
        </button>
        <button onClick={exportSource}>Export</button>
        <button onClick={() => void exportWebPage()}>Save as web page</button>
        <span role="status" className={status.state === "failed" ? "error" : "hint"}>
          {status.state === "saved" && (readOnly ? "Read only" : "Saved on this device")}
          {status.state === "saving" && "Saving…"}
          {status.state === "failed" && `Not saved: ${status.reason}`}
        </span>
      </div>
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
  ["bold", "Bold"],
  ["italic", "Italic"],
  ["strike", "Strikethrough"],
  ["code", "Code"],
] as const;

function Toolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      marks: STYLES.map(([mark]) => editor.isActive(mark)),
      level: editor.isActive("heading") ? (editor.getAttributes("heading")["level"] as number) : 0,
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
    <div role="group" aria-label="Formatting">
      <select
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
      {STYLES.map(([mark, name], index) => (
        <button
          key={mark}
          disabled={disabled}
          aria-pressed={active.marks[index]}
          onClick={() => editor.chain().focus().toggleMark(mark).run()}
        >
          {name}
        </button>
      ))}
      <button disabled={disabled} onClick={insertEquation}>
        Insert equation
      </button>
    </div>
  );
}
