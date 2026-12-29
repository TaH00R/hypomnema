import { parsePage, type Files, type Page, type SiteEntry, type SitePlan } from "@hypomnema/core";
import type { CSSProperties, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { imageData } from "./images";
import { PageView, renderText } from "./PageView";
import { PLAYERS } from "./video";

// Everything comes from the plan, which has no private pages. Do not look for pages in
// `files` in any other way.

/** Holds the style sheets, pictures and player. The plan keeps this address free. */
const ASSETS = "site-files";

/** No scripts, except our player on pages with simulations. Everything comes from the website itself. */
const POLICY =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
  "img-src 'self' data:; media-src 'self' data:; base-uri 'none'; form-action 'none'";
const SCRIPTS = "; script-src 'self' 'wasm-unsafe-eval'";
/** Pages with a video from another site may show that site's player. */
const FRAMES = `; frame-src ${PLAYERS}`;

export interface Styles {
  /** Trusted CSS for all pages, with the theme's fonts inside. */
  theme: string;
  /** Trusted CSS for pages with formulas. */
  math: string;
  /** Trusted script for pages with simulations. */
  player: string;
}

interface Options {
  /** Told about each picture that a page shows, with its file and its place on the website. */
  onImage?: (path: string, target: string) => void;
  /** Puts the styles into the page instead of linking to them. */
  inline?: Styles;
  /** Links name `index.html`, for opening the files without a web server. */
  indexFiles?: boolean;
}

/** The start page and every other page in reading order. */
export function listPages(plan: SitePlan): SiteEntry[] {
  const flatten = (entries: SiteEntry[]): SiteEntry[] =>
    entries.flatMap((entry) => [entry, ...flatten(entry.children)]);
  return [startPage(plan), ...flatten(plan.entries)];
}

const startPage = (plan: SitePlan): SiteEntry =>
  plan.home ?? {
    kind: "module",
    id: null,
    title: plan.title,
    path: "",
    url: "",
    description: null,
    color: plan.color,
    children: [],
  };

/** Builds all files of the website. Of the pictures, only those on public pages are in it. The same input always gives the same text. */
export function renderSite(
  plan: SitePlan,
  files: Files,
  styles: Styles,
  indexFiles = false,
): Files {
  const site: Files = { [`${ASSETS}/site.css`]: styles.theme };
  const onImage = (path: string, target: string) => void (site[target] = files[path]!);
  for (const entry of listPages(plan)) {
    const html = renderSitePage(plan, files, entry.url, { indexFiles, onImage });
    if (usesMath(html)) site[`${ASSETS}/math.css`] = styles.math;
    if (hasSimulation(html)) site[`${ASSETS}/player.js`] = styles.player;
    site[entry.url ? `${entry.url}/index.html` : "index.html"] = html;
  }
  return site;
}

/** Text on a page cannot look like this, because its quotes are escaped. */
const hasSimulation = (html: string) => html.includes(' data-simulation="');
const hasEmbed = (html: string) => html.includes(' class="hyp-embed"');
const usesMath = (html: string) => html.includes('class="katex');

/** Builds the page at `url`, which must be in the plan. */
export function renderSitePage(
  plan: SitePlan,
  files: Files,
  url: string,
  { inline, indexFiles = false, onImage }: Options = {},
): string {
  const pages = listPages(plan);
  const index = pages.findIndex((entry) => entry.url === url);
  const entry = pages[index];
  if (!entry) throw new Error(`there is no page at ${url}`);
  const isStart = url === "";
  const page = entry.kind === "page" ? parsePage(files[entry.path]!) : undefined;

  const up = url === "" ? "./" : "../".repeat(url.split("/").length);
  const link = (target: string) => {
    const path = target.split("/").map(encodeURIComponent).join("/");
    return up + (path && `${path}/`) + (indexFiles ? "index.html" : "");
  };
  const findPage = (id: string) => {
    const target = pages.find((other) => other.kind === "page" && other.id === id);
    return target && link(target.url);
  };
  const findImage = (file: string) => {
    const path = `${plan.assets}/${file}`;
    if (!Object.hasOwn(files, path)) return undefined;
    if (inline) return imageData(path, files[path]!);
    const target = `${ASSETS}/images/${file}`;
    onImage?.(path, target);
    return up + target.split("/").map(encodeURIComponent).join("/");
  };
  // Without the file, the website is as if it had none.
  const logo = plan.logo ? findImage(plan.logo) : undefined;
  /** The chapters around this page, outermost first. */
  const trail = pages.filter(
    ({ kind, url: other }) => kind === "module" && other !== "" && url.startsWith(`${other}/`),
  );
  const section = plan.entries.find((other) => url === other.url || url.startsWith(`${other.url}/`));
  const headings = page ? outline(page) : [];
  const [previous, next] = [pages[index - 1], pages[index + 1]];
  const current = (other: SiteEntry) => (other.url === url ? ("page" as const) : undefined);
  const nameOf = (other: SiteEntry) => (other.url === "" ? plan.title : other.title);

  const numbers = plan.numbered ? numberEntries(plan.entries) : new Map<string, string>();
  const number = numbers.get(url);
  const nameWithNumber = (other: SiteEntry) => {
    const number = numbers.get(other.url);
    return number ? (
      <>
        <span className="number">{number}</span> {other.title}
      </>
    ) : (
      other.title
    );
  };

  const menu = (entries: SiteEntry[]): ReactNode => (
    <ul>
      {entries.map((other) => (
        <li key={other.url} className={other.kind}>
          <a href={link(other.url)} aria-current={current(other)}>
            {nameWithNumber(other)}
          </a>
          {other.children.length > 0 && menu(other.children)}
        </li>
      ))}
    </ul>
  );
  const cards = (entries: SiteEntry[]) => (
    <ul className="cards">
      {entries.map((other) => (
        <li key={other.url} className={other.kind} data-color={other.color}>
          <h2>
            <a href={link(other.url)}>{nameWithNumber(other)}</a>
          </h2>
          {other.description && <p>{other.description}</p>}
          {other.children.length > 0 && (
            <ul>
              {other.children.map((child) => (
                <li key={child.url}>
                  <a href={link(child.url)}>{nameWithNumber(child)}</a>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );

  /** Everything below, chapter by chapter. */
  const contents = (entries: SiteEntry[]): ReactNode => (
    <ul className="contents">
      {entries.map((other) => (
        <li key={other.url} className={other.kind} data-color={other.color}>
          <a href={link(other.url)}>{nameWithNumber(other)}</a>
          {other.description && <p>{other.description}</p>}
          {other.children.length > 0 && contents(other.children)}
        </li>
      ))}
    </ul>
  );
  const overview = (entries: SiteEntry[]) => {
    if (plan.layout === "cards") return cards(entries);
    if (entries.length === 0) return null;
    return (
      <section aria-label="Contents">
        <h2 className="label">Contents</h2>
        {contents(entries)}
      </section>
    );
  };

  const isGuide = plan.layout === "guide";
  const isPaper = plan.layout === "paper";
  // Their other parts lead everywhere already.
  const hasSections = !isGuide && !isPaper && plan.entries.length > 0;
  const outlineView = headings.length > 1 && !isStart && (
    <nav className="outline" aria-label="On this page">
      <p>On this page</p>
      <ul>
        {headings.map(({ id, level, text }) => (
          <li key={id} data-level={level}>
            <a href={`#${id}`}>{text}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
  const authors = plan.authors && <p className="authors">{plan.authors}</p>;
  const title = !isStart && (
    <div className="intro">
      <h1>{nameWithNumber(entry)}</h1>
      {entry.description && <p>{entry.description}</p>}
    </div>
  );

  const body = (
    <>
      <a className="skip" href="#main">
        Skip to the text
      </a>
      <header className="top">
        <a className="brand" href={link("")} aria-current={isStart ? "page" : undefined}>
          {logo && <img src={logo} alt="" />}
          {plan.title}
        </a>
        {hasSections && (
          <nav aria-label="Sections">
            {plan.entries.map((other) => (
              <a
                key={other.url}
                href={link(other.url)}
                data-color={other.color}
                aria-current={current(other) ?? (other === section ? "true" : undefined)}
              >
                {other.title}
              </a>
            ))}
          </nav>
        )}
      </header>
      <div
        className={isStart ? "layout start" : "layout"}
        style={number ? ({ "--number": `"${number}."` } as CSSProperties) : undefined}
      >
        <main id="main">
          {trail.length > 0 && (
            <nav className="trail" aria-label="Where you are">
              {trail.map((other) => (
                <a key={other.url} href={link(other.url)}>
                  {other.title}
                </a>
              ))}
            </nav>
          )}
          {isStart ? (
            <div className="hero">
              <h1>{plan.title}</h1>
              {isPaper && authors}
              {isPaper && plan.description && <h2 className="label">Abstract</h2>}
              {plan.description && <p>{plan.description}</p>}
              {!isPaper && authors}
            </div>
          ) : (
            title
          )}
          {isPaper && outlineView}
          {page && <PageView page={page} titled={false} findPage={findPage} findImage={findImage} canPlay={!inline} />}
          {isStart ? overview(plan.entries) : !page && overview(entry.children)}
          {!isStart && (
            <nav className="turn" aria-label="Previous and next">
              {previous && (
                <a href={link(previous.url)} rel="prev">
                  <span>Previous</span> {nameOf(previous)}
                </a>
              )}
              {next && (
                <a href={link(next.url)} rel="next">
                  <span>Next</span> {nameOf(next)}
                </a>
              )}
            </nav>
          )}
        </main>
        {isGuide && plan.entries.length > 0 && (
          <nav className="side" id="contents" aria-label="All pages">
            {menu(plan.entries)}
          </nav>
        )}
        {!isGuide && !isPaper && !isStart && section && section.children.length > 0 && (
          <nav className="side" id="contents" aria-label={section.title}>
            {menu([section])}
          </nav>
        )}
        {!isPaper && outlineView}
      </div>
      <footer>
        {plan.title}
        {plan.authors && ` · ${plan.authors}`}
      </footer>
    </>
  );
  const content = renderToStaticMarkup(body);
  const css = inline && inline.theme + (usesMath(content) ? inline.math : "");
  // The studio brings the preview to life itself.
  const isLive = !inline && hasSimulation(content);
  const description = entry.description ?? (isStart ? plan.description : "");
  return (
    "<!doctype html>\n" +
    renderToStaticMarkup(
      <html
        lang="en"
        data-theme={plan.theme}
        data-layout={plan.layout}
        data-numbered={plan.numbered || undefined}
        data-color={isStart ? plan.color : entry.color}
      >
        <head>
          <meta charSet="utf-8" />
          <meta httpEquiv="Content-Security-Policy" content={POLICY + (isLive ? SCRIPTS : "") + (hasEmbed(content) ? FRAMES : "")} />
          <meta name="viewport" content="width=device-width" />
          <meta name="referrer" content="strict-origin-when-cross-origin" />
          {plan.authors && <meta name="author" content={plan.authors} />}
          {description && <meta name="description" content={description} />}
          <title>{isStart ? plan.title : `${entry.title} – ${plan.title}`}</title>
          {logo && <link rel="icon" href={logo} />}
          {css === undefined ? (
            <>
              <link rel="stylesheet" href={`${up}${ASSETS}/site.css`} />
              {usesMath(content) && <link rel="stylesheet" href={`${up}${ASSETS}/math.css`} />}
            </>
          ) : (
            <style dangerouslySetInnerHTML={{ __html: css }} />
          )}
          {isLive && <script defer src={`${up}${ASSETS}/player.js`} />}
        </head>
        <body dangerouslySetInnerHTML={{ __html: content }} />
      </html>,
    ) +
    "\n"
  );
}

/** Such as `2.1` for the first page of the second chapter, by address. */
function numberEntries(entries: SiteEntry[], before = ""): Map<string, string> {
  return new Map(
    entries.flatMap(({ url, children }, index) => {
      const number = `${before}${index + 1}`;
      return [[url, number] as const, ...numberEntries(children, `${number}.`)];
    }),
  );
}

/** The larger headings of a page, for its table of contents. */
function outline(page: Page) {
  return page.blocks.flatMap(({ id, type, version, data }) => {
    if (type !== "heading" || version !== 1 || typeof data !== "object" || !data) return [];
    const { level, text } = data as { level?: unknown; text?: Parameters<typeof renderText>[0] };
    const shown = renderText(text);
    return (level === 2 || level === 3) && shown?.length ? [{ id, level, text: shown }] : [];
  });
}
