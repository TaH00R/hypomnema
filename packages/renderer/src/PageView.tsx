import { runScene, type Block, type JsonValue, type Page } from "@hypomnema/core";
import { Fragment, type ReactNode } from "react";
import { renderEquation } from "./equation";
import type { FindImage } from "./images";
import { isValidLink } from "./links";
import { readVideoLink } from "./video";
import { isEmpty, readSimulation, simulationHtml, type Simulation } from "./simulation";

// Preview and published pages both come from here, so nothing in this file may depend on
// where it runs: no effects, no browser APIs, no clock or random values.

/** The address of the page with this ID, or `undefined` if readers cannot open it. */
export type FindPage = (id: string) => string | undefined;

interface Props {
  page: Page;
  /** `false` where the title is already shown above. */
  titled?: boolean;
  /** Without it, links to other pages are shown as plain text. */
  findPage?: FindPage;
  /** Without it, the descriptions of pictures are shown instead. */
  findImage?: FindImage;
  /** Whether videos on other sites can play here. Otherwise they are links. */
  canPlay?: boolean;
}

/** A page as readers see it. */
export function PageView({
  page,
  titled = true,
  findPage = () => undefined,
  findImage = () => undefined,
  canPlay = false,
}: Props) {
  return (
    <article className="hyp-page">
      {titled && <h1>{page.title}</h1>}
      {page.blocks.map((block, index) => (
        <BlockView key={index} block={block} findPage={findPage} findImage={findImage} canPlay={canPlay} />
      ))}
    </article>
  );
}

type Fields = { [key: string]: JsonValue };

const isObject = (value: JsonValue | undefined): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface BlockProps {
  block: Block;
  findPage: FindPage;
  findImage: FindImage;
  canPlay: boolean;
}

function BlockView({ block, findPage, findImage, canPlay }: BlockProps) {
  const { id, type, version } = block;
  const data = isObject(block.data) ? block.data : {};
  if (version === 1) {
    if (type === "equation" && typeof data["latex"] === "string") {
      return <Equation id={id} latex={data["latex"]} display={data["display"] !== false} />;
    }
    if (type === "image" && typeof data["file"] === "string") {
      return <Picture id={id} data={data} src={findImage(data["file"])} />;
    }
    if (type === "video") {
      // Authors may not have chosen one yet.
      if (data["file"] === undefined && data["url"] === undefined) return null;
      const src = typeof data["file"] === "string" ? findImage(data["file"]) : undefined;
      return <Video id={id} data={data} src={src} canPlay={canPlay} />;
    }
    if (type === "simulation") {
      const scene = readSimulation(data);
      if (scene) return <SimulationFigure id={id} scene={scene} />;
    }
    if (type === "divider") return <hr id={id} />;
    if (type === "code" && typeof data["code"] === "string") {
      return (
        // Focusable, because long lines scroll.
        <pre id={id} tabIndex={0}>
          <code>{data["code"]}</code>
        </pre>
      );
    }
    if (type === "list") {
      const list = renderList(data, findPage, id);
      if (list) return list;
    }
    if (type === "table") {
      const table = renderTable(data, findPage);
      if (table) {
        return (
          <div id={id} className="hyp-table" tabIndex={0}>
            {table}
          </div>
        );
      }
    }
    const text = renderText(data["text"], findPage);
    if (text && type === "quote") return <blockquote id={id}>{text}</blockquote>;
    const kind = data["kind"];
    if (text && type === "callout" && typeof kind === "string" && Object.hasOwn(CALLOUTS, kind)) {
      const title = typeof data["title"] === "string" ? data["title"].trim() : "";
      return (
        <div id={id} className="hyp-callout" data-kind={kind}>
          <p>
            <strong>{CALLOUTS[kind as Callout]}</strong>
            {title && ` (${title})`}
          </p>
          <p>{text}</p>
        </div>
      );
    }
    if (text && type === "paragraph") {
      // Authors leave empty paragraphs behind while editing; readers should not see gaps.
      return text.length > 0 ? <p id={id}>{text}</p> : null;
    }
    const level = data["level"];
    if (text && type === "heading" && [2, 3, 4, 5, 6].includes(level as number)) {
      const Heading = `h${level as 2 | 3 | 4 | 5 | 6}` as const;
      return <Heading id={id}>{text}</Heading>;
    }
  }
  return (
    <p id={id} className="hyp-unsupported">
      This part of the page (“{type}”) cannot be shown here.
    </p>
  );
}

/** A picture of it. `mountSimulation` can then make it live. */
function SimulationFigure({ id, scene }: { id: string; scene: Simulation }) {
  if (isEmpty(scene)) return null;
  return (
    <figure
      id={id}
      className="hyp-simulation"
      data-simulation={JSON.stringify(scene)}
      dangerouslySetInnerHTML={{ __html: simulationHtml(scene, runScene, id) }}
    />
  );
}

function Picture({ id, data, src }: { id: string; data: Fields; src: string | undefined }) {
  const text = (field: string) => (typeof data[field] === "string" ? data[field] : "");
  const pixels = (field: string) => (typeof data[field] === "number" ? data[field] : undefined);
  const caption = text("caption").trim();
  return (
    <figure id={id} className="hyp-image" data-size={text("size") || undefined}>
      {src ? (
        <img src={src} alt={text("alt")} width={pixels("width")} height={pixels("height")} />
      ) : (
        <p className="hyp-unsupported">This picture is missing. {text("alt")}</p>
      )}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

interface VideoProps {
  id?: string;
  data: Fields;
  /** Of a file in the assets folder. */
  src: string | undefined;
  canPlay: boolean;
}

/** A video file, or a video on another site, which is asked for nothing before the reader opens it. */
export function Video({ id, data, src, canPlay }: VideoProps) {
  const text = (field: string) => (typeof data[field] === "string" ? data[field] : "");
  const pixels = (field: string) => (typeof data[field] === "number" ? data[field] : undefined);
  const caption = text("caption").trim();
  const title = text("title").trim() || "Video";
  const url = text("url");
  const embed = readVideoLink(url);
  return (
    <figure id={id} className="hyp-video">
      {src ? (
        <video src={src} aria-label={title} width={pixels("width")} height={pixels("height")} controls playsInline preload="metadata" />
      ) : embed && canPlay ? (
        // Browsers do not load a lazy frame while it is folded away, so this needs no script.
        <details className="hyp-embed">
          <summary>
            <span>{title}</span>
            <small>Plays from {embed.site}</small>
          </summary>
          <iframe
            src={embed.player}
            title={title}
            loading="lazy"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          />
        </details>
      ) : isValidLink(url) ? (
        <p className="hyp-video-link">
          <a href={url}>{title}</a> ({embed?.site ?? "video"})
        </p>
      ) : (
        <p className="hyp-unsupported">This video is missing. {title}</p>
      )}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** The kinds of boxes that Rust knows, with their labels. */
export const CALLOUTS = {
  note: "Note",
  tip: "Tip",
  warning: "Warning",
  definition: "Definition",
  theorem: "Theorem",
  proof: "Proof",
  example: "Example",
};
export type Callout = keyof typeof CALLOUTS;

function renderList(list: Fields, findPage: FindPage, id?: string): ReactNode {
  const { style, start, items } = list;
  if (!Array.isArray(items)) return undefined;
  const isCheck = style === "check";
  const rows = items.map((item, index) => {
    const text = isObject(item) ? renderText(item["text"], findPage) : undefined;
    if (!text || !isObject(item)) return undefined;
    const inner = isObject(item["list"]) && renderList(item["list"], findPage);
    return (
      <li key={index}>
        {isCheck && (
          <span role="img" aria-label={item["checked"] === true ? "done" : "not done"}>
            {item["checked"] === true ? "☑" : "☐"}
          </span>
        )}
        {isCheck && " "}
        {text}
        {inner}
      </li>
    );
  });
  if (rows.includes(undefined)) return undefined;
  if (style === "number") {
    return (
      <ol id={id} start={typeof start === "number" && start !== 1 ? start : undefined}>
        {rows}
      </ol>
    );
  }
  return (
    <ul id={id} className={isCheck ? "hyp-check" : undefined}>
      {rows}
    </ul>
  );
}

function renderTable({ rows, header, align }: Fields, findPage: FindPage): ReactNode {
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const cells = rows.map((row) =>
    Array.isArray(row) ? row.map((cell) => renderText(cell, findPage)) : [undefined],
  );
  if (cells.flat().includes(undefined)) return undefined;
  const alignOf = (column: number) => {
    const side = Array.isArray(align) ? align[column] : undefined;
    return side === "left" || side === "center" || side === "right" ? side : undefined;
  };
  const [first, ...rest] = cells;
  return (
    <table>
      {header === true && (
        <thead>
          <tr>
            {first!.map((cell, column) => (
              <th key={column} scope="col" data-align={alignOf(column)}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {(header === true ? rest : cells).map((row, index) => (
          <tr key={index}>
            {row.map((cell, column) => (
              <td key={column} data-align={alignOf(column)}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Equation({ id, latex, display }: { id: string; latex: string; display: boolean }) {
  if (latex.trim() === "") return null;
  const result = renderEquation(latex, display);
  if ("error" in result) {
    return (
      <p id={id} className="hyp-equation">
        <code>{latex}</code>
      </p>
    );
  }
  return <div id={id} className="hyp-equation" dangerouslySetInnerHTML={{ __html: result.html }} />;
}

function InlineMath({ latex }: { latex: string }) {
  if (latex.trim() === "") return null;
  const result = renderEquation(latex, false);
  if ("error" in result) return <code>{latex}</code>;
  return <span dangerouslySetInnerHTML={{ __html: result.html }} />;
}

/** Innermost first. Text in a style we do not know is still shown, without the style. */
const MARKS = [
  ["code", "code"],
  ["strike", "s"],
  ["italic", "em"],
  ["bold", "strong"],
] as const;

/** Returns `undefined` if the text is malformed. */
export function renderText(
  text: JsonValue | undefined,
  findPage: FindPage = () => undefined,
): ReactNode[] | undefined {
  if (!Array.isArray(text)) return undefined;
  /** Neighbors with the same link become one link. */
  const groups: { href: string | undefined; nodes: ReactNode[] }[] = [];
  for (const run of text) {
    if (!isObject(run) || typeof run["text"] !== "string") return undefined;
    const marks = Array.isArray(run["marks"]) ? run["marks"].filter(isObject) : [];
    const has = (name: string) => marks.some(({ type }) => type === name);
    let node: ReactNode = has("math") ? (
      <InlineMath latex={run["text"]} />
    ) : (
      run["text"].split("\n").map((line, index) => (
        <Fragment key={index}>
          {index > 0 && <br />}
          {line}
        </Fragment>
      ))
    );
    for (const [mark, Tag] of MARKS) {
      if (has(mark)) node = <Tag>{node}</Tag>;
    }
    const target = marks.find(({ type }) => type === "link")?.["href"];
    const href = typeof target === "string" ? resolve(target, findPage) : undefined;
    if (groups.length === 0 || groups.at(-1)!.href !== href) groups.push({ href, nodes: [] });
    const { nodes } = groups.at(-1)!;
    nodes.push(<Fragment key={nodes.length}>{node}</Fragment>);
  }
  return groups.map(({ href, nodes }, index) =>
    href === undefined ? <Fragment key={index}>{nodes}</Fragment> : <a key={index} href={href}>{nodes}</a>,
  );
}

/** Bad links, and links to pages that readers cannot open, are left out; their text stays. */
function resolve(href: string, findPage: FindPage): string | undefined {
  if (!isValidLink(href)) return undefined;
  return href.startsWith("page:") ? findPage(href.slice("page:".length)) : href;
}
