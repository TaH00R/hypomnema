import type { Block, JsonValue, Page } from "@hypomnema/core";
import { Fragment, type ReactNode } from "react";
import { renderEquation } from "./equation";

// Preview and published pages both come from here, so nothing in this file may depend on
// where it runs: no effects, no browser APIs, no clock or random values.

/** A page as readers see it. `titled` is false where the title is already shown above. */
export function PageView({ page, titled = true }: { page: Page; titled?: boolean }) {
  return (
    <article className="hyp-page">
      {titled && <h1>{page.title}</h1>}
      {page.blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </article>
  );
}

type Fields = { [key: string]: JsonValue };

const isObject = (value: JsonValue | undefined): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function BlockView({ block }: { block: Block }) {
  const { id, type, version } = block;
  const data = isObject(block.data) ? block.data : {};
  if (version === 1) {
    if (type === "equation" && typeof data["latex"] === "string") {
      return <Equation id={id} latex={data["latex"]} display={data["display"] !== false} />;
    }
    const text = renderText(data["text"]);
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
export function renderText(text: JsonValue | undefined): ReactNode[] | undefined {
  if (!Array.isArray(text)) return undefined;
  const nodes: ReactNode[] = [];
  for (const run of text) {
    if (!isObject(run) || typeof run["text"] !== "string") return undefined;
    const marks = Array.isArray(run["marks"]) ? run["marks"] : [];
    const has = (mark: string) => marks.some((m) => isObject(m) && m["type"] === mark);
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
    nodes.push(<Fragment key={nodes.length}>{node}</Fragment>);
  }
  return nodes;
}
