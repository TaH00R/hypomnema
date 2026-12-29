import { planSite, runScene, type Edit, type Files, type Item, type Project, type SitePlan } from "@hypomnema/core";
import { mountSimulation } from "@hypomnema/renderer/simulation";
import { listPages, renderSite, renderSitePage, type Styles } from "@hypomnema/renderer/site";
import { pack } from "./backup";
import { Download, Monitor, Send, Smartphone } from "lucide-react";
import {
  startTransition,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { errorText } from "./autosave";
import { ColorField } from "./ColorField";
import { download } from "./download";
import { brokerUrl } from "./github";
import { PublishDialog } from "./PublishDialog";
import { siteStyles } from "./siteStyles";
import { readFiles } from "./store";
import { flatten } from "./tree";

const LAYOUTS = [
  ["cards", "Cards", "A card for each chapter. Good for courses"],
  ["list", "Contents list", "Everything listed on the first page. Good for notes"],
  ["guide", "Guide", "A menu of all pages stays beside the text. Good for manuals"],
  ["paper", "Research paper", "One column that opens with a summary. Good for articles"],
] as const;

const THEMES = [
  ["modern", "Modern", "Clean, with soft cards"],
  ["minimal", "Minimal", "Only text and space"],
  ["textbook", "Textbook", "Serif, with numbered chapters"],
  ["technical", "Technical", "Monospaced and square"],
  ["vivid", "Vivid", "Bold, filled with color"],
] as const;

interface Props {
  workspace: string;
  /** Changes whenever the files may have changed. */
  project: Project;
  lead: ReactNode;
  /** Starts with the publish dialog open. */
  publishing: boolean;
  onEdit: (edit: Edit) => Promise<void>;
}

type Choices = Pick<Project, "site" | "children">;

/** The choices as they will be after an edit. */
function choose(choices: Choices, edit: Edit): Choices {
  if (edit.type === "setSite") {
    const { type: _, ...site } = edit;
    return { ...choices, site };
  }
  if (edit.type !== "setPublic") return choices;
  const change = (items: Item[]): Item[] =>
    items.map((item) => ({
      ...item,
      public: edit.paths.includes(item.path) ? edit.public : item.public,
      children: change(item.children),
    }));
  return { ...choices, children: change(choices.children) };
}

/** Decides what is on the website and how it looks, beside a live preview. */
export function SiteView({ workspace, project, lead, publishing, onEdit }: Props) {
  // Shown before they are stored, so that a quick second choice builds on the first.
  const [{ site, children }, showChoice] = useOptimistic<Choices, Edit>(project, choose);
  const [error, setError] = useState<string>();
  const [description, setDescription] = useState(site.description);
  const [authors, setAuthors] = useState(site.authors);
  const [built, setBuilt] = useState<{ plan: SitePlan; files: Files; styles: Styles }>();
  const [phone, setPhone] = useState(false);
  const [publish, setPublish] = useState(publishing);

  useEffect(() => {
    let current = true;
    void (async () => {
      const files = await readFiles(workspace);
      const plan = planSite(files);
      const styles = await siteStyles(plan.theme);
      if (current) setBuilt({ plan, files, styles });
    })().catch((error) => current && setError(errorText(error)));
    return () => void (current = false);
  }, [workspace, project]);

  const edit = (edit: Edit) =>
    startTransition(async () => {
      showChoice(edit);
      try {
        await onEdit(edit);
        setError(undefined);
      } catch (error) {
        setError(errorText(error));
      }
    });
  const setSite = (part: Partial<Project["site"]>) => {
    const { theme, color, layout, numbered } = site;
    edit({ type: "setSite", theme, color, layout, numbered, description, authors, ...part });
  };

  const pages = flatten(children).filter(({ item }) => item.kind === "page" && item.id);
  const shown = pages.filter(({ item }) => item.public).length;
  const problems = built?.plan.problems ?? [];
  const ready = built !== undefined && problems.length === 0;

  const save = () => {
    if (!built) return;
    const { plan, files, styles } = built;
    const all = renderSite(plan, files, styles, true);
    download("website.zip", "application/zip", pack(all));
  };

  return (
    <main className="site">
      <div className="bar">
        {lead}
        <fieldset className="segments">
          <legend className="hidden">Preview size</legend>
          <label title="Computer">
            <input type="radio" name="size" aria-label="Computer" checked={!phone} onChange={() => setPhone(false)} />
            <Monitor aria-hidden />
          </label>
          <label title="Phone">
            <input type="radio" name="size" aria-label="Phone" checked={phone} onChange={() => setPhone(true)} />
            <Smartphone aria-hidden />
          </label>
        </fieldset>
        <button disabled={!ready} onClick={save}>
          <Download aria-hidden /> Download
        </button>
        {brokerUrl && (
          <button className="primary" disabled={!ready} onClick={() => setPublish(true)}>
            <Send aria-hidden /> Publish…
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {publish && built && ready && (
        <PublishDialog workspace={workspace} {...built} onClose={() => setPublish(false)} />
      )}
      <div className="site-columns">
        <section className="site-settings" aria-label="Website settings">
          <h2>Pages</h2>
          <p className="hint" role="status">
            {shown} of {pages.length} {pages.length === 1 ? "page is" : "pages are"} on the website. All
            others stay private. A page named “Home” opens the website.
          </p>
          <PageChoice items={children} onEdit={edit} />
          <h2>Layout</h2>
          <fieldset className="choices themes">
            <legend>Arrange pages as</legend>
            {LAYOUTS.map(([layout, name, about]) => (
              <label key={layout}>
                <input
                  type="radio"
                  name="layout"
                  checked={site.layout === layout}
                  onChange={() => setSite({ layout })}
                />
                <span>
                  <strong>{name}</strong>
                  <span className="hint">{about}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="check">
            <input
              type="checkbox"
              checked={site.numbered}
              onChange={({ target }) => setSite({ numbered: target.checked })}
            />
            Number chapters and sections
          </label>
          <h2>Style</h2>
          <fieldset className="choices themes">
            <legend>Theme</legend>
            {THEMES.map(([theme, name, about]) => (
              <label key={theme}>
                <input
                  type="radio"
                  name="theme"
                  checked={site.theme === theme}
                  onChange={() => setSite({ theme })}
                />
                <span>
                  <strong>{name}</strong>
                  <span className="hint">{about}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <ColorField legend="Color" value={site.color} onChange={(color) => setSite({ color: color! })} />
          <p className="hint">Chapters can have their own color: press ⋯ beside a chapter.</p>
          <label className="field">
            {site.layout === "paper" ? "Abstract" : "Short description"}
            <textarea
              rows={3}
              maxLength={site.layout === "paper" ? 2000 : 300}
              placeholder="What will readers learn here?"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onBlur={() => description.trim() !== site.description && setSite({})}
            />
          </label>
          <label className="field">
            Authors
            <input
              maxLength={300}
              placeholder="Names, if you want to show them"
              value={authors}
              onChange={(event) => setAuthors(event.target.value)}
              onBlur={() => authors.trim() !== site.authors && setSite({})}
            />
          </label>
        </section>
        <section className="site-preview" aria-label="Preview">
          {built && ready ? (
            <Preview {...built} phone={phone} />
          ) : (
            <div className="empty">
              <h2>{built ? "Nothing to show yet" : "Building the preview…"}</h2>
              {shown === 0 && pages.length > 0 && <p>Tick the pages you want on your website.</p>}
              {pages.length === 0 && <p>Write a page first, then choose it here.</p>}
              {shown > 0 &&
                problems.map((problem) => (
                  <p key={problem} className="error">
                    {problem}
                  </p>
                ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/** The page list with a checkbox for everything that can be on the website. */
function PageChoice({ items, onEdit }: { items: Item[]; onEdit: (edit: Edit) => void }) {
  return (
    <ul className="page-choice">
      {items.map((item) => {
        const pages = flatten([item])
          .map(({ item }) => item)
          .filter(({ kind, id }) => kind === "page" && id);
        const on = pages.filter((page) => page.public).length;
        if (pages.length === 0) return null;
        return (
          <li key={item.path}>
            <label className={item.kind}>
              <input
                type="checkbox"
                checked={on === pages.length}
                ref={(box) => {
                  if (box) box.indeterminate = on > 0 && on < pages.length;
                }}
                onChange={({ target }) =>
                  onEdit({
                    type: "setPublic",
                    paths: pages.map(({ path }) => path),
                    public: target.checked,
                  })
                }
              />
              {item.title || "Untitled"}
            </label>
            {item.children.length > 0 && <PageChoice items={item.children} onEdit={onEdit} />}
          </li>
        );
      })}
    </ul>
  );
}

interface PreviewProps {
  plan: SitePlan;
  files: Files;
  styles: Styles;
  phone: boolean;
}

/** The real website in a frame. It has no scripts; clicks on links are followed here. */
function Preview({ plan, files, styles, phone }: PreviewProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [wanted, setUrl] = useState("");
  const pages = listPages(plan);
  const url = pages.some((page) => page.url === wanted) ? wanted : "";
  const html = useMemo(
    () => renderSitePage(plan, files, url, { inline: styles }),
    [plan, files, styles, url],
  );

  const onLoad = () => {
    const page = frame.current?.contentDocument;
    if (!page) return;
    for (const figure of page.querySelectorAll<HTMLElement>("[data-simulation]")) mountSimulation(figure, runScene);
    const follow = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a");
      const target = link?.getAttribute("href");
      if (!target) return;
      event.preventDefault();
      if (target.startsWith("#")) {
        page.getElementById(target.slice(1))?.scrollIntoView();
        return;
      }
      const from = url && `${url.split("/").map(encodeURIComponent).join("/")}/`;
      const { pathname } = new URL(target, `http://preview/${from}`);
      setUrl(decodeURIComponent(pathname.slice(1).replace(/\/$/, "")));
    };
    page.addEventListener("click", follow);
    page.addEventListener("auxclick", follow);
  };

  return (
    <iframe
      ref={frame}
      title="Website preview"
      className={phone ? "phone" : undefined}
      // Same origin only so that the studio can follow links. Scripts stay forbidden, which
      // is what makes that safe: the two together would undo the sandbox.
      sandbox="allow-same-origin"
      srcDoc={html}
      onLoad={onLoad}
    />
  );
}
