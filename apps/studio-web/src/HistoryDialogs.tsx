import { parsePage } from "@hypomnema/core";
import { PageView } from "@hypomnema/renderer";
import { useEffect, useState } from "react";
import { errorText } from "./autosave";
import { ask } from "./ask";
import { Dialog } from "./dialogs";
import { loadImages, type ImagePlace } from "./images";
import {
  clearHistory,
  listDeleted,
  listVersions,
  restoreDeleted,
  restoreVersion,
  type OldVersion,
} from "./store";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

interface PageHistoryProps {
  workspace: string;
  page: { id: string; path: string };
  /** The folder for pictures. */
  assets: string;
  /** Called with the page's contents replaced. */
  onRestored: () => Promise<void>;
  onClose: () => void;
}

/** Shows how a page was before, and brings that back if the author wants. */
export function PageHistoryDialog({ workspace, page, assets, onRestored, onClose }: PageHistoryProps) {
  const [versions, failure] = useLoaded(() => listVersions(workspace, page.id));
  const [chosen, setChosen] = useState<OldVersion>();
  const shown = chosen ?? versions?.[0];
  return (
    <Dialog
      title="Earlier versions"
      {...(shown && { action: "Restore this version" })}
      cancel="Close"
      onSubmit={async () => {
        await restoreVersion(workspace, page.path, shown!);
        await onRestored();
      }}
      onClose={onClose}
    >
      {failure && <p className="error">{failure}</p>}
      {versions?.length === 0 && (
        <p>There are none yet. They are kept by themselves while you change this page.</p>
      )}
      {versions && shown && (
        <div className="versions">
          <fieldset className="choices">
            <legend>Saved</legend>
            {versions.map((version) => (
              <label key={version.key}>
                <input
                  type="radio"
                  name="version"
                  checked={version === shown}
                  onChange={() => setChosen(version)}
                />
                {when.format(version.saved)}
              </label>
            ))}
          </fieldset>
          <section aria-label="This version" tabIndex={0}>
            <OldPage key={shown.key} source={shown.source} place={{ workspace, folder: assets }} />
          </section>
        </div>
      )}
      {shown && <p className="hint">The page as it is now is kept as a version too.</p>}
    </Dialog>
  );
}

function OldPage({ source, place }: { source: string; place: ImagePlace }) {
  const [findImage] = useLoaded(async () => {
    const find = await loadImages(place, parsePage(source));
    // In an object, because React would call a function.
    return { find };
  });
  try {
    return <PageView page={parsePage(source)} {...(findImage && { findImage: findImage.find })} />;
  } catch {
    return <pre>{source}</pre>;
  }
}

interface DeletedProps {
  workspace: string;
  onRestored: (id: string) => Promise<void>;
  onClose: () => void;
}

/** Brings deleted pages back, and shows how much this browser stores. */
export function DeletedDialog({ workspace, onRestored, onClose }: DeletedProps) {
  const [pages, failure, reload] = useLoaded(() => listDeleted(workspace));
  const [storage, , readStorage] = useLoaded(async () => ({
    // Missing on addresses the browser does not trust.
    used: (await navigator.storage?.estimate?.())?.usage,
    kept: await navigator.storage?.persisted?.(),
  }));
  const [chosen, setChosen] = useState<OldVersion>();
  return (
    <Dialog
      title="Deleted pages and storage"
      {...(pages?.length && { action: "Restore page" })}
      cancel="Close"
      ready={chosen !== undefined}
      onSubmit={async () => onRestored(await restoreDeleted(workspace, chosen!))}
      onClose={onClose}
    >
      {failure && <p className="error">{failure}</p>}
      {pages?.length === 0 && <p>No page was deleted.</p>}
      {pages && pages.length > 0 && (
        <fieldset className="choices">
          <legend>Deleted pages</legend>
          {pages.map((page) => (
            <label key={page.key}>
              <input
                type="radio"
                name="page"
                checked={page === chosen}
                onChange={() => setChosen(page)}
              />
              <span>{page.title || "Untitled"}</span>
              <span className="tag">{when.format(page.kept)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {storage && (
        <p className="hint">
          {storage.used !== undefined && `This browser stores ${(storage.used / 1e6).toFixed(1)} MB. `}
          {storage.kept
            ? "It has agreed to keep it."
            : "It may remove it when space runs out, so download backups or save to GitHub."}
        </p>
      )}
      <div className="actions">
        {storage && !storage.kept && navigator.storage?.persist && (
          <button type="button" onClick={() => void navigator.storage.persist().then(readStorage)}>
            Ask to keep it
          </button>
        )}
        <button
          type="button"
          className="danger"
          onClick={async () => {
            const text = "This erases all earlier versions and deleted pages of this workspace. Your pages stay. It cannot be undone.";
            if (!(await ask("Erase history?", text, "Erase"))) return;
            setChosen(undefined);
            void clearHistory(workspace).then(() => (reload(), readStorage()));
          }}
        >
          Erase history…
        </button>
      </div>
    </Dialog>
  );
}

function useLoaded<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>();
  const [failure, setFailure] = useState<string>();
  const run = () => void load().then(setValue, (error) => setFailure(errorText(error)));
  useEffect(run, []);
  return [value, failure, run] as const;
}
