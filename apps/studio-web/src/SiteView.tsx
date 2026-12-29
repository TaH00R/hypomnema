import { planSite, runScene, type Edit, type Files, type Item, type Project, type SitePlan } from "@hypomnema/core";
import { imageData } from "@hypomnema/renderer";
import { mountSimulation } from "@hypomnema/renderer/simulation";
import { listPages, renderSite, renderSitePage, type Styles } from "@hypomnema/renderer/site";
import { pack } from "./backup";
import { ChevronRight, Download, ImagePlus, Monitor, Send, Smartphone } from "lucide-react";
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
import { prepareImage } from "./images";
import { brokerUrl } from "./github";
import { PublishDialog } from "./PublishDialog";
import { siteStyles } from "./siteStyles";
import { addImage, readFiles } from "./store";
import { flatten } from "./tree";

const LAYOUTS = [
  ["cards", "Cards", "A card for each chapter. Good for courses"],
  ["list", "Contents list", "Everything listed on the first page. Good for notes"],
  ["guide", "Guide", "A menu of all pages stays beside the text. Good for manuals"],
  ["paper", "Research paper", "One column that opens with a summary. Good for articles"],
] as const;

/** A drawing of each layout: filled boxes on 60 × 36. */
const SKETCHES: Record<string, string> = {
  cards: "M8 5h22v4H8zM8 14h13v17H8zM24 14h13v17H24zM40 14h12v17H40z",
  list: "M8 5h22v4H8zM8 14h34v3H8zM13 20h30v2H13zM13 25h24v2H13zM13 30h27v2H13z",
  guide: "M6 5h12v3H6zM6 11h12v2H6zM6 16h12v2H6zM6 21h12v2H6zM6 26h12v2H6zM24 5h18v4H24zM24 14h30v2H24zM24 19h30v2H24zM24 24h30v2H24zM24 29h20v2H24z",
  paper: "M19 5h22v4H19zM24 11h12v2H24zM15 17h30v2H15zM15 21h30v2H15zM15 25h30v2H15zM15 29h20v2H15z",
};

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
    const { theme, color, layout, numbered, logo } = site;
    edit({ type: "setSite", theme, color, layout, numbered, logo, description, authors, ...part });
  };

  const setLogo = async (file: File) => {
    try {
      setError(undefined);
      // Sharp on any screen, and small, because every page shows it.
      const { name, source } = await prepareImage(file, 512);
      setSite({ logo: await addImage(workspace, project.layout.assets, name, source) });
    } catch (error) {
      setError(`Logo not added: ${errorText(error)}`);
    }
  };
  const logoPath = `${project.layout.assets}/${site.logo}`;
  const logo = site.logo ? built?.files[logoPath] : undefined;

  const pages = flatten(children).filter(({ item }) => item.kind === "page" && item.id);
  const shown = pages.filter(({ item }) => item.public).length;
  const problems = built?.plan.problems ?? [];
  const ready = built !== undefined && problems.length === 0;

  const save = () => {
    if (!built) return;
    const { plan, files, styles } = built;
    const all = renderSite(plan, files, styles, true);
    download("website.zip", "application/zip", pack(all)).catch((error) => setError(errorText(error)));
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
          <div className="row heading">
            <h2>Pages</h2>
            {pages.length > 1 && (
              <button
                className="quiet"
                onClick={() =>
                  edit({
                    type: "setPublic",
                    paths: pages.map(({ item }) => item.path),
                    public: shown < pages.length,
                  })
                }
              >
                {shown < pages.length ? "Select all" : "Select none"}
              </button>
            )}
          </div>
          <p className="hint" role="status">
            {shown} of {pages.length} {pages.length === 1 ? "page is" : "pages are"} on the website. The rest
            stay private.
          </p>
          <PageChoice items={children} onEdit={edit} />
          <fieldset className="tiles layouts">
            <legend>
              <h2>Layout</h2>
            </legend>
            {LAYOUTS.map(([layout, name]) => (
              <label key={layout}>
                <input
                  type="radio"
                  name="layout"
                  checked={site.layout === layout}
                  onChange={() => setSite({ layout })}
                />
                <svg viewBox="0 0 60 36" aria-hidden>
                  <path d={SKETCHES[layout]} />
                </svg>
                {name}
              </label>
            ))}
            <p className="hint">{LAYOUTS.find(([layout]) => layout === site.layout)?.[2]}</p>
          </fieldset>
          <label className="check">
            <input
              type="checkbox"
              checked={site.numbered}
              onChange={({ target }) => setSite({ numbered: target.checked })}
            />
            Number chapters and sections
          </label>
          <fieldset className="tiles looks-like">
            <legend>
              <h2>Theme</h2>
            </legend>
            {THEMES.map(([theme, name]) => (
              <label key={theme}>
                <input
                  type="radio"
                  name="theme"
                  checked={site.theme === theme}
                  onChange={() => setSite({ theme })}
                />
                <span className={`letters ${theme}`} aria-hidden>
                  Aa
                </span>
                {name}
              </label>
            ))}
            <p className="hint">{THEMES.find(([theme]) => theme === site.theme)?.[2]}</p>
          </fieldset>
          <ColorField legend="Color" value={site.color} onChange={(color) => setSite({ color: color! })} />
          <p className="hint">Chapters can have their own color: press ⋯ beside a chapter.</p>
          <h2>Logo</h2>
          <div className="row logo">
            {logo !== undefined && <img src={imageData(logoPath, logo)} alt="Your logo" />}
            <label className="button">
              <ImagePlus aria-hidden /> {site.logo ? "Change" : "Choose a picture"}
              <input
                type="file"
                aria-label="Choose a logo"
                accept="image/*"
                onChange={({ target }) => {
                  const [file] = target.files ?? [];
                  target.value = "";
                  if (file) void setLogo(file);
                }}
              />
            </label>
            {site.logo && (
              <button className="quiet" onClick={() => setSite({ logo: "" })}>
                Remove
              </button>
            )}
          </div>
          <p className="hint">Shown beside the title and in the browser tab. Square PNG or SVG pictures work best.</p>
          <h2>About</h2>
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

interface PageChoiceProps {
  items: Item[];
  onEdit: (edit: Edit) => void;
  nested?: boolean;
}

/** The page list with a checkbox for everything that can be on the website. */
function PageChoice({ items, onEdit, nested = false }: PageChoiceProps) {
  return (
    <ul className="page-choice">
      {items.map((item) => (
        <Choice key={item.path} item={item} onEdit={onEdit} nested={nested} />
      ))}
    </ul>
  );
}

function Choice({ item, onEdit, nested }: { item: Item; onEdit: (edit: Edit) => void; nested: boolean }) {
  const pages = flatten([item])
    .map(({ item }) => item)
    .filter(({ kind, id }) => kind === "page" && id);
  const on = pages.filter((page) => page.public).length;
  // Chapters in chapters start folded, so that a long course is easy to look over. Partly
  // chosen ones do not: they are the ones to look at.
  const [open, setOpen] = useState(!nested || (on > 0 && on < pages.length));
  if (pages.length === 0) return null;
  const name = item.title || "Untitled";
  const isChapter = item.kind === "module";
  return (
    <li>
      <div className="row">
        {isChapter && (
          <button
            className="quiet fold"
            aria-label={`Pages in ${name}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight aria-hidden />
          </button>
        )}
        <label className={item.kind} title={name}>
          <input
            type="checkbox"
            aria-label={name}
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
          <span className="name">{name}</span>
          {isChapter && (
            <span className="count" title={`${on} of ${pages.length} on the website`}>
              {on}/{pages.length}
            </span>
          )}
        </label>
      </div>
      {open && item.children.length > 0 && <PageChoice items={item.children} onEdit={onEdit} nested />}
    </li>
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
