import type { Files, SitePlan } from "@hypomnema/core";
import { listPages, renderSite, type Styles } from "@hypomnema/renderer/site";
import { useEffect, useState } from "react";
import { errorText } from "./autosave";
import { Dialog } from "./dialogs";
import { gitId, GitHubError, publishSite, readSite, type Link, type Pages, type Site } from "./github";
import { ConnectButton } from "./GitHubDialog";
import { getLink } from "./store";

type Step =
  | { at: "loading" }
  | { at: "signedOut" }
  | { at: "failed"; reason: string }
  | { at: "unlinked" }
  | { at: "review"; link: Link; site: Site; changes: Changes }
  | { at: "done"; link: Link; pages: Pages; text: string };

interface Changes {
  pages: { url: string; title: string; state: "New" | "Changed" | "Same" }[];
  /** Addresses that will be gone. */
  removed: string[];
  /** Anything at all differs, including style sheets. */
  any: boolean;
}

interface Props {
  workspace: string;
  plan: SitePlan;
  files: Files;
  styles: Styles;
  onClose: () => void;
}

/** Shows what becomes public, and publishes it only when the author says so. */
export function PublishDialog({ workspace, plan, files, styles, onClose }: Props) {
  const [step, setStep] = useState<Step>({ at: "loading" });
  const [note, setNote] = useState<string>();
  // As it was when the dialog opened, so that exactly what was reviewed is published.
  const [website] = useState(() => renderSite(plan, files, styles));

  const start = async () => {
    try {
      setStep({ at: "loading" });
      const link = await getLink(workspace);
      if (!link) return setStep({ at: "unlinked" });
      const site = await readSite(link);
      const changes = await compare(plan, website, site);
      if (!changes.any && site.pages.state !== "off") {
        const text = "Your website is up to date.";
        return setStep({ at: "done", link, pages: site.pages, text });
      }
      setStep({ at: "review", link, site, changes });
    } catch (error) {
      if (error instanceof GitHubError && error.code === "signedOut") setStep({ at: "signedOut" });
      else setStep({ at: "failed", reason: errorText(error) });
    }
  };
  useEffect(() => void start(), []);

  const next = async (): Promise<boolean> => {
    if (step.at === "failed") {
      await start();
      return false;
    }
    if (step.at !== "review") return true;
    const { link, site } = step;
    try {
      const { pages } = await publishSite(link, site, website);
      setNote(undefined);
      setStep({ at: "done", link, pages, text: "Your website is published." });
    } catch (error) {
      if (!(error instanceof GitHubError) || error.code !== "stale") throw error;
      setNote("Someone published in the meantime. Nothing was replaced. Please check again.");
      await start();
    }
    return false;
  };

  const action = { failed: "Try again", review: "Publish" }[step.at as string];
  const changed = step.at === "review" && step.changes.pages.filter(({ state }) => state !== "Same");
  return (
    <Dialog
      title={step.at === "loading" ? "Contacting GitHub…" : "Publish website"}
      {...(action && { action })}
      cancel={action ? "Cancel" : "Close"}
      onSubmit={next}
      onClose={onClose}
    >
      {note && <p role="status">{note}</p>}
      {step.at === "signedOut" && <ConnectButton returnTo="publish" onConnected={start} />}
      {step.at === "failed" && (
        <p role="alert" className="error">
          {step.reason}
        </p>
      )}
      {step.at === "unlinked" && (
        <p>
          Your website lives in the same GitHub repository as your lessons. Press “Save to GitHub” first
          to choose one, then publish.
        </p>
      )}
      {step.at === "review" && changed && (
        <>
          <p className="warning">
            Anyone on the internet will be able to read{" "}
            {step.changes.pages.length === 1 ? "this page" : `these ${step.changes.pages.length} pages`}.
          </p>
          <ul className="changes">
            {step.changes.pages.map(({ url, title, state }) => (
              <li key={url}>
                {title} <span className="hint">/{url}</span>
                {step.site.head && state !== "Same" && <span className="tag">{state}</span>}
              </li>
            ))}
          </ul>
          {step.changes.removed.length > 0 && (
            <>
              <p>These disappear from the website, but stay in the repository’s history:</p>
              <ul className="changes">
                {step.changes.removed.map((url) => (
                  <li key={url}>/{url}</li>
                ))}
              </ul>
            </>
          )}
          {changed.length === 0 && step.changes.any && <p>Only the look of the website changes.</p>}
          {step.site.private && (
            <p className="hint">
              Your repository is private, but the website will be public. GitHub offers websites for
              private repositories only in its paid plans.
            </p>
          )}
          <p className="hint">
            It goes to the branch gh-pages of {step.link.owner}/{step.link.name}. Your lessons there are
            not changed.
          </p>
        </>
      )}
      {step.at === "done" && (
        <>
          <p role="status">{step.text}</p>
          {step.pages.state === "on" ? (
            <>
              <a className="button primary" href={step.pages.url} target="_blank" rel="noreferrer">
                Open your website
              </a>
              <p className="hint">Changes can take a few minutes to appear.</p>
            </>
          ) : (
            <TurnOnPages {...step.link} />
          )}
        </>
      )}
    </Dialog>
  );
}

const TurnOnPages = ({ owner, name }: Link) => (
  <>
    <p>If you have not done so before, turn the website on once at GitHub:</p>
    <ol>
      <li>
        Open{" "}
        <a href={`https://github.com/${owner}/${name}/settings/pages`} target="_blank" rel="noreferrer">
          the website settings of {name}
        </a>
        .
      </li>
      <li>Under “Source”, choose “Deploy from a branch”.</li>
      <li>Under “Branch”, choose gh-pages and / (root), then press Save.</li>
    </ol>
    <p className="hint">GitHub shows the address of your website there after a few minutes.</p>
  </>
);

const INDEX = "index.html";

async function compare(plan: SitePlan, website: Files, site: Site): Promise<Changes> {
  const old = new Map(site.files.map(({ path, id }) => [path, id]));
  const same = new Set<string>();
  for (const [path, text] of Object.entries(website)) {
    if (old.get(path) === (await gitId(path, text))) same.add(path);
  }
  const pages = listPages(plan).map(({ url, title }) => {
    const path = url ? `${url}/${INDEX}` : INDEX;
    const state = same.has(path) ? "Same" : old.has(path) ? "Changed" : "New";
    return { url, title: url ? title : "Start page", state } as const;
  });
  const removed = [...old.keys()]
    .filter((path) => path.endsWith(`/${INDEX}`) && !(path in website))
    .map((path) => path.slice(0, -INDEX.length - 1));
  return { pages, removed, any: removed.length > 0 || same.size < Object.keys(website).length };
}
