import type { Edit, Item, Project } from "@hypomnema/core";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "./autosave";
import { ColorField } from "./ColorField";
import { newId } from "./ids";
import { findItem, flatten, parentOf } from "./tree";

interface DialogProps {
  title: string;
  /** Label of the main button; without one there is only the cancel button. */
  action?: string;
  cancel?: string;
  /** `false` while the main button cannot be used yet. */
  ready?: boolean;
  /** Resolve to `false` to stay open. */
  onSubmit: () => Promise<boolean | void>;
  onClose: () => void;
  /** Adds a delete button that asks once more. */
  remove?: { warning: string; button: string; onRemove: () => Promise<void> };
  children: ReactNode;
}

/** A form in a modal window. Stays open and says why if its action fails. */
export function Dialog({ title, action, cancel = "Cancel", ready = true, onSubmit, onClose, remove, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const run = async (action: () => Promise<boolean | void>) => {
    if (busy) return;
    setBusy(true);
    try {
      setError(undefined);
      if ((await action()) === false) return setBusy(false);
      // Closing it ourselves gives focus back to the button that opened it.
      ref.current?.close();
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(onSubmit);
  };

  return (
    <dialog ref={ref} aria-labelledby={heading} onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id={heading}>{title}</h2>
        {children}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          {action && (
            <button type="submit" className="primary" disabled={busy || !ready}>
              {busy ? "Working…" : action}
            </button>
          )}
          <button type="button" onClick={() => ref.current?.close()}>
            {cancel}
          </button>
          {remove && !asking && (
            <button type="button" className="quiet danger" onClick={() => setAsking(true)}>
              Delete…
            </button>
          )}
        </div>
        {remove && asking && (
          <div role="group" aria-label="Confirm deletion" className="confirm">
            <p>{remove.warning}</p>
            <button
              type="button"
              className="danger"
              autoFocus
              disabled={busy}
              onClick={() => void run(remove.onRemove)}
            >
              {remove.button}
            </button>
          </div>
        )}
      </form>
    </dialog>
  );
}

function NameField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  return (
    <label>
      Name
      <input required autoFocus value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

interface ChapterFieldProps {
  label?: string;
  project: Project;
  value: string | null;
  onChange: (folder: string | null) => void;
  /** A chapter that cannot be chosen, together with everything in it. */
  except?: string;
}

function ChapterField({ label = "Chapter", project, value, onChange, except }: ChapterFieldProps) {
  const allowed = ({ item }: { item: Item }) =>
    // Without an ID its `_module.json` is missing or damaged, so it cannot keep an order.
    item.kind === "module" && item.id !== null && !`${item.path}/`.startsWith(`${except}/`);
  return (
    <label>
      {label}
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">None (top level)</option>
        {flatten(project.children)
          .filter(allowed)
          .map(({ item, depth }) => (
            <option key={item.path} value={item.path}>
              {"– ".repeat(depth) + item.title}
            </option>
          ))}
      </select>
    </label>
  );
}

type Apply = (edit: Edit, id?: string) => Promise<void>;

interface NewItemProps {
  kind: "page" | "module";
  project: Project;
  /** Chapter to suggest. */
  parent: string | null;
  onEdit: Apply;
  onClose: () => void;
}

export function NewItemDialog({ kind, project, parent: suggested, onEdit, onClose }: NewItemProps) {
  const [title, setTitle] = useState("");
  const [parent, setParent] = useState(() =>
    findItem(project, (item) => item.path === suggested && item.id !== null) ? suggested : null,
  );
  const submit = () => {
    if (kind === "module") return onEdit({ type: "newModule", id: newId("m"), title, parent });
    const id = newId("p");
    return onEdit({ type: "newPage", id, title, parent }, id);
  };
  return (
    <Dialog
      title={kind === "page" ? "New page" : "New chapter"}
      action="Create"
      onSubmit={submit}
      onClose={onClose}
    >
      {kind === "module" && <p className="hint">A chapter holds pages and other chapters. You write in its pages.</p>}
      <NameField value={title} onChange={setTitle} />
      <ChapterField label={kind === "module" ? "Inside" : "Chapter"} project={project} value={parent} onChange={setParent} />
    </Dialog>
  );
}

interface ItemProps {
  project: Project;
  item: Item;
  onEdit: Apply;
  onClose: () => void;
}

/** Renames, moves or deletes a page or chapter. */
export function ItemDialog({ project, item, onEdit, onClose }: ItemProps) {
  const siblingsIn = (folder: string | null) => {
    const items = folder
      ? (findItem(project, (item) => item.path === folder)?.children ?? [])
      : project.children;
    return items.filter((item) => item.id !== null);
  };
  const oldParent = parentOf(project, item.path);
  const oldIndex = Math.max(0, siblingsIn(oldParent).findIndex(({ path }) => path === item.path));
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [color, setColor] = useState(item.color);
  const [parent, setParent] = useState(oldParent);
  const [index, setIndex] = useState(oldIndex);
  const others = siblingsIn(parent).filter(({ path }) => path !== item.path);

  const submit = async () => {
    if (item.kind === "module" && (title !== item.title || item.id === null)) {
      await onEdit({ type: "renameModule", path: item.path, title, id: newId("m") });
    }
    if (color !== item.color || description.trim() !== (item.description ?? "")) {
      await onEdit({ type: "describeModule", path: item.path, description, color });
    }
    if (parent !== oldParent || index !== oldIndex) {
      await onEdit({ type: "move", path: item.path, parent, index });
    }
  };
  const pages = flatten(item.children).filter(({ item }) => item.kind === "page").length;
  const warning =
    item.kind === "page"
      ? `Delete “${item.title}”? You can bring it back from “Deleted pages” in the workspace menu.`
      : `Delete “${item.title}” and everything in its folder (${pages} ${pages === 1 ? "page" : "pages"})? You can bring pages back from “Deleted pages” in the workspace menu.`;

  return (
    <Dialog
      title={item.title}
      action="Save"
      onSubmit={submit}
      onClose={onClose}
      remove={{ warning, button: "Delete", onRemove: () => onEdit({ type: "remove", path: item.path }) }}
    >
      {item.kind === "module" && (
        <>
          <NameField value={title} onChange={setTitle} />
          <label>
            Introduction on the website
            <textarea
              rows={2}
              maxLength={300}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <ColorField
            legend="Color on the website"
            none="Same as around it"
            value={color}
            onChange={setColor}
          />
        </>
      )}
      <ChapterField
        project={project}
        value={parent}
        except={item.path}
        onChange={(folder) => {
          setParent(folder);
          setIndex(folder === oldParent ? oldIndex : siblingsIn(folder).length);
        }}
      />
      {item.id !== null && (
        <label>
          Position
          <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
            <option value={0}>First</option>
            {others.map((other, i) => (
              <option key={other.path} value={i + 1}>
                After {other.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </Dialog>
  );
}

interface WorkspaceProps {
  /** `undefined` for a new workspace. */
  title?: string;
  onSave: (title: string) => Promise<void>;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}

export function WorkspaceDialog({ title: old, onSave, onRemove, onClose }: WorkspaceProps) {
  const [title, setTitle] = useState(old ?? "");
  return (
    <Dialog
      title={old === undefined ? "New workspace" : "Workspace settings"}
      action={old === undefined ? "Create" : "Save"}
      onSubmit={() => onSave(title)}
      onClose={onClose}
      {...(onRemove && {
        remove: {
          warning: `Delete “${old}” with all its pages and their history? This cannot be undone.`,
          button: "Delete for good",
          onRemove,
        },
      })}
    >
      <NameField value={title} onChange={setTitle} />
    </Dialog>
  );
}
