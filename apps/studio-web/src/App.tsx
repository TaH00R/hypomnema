import { loadCore, parsePage, toCanonicalJson } from "@hypomnema/core";
import { useEffect, useRef, useState } from "react";
import { errorText } from "./autosave";
import { newId } from "./ids";
import { PageEditor } from "./PageEditor";
import { getPage, listPages, putPage, type StoredPage } from "./store";

export function App() {
  const [pages, setPages] = useState<StoredPage[]>();
  // `opening` makes React build a fresh editor even when the same page is opened again.
  const [current, setCurrent] = useState<{ page: StoredPage; opening: number }>();
  const [error, setError] = useState<string>();
  const flush = useRef<() => Promise<boolean>>(async () => true);
  const openings = useRef(0);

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

  const show = async (id: string) => {
    const page = await getPage(id);
    if (!page) return;
    flush.current = async () => true;
    history.replaceState(null, "", `#${encodeURIComponent(id)}`);
    setCurrent({ page, opening: ++openings.current });
    setPages(await listPages());
  };

  useEffect(() => {
    void attempt(async () => {
      await loadCore();
      setPages(await listPages());
      await show(decodeURIComponent(location.hash.slice(1)));
    });
  }, []);

  const create = () =>
    attempt(async () => {
      if (!(await mayLeave())) return;
      const id = newId("p");
      const block = { id: newId("b"), type: "paragraph", version: 1, data: { text: [] } };
      const page = { schemaVersion: 1, id, title: "Untitled", slug: "untitled", blocks: [block] };
      const source = toCanonicalJson(JSON.stringify(page));
      await putPage({ id, title: page.title, source }, 0);
      await show(id);
    });

  const open = (file: File) =>
    attempt(async () => {
      const source = toCanonicalJson(await file.text());
      const { id, title } = parsePage(source);
      if (!(await mayLeave())) return;
      const existing = await getPage(id);
      if (existing?.source !== source) {
        if (existing && !confirm(`Replace your saved copy of “${existing.title}”?`)) return;
        await putPage({ id, title, source }, existing?.revision ?? 0);
      }
      await show(id);
    });

  if (!pages) return <p className="loading">{error ?? "Loading…"}</p>;
  return (
    <div className="studio">
      <nav aria-label="Pages">
        <h1>HYPOMNEMA</h1>
        <button onClick={() => void create()}>New page</button>
        <label className="button">
          Open file…
          <input
            type="file"
            accept=".json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void open(file);
            }}
          />
        </label>
        <ul>
          {pages.map(({ id, title }) => (
            <li key={id}>
              <button
                aria-current={id === current?.page.id ? "page" : undefined}
                onClick={() => void attempt(async () => void ((await mayLeave()) && (await show(id))))}
              >
                {title || "Untitled"}
              </button>
            </li>
          ))}
        </ul>
        <p className="hint">Pages are stored in this browser only. Export the ones you want to keep safe.</p>
      </nav>
      <div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {current ? (
          <PageEditor
            key={current.opening}
            stored={current.page}
            onReady={(save) => (flush.current = save)}
            onSaved={(saved) =>
              setPages((pages) => pages?.map((page) => (page.id === saved.id ? saved : page)))
            }
          />
        ) : (
          <p className="loading">Create a page or open one to start writing.</p>
        )}
      </div>
    </div>
  );
}
