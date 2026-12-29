import { CALLOUTS, isValidLink } from "@hypomnema/renderer";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import {
  Bold,
  ChartSpline,
  Code,
  CodeXml,
  Heading2,
  Film,
  Image,
  Italic,
  Lightbulb,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Radical,
  Redo2,
  Sigma,
  Strikethrough,
  Table,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog } from "./dialogs";
import { Menu } from "./Menu";

interface Insert {
  name: string;
  Icon: LucideIcon;
  /** More words that find it in the "/" menu. */
  words: string;
  run: (editor: Editor) => void;
}

/** Adds a block of its own, and somewhere to keep typing if it would end the page. */
export function insertBlock(editor: Editor, block: { type: string; attrs?: Record<string, unknown> }) {
  const { selection } = editor.state;
  const { $to } = selection;
  const atEnd = $to.index(0) >= editor.state.doc.childCount - 1;
  const content = atEnd ? [block, { type: "paragraph" }] : block;
  // A selected picture or equation stays, and lists and tables hold only text: go after them.
  const after = selection instanceof NodeSelection ? $to.pos : $to.depth > 1 ? $to.after(1) : null;
  if (after !== null) return editor.commands.insertContentAt(after, content);
  return editor.commands.insertContent(content);
}

const insertEquation = (editor: Editor) =>
  // No focus here: the new equation's own field takes it.
  void insertBlock(editor, { type: "equation" });

function chooseImages(editor: Editor) {
  const input = document.createElement("input");
  Object.assign(input, { type: "file", accept: "image/*", multiple: true });
  input.onchange = () => editor.storage.image.add?.([...(input.files ?? [])]);
  input.click();
}

const box = (kind: keyof typeof CALLOUTS): Insert => ({
  name: CALLOUTS[kind],
  Icon: Lightbulb,
  words: "box callout",
  run: (editor) => editor.chain().focus().setNode("callout", { kind, title: "" }).run(),
});

const INSERTS: Insert[] = [
  {
    name: "Heading",
    Icon: Heading2,
    words: "title section",
    run: (editor) => editor.chain().focus().setNode("heading", { level: 2 }).run(),
  },
  {
    name: "Bullet list",
    Icon: List,
    words: "ul points",
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    name: "Numbered list",
    Icon: ListOrdered,
    words: "ol steps",
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    name: "Checklist",
    Icon: ListChecks,
    words: "todo task",
    run: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    name: "Table",
    Icon: Table,
    words: "grid rows columns",
    run: (editor) =>
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    name: "Code",
    Icon: CodeXml,
    words: "program python",
    run: (editor) => editor.chain().focus().setNode("codeBlock").run(),
  },
  { name: "Picture", Icon: Image, words: "image photo drawing", run: chooseImages },
  {
    name: "Video",
    Icon: Film,
    words: "youtube vimeo movie mp4 clip film attachment",
    run: (editor) => void insertBlock(editor, { type: "video" }),
  },
  {
    name: "Simulation",
    Icon: ChartSpline,
    words: "chart graph plot slider interactive animation experiment",
    run: (editor) => void insertBlock(editor, { type: "simulation" }),
  },
  { name: "Equation", Icon: Sigma, words: "math formula latex", run: insertEquation },
  {
    name: "Quote",
    Icon: Quote,
    words: "citation",
    run: (editor) => editor.chain().focus().setNode("quote").run(),
  },
  ...(Object.keys(CALLOUTS) as (keyof typeof CALLOUTS)[]).map(box),
  {
    name: "Divider",
    Icon: Minus,
    words: "line rule",
    run: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
];

const STYLES = [
  ["bold", "Bold", Bold, "Ctrl+B"],
  ["italic", "Italic", Italic, "Ctrl+I"],
  ["strike", "Strikethrough", Strikethrough, "Ctrl+Shift+S"],
  ["code", "Code", Code, "Ctrl+E"],
] as const;

const TABLE_TOOLS: [string, (editor: Editor) => void][] = [
  ["Add row", (editor) => editor.chain().focus().addRowAfter().run()],
  ["Add column", (editor) => editor.chain().focus().addColumnAfter().run()],
  ["Delete row", (editor) => editor.chain().focus().deleteRow().run()],
  ["Delete column", (editor) => editor.chain().focus().deleteColumn().run()],
  ["Header", (editor) => editor.chain().focus().toggleHeaderRow().run()],
  ["Delete table", (editor) => editor.chain().focus().deleteTable().run()],
];

export interface LinkTarget {
  id: string;
  title: string;
}

interface Props {
  editor: Editor;
  disabled: boolean;
  /** Pages of this workspace that a link can lead to. */
  pages: LinkTarget[];
}

export function Toolbar({ editor, disabled, pages }: Props) {
  const [linking, setLinking] = useState(false);
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      marks: STYLES.map(([mark]) => editor.isActive(mark)),
      link: editor.isActive("link"),
      table: editor.isActive("table"),
      level: editor.isActive("heading") ? (editor.getAttributes("heading")["level"] as number) : 0,
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (!disabled) setLinking(true);
    };
    const { dom } = editor.view;
    dom.addEventListener("keydown", onKey);
    return () => dom.removeEventListener("keydown", onKey);
  }, [editor, disabled]);

  const setBlockType = (level: number) => {
    const chain = editor.chain().focus();
    (level ? chain.setNode("heading", { level }) : chain.setNode("paragraph")).run();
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
      <button
        className="quiet icon"
        aria-label="Link"
        title="Link (Ctrl+K)"
        disabled={disabled}
        aria-pressed={active.link}
        onClick={() => setLinking(true)}
      >
        <Link aria-hidden />
      </button>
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
      <button
        className="quiet"
        title="Formula on its own line"
        aria-label="Insert equation"
        disabled={disabled}
        onClick={() => insertEquation(editor)}
      >
        <Sigma aria-hidden /> Equation
      </button>
      {!disabled && (
        <Menu label="Insert" icon={<Plus aria-hidden />} text>
          {INSERTS.map(({ name, Icon, run }) => (
            <button key={name} className="quiet" onClick={() => run(editor)}>
              <Icon aria-hidden /> {name}
            </button>
          ))}
        </Menu>
      )}
      {active.table && !disabled && (
        <div role="group" aria-label="Table" className="table-tools">
          {TABLE_TOOLS.map(([name, run]) => (
            <button key={name} className="quiet" onClick={() => run(editor)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {linking && <LinkDialog editor={editor} pages={pages} onClose={() => setLinking(false)} />}
    </div>
  );
}

function LinkDialog({ editor, pages, onClose }: Omit<Props, "disabled"> & { onClose: () => void }) {
  const [old] = useState(() => (editor.getAttributes("link")["href"] as string | undefined) ?? "");
  const [page, setPage] = useState(old.startsWith("page:") ? old.slice("page:".length) : "");
  const [address, setAddress] = useState(old.startsWith("page:") ? "" : old);
  const { empty } = editor.state.selection;

  const save = async () => {
    const typed = address.trim();
    const isMail = /^[^\s@:/]+@[^\s@]+$/.test(typed);
    const full = isMail ? `mailto:${typed}` : /^[a-z]+:/i.test(typed) ? typed : `https://${typed}`;
    const href = page ? `page:${page}` : full;
    if (!isValidLink(href)) throw new Error("this is not a web or e-mail address");
    if (empty && !old) {
      const text = page ? (pages.find(({ id }) => id === page)?.title ?? "") : typed;
      const link = { type: "text", text: text || "link", marks: [{ type: "link", attrs: { href } }] };
      editor.chain().insertContent(link).unsetMark("link").run();
    } else {
      editor.chain().extendMarkRange("link").setLink({ href }).run();
    }
  };

  return (
    <Dialog
      title={old ? "Change link" : "Add link"}
      action={old ? "Save" : "Add"}
      ready={page !== "" || address.trim() !== ""}
      onSubmit={save}
      onClose={() => {
        // Tiptap's own focus command waits a moment, and would miss the next key.
        editor.view.focus();
        onClose();
      }}
    >
      <label>
        Web address
        <input
          autoFocus
          placeholder="example.com"
          value={address}
          disabled={page !== ""}
          onChange={(event) => setAddress(event.target.value)}
        />
      </label>
      {pages.length > 0 && (
        <label>
          Or one of your pages
          <select value={page} onChange={(event) => setPage(event.target.value)}>
            <option value="">None</option>
            {pages.map(({ id, title }) => (
              <option key={id} value={id}>
                {title || "Untitled"}
              </option>
            ))}
          </select>
        </label>
      )}
      {page && (
        <p className="hint">On the website this is a link only while that page is public too.</p>
      )}
      {old && (
        <button
          type="button"
          onClick={() => {
            editor.chain().extendMarkRange("link").unsetLink().run();
            onClose();
          }}
        >
          Remove link
        </button>
      )}
    </Dialog>
  );
}

/** Typing "/" in an empty paragraph lists everything that can be inserted. */
export function SlashMenu({ editor }: { editor: Editor }) {
  const id = useId();
  const [index, setIndex] = useState(0);
  /** Where the author pressed Escape. */
  const [dismissed, setDismissed] = useState<number>();
  const slash = useEditorState({
    editor,
    selector: ({ editor }) => {
      const { $from, empty } = editor.state.selection;
      const { parent } = $from;
      if (!editor.isEditable || !empty || $from.depth !== 1 || parent.type.name !== "paragraph") return null;
      const query = /^\/([\p{L} ]*)$/u.exec(parent.textContent)?.[1];
      return query === undefined ? null : { query: query.toLowerCase(), start: $from.start() };
    },
  });
  const query = slash?.query.trim() ?? "";
  const found =
    slash && dismissed !== slash.start
      ? INSERTS.filter(({ name, words }) => `${name} ${words}`.toLowerCase().includes(query))
      : [];
  const isOpen = found.length > 0;
  const chosen = Math.min(index, found.length - 1);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    if (!slash) setDismissed(undefined);
  }, [slash === null]);

  const insert = ({ run }: Insert) => {
    const { start } = slash!;
    const end = start + editor.state.selection.$from.parent.content.size;
    editor.chain().focus().deleteRange({ from: start, to: end }).run();
    run(editor);
  };

  useEffect(() => {
    const { dom } = editor.view;
    if (!isOpen) return;
    dom.setAttribute("aria-activedescendant", `${id}-${chosen}`);
    dom.setAttribute("aria-controls", id);
    document.getElementById(`${id}-${chosen}`)?.scrollIntoView({ block: "nearest" });
    const onKey = (event: KeyboardEvent) => {
      const step = { ArrowDown: 1, ArrowUp: found.length - 1 }[event.key];
      if (step) setIndex((chosen + step) % found.length);
      else if (event.key === "Enter" || event.key === "Tab") insert(found[chosen]!);
      else if (event.key === "Escape") setDismissed(slash!.start);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    dom.addEventListener("keydown", onKey, true);
    return () => {
      dom.removeEventListener("keydown", onKey, true);
      dom.removeAttribute("aria-activedescendant");
      dom.removeAttribute("aria-controls");
    };
  });

  if (!isOpen) return null;
  const { left, bottom, top } = editor.view.coordsAtPos(slash!.start);
  const below = innerHeight - bottom > 280;
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Insert"
      // It scrolls. The keyboard normally stays in the text and moves the choice from there.
      tabIndex={0}
      className="slash menu-items"
      style={{
        left: Math.min(left, innerWidth - 230),
        ...(below ? { top: bottom + 4 } : { top: "auto", bottom: innerHeight - top + 4 }),
      }}
    >
      {found.map((item, i) => (
        <div
          key={item.name}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === chosen}
          onMouseMove={() => setIndex(i)}
          // Not `click`, which would take the focus away from the text first.
          onMouseDown={(event) => {
            event.preventDefault();
            insert(item);
          }}
        >
          <item.Icon aria-hidden /> {item.name}
        </div>
      ))}
    </div>
  );
}
