import type { BlockEdit, JsonValue } from "@hypomnema/core";
import { joinPage } from "@hypomnema/core";
import type { JSONContent } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";

// The only place that knows both our format and Tiptap's (D8).

/** Our mark names are the same as Tiptap's, except `math`, which is a node there. */
const MARKS = ["bold", "code", "italic", "strike"];

type Run = { text: string; marks?: { type: string }[] };
type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Turns block source into an editor node; an `opaque` one if it cannot be shown exactly. */
export function blockToNode(source: string): JSONContent {
  const block = JSON.parse(source) as Fields;
  const attrs = { blockId: block["id"], source };
  const data = block["data"];
  if (block["version"] === 1 && isObject(data)) {
    if (block["type"] === "equation") {
      const { latex, display, label } = data;
      if (
        typeof latex === "string" &&
        typeof display === "boolean" &&
        (label === undefined || typeof label === "string")
      ) {
        return { type: "equation", attrs: { ...attrs, latex, display, label: label ?? "" } };
      }
    }
    const content = textToNodes(data["text"]);
    if (content && block["type"] === "paragraph") return { type: "paragraph", attrs, content };
    const level = data["level"];
    if (content && block["type"] === "heading" && [2, 3, 4, 5, 6].includes(level as number)) {
      return { type: "heading", attrs: { ...attrs, level }, content };
    }
  }
  return { type: "opaque", attrs: { ...attrs, kind: block["type"] } };
}

function textToNodes(text: unknown): JSONContent[] | undefined {
  if (!Array.isArray(text)) return undefined;
  const nodes: JSONContent[] = [];
  for (const run of text as unknown[]) {
    if (!isObject(run) || typeof run["text"] !== "string") return undefined;
    const { text, marks = [], ...unknown } = run;
    if (Object.keys(unknown).length > 0 || !Array.isArray(marks)) return undefined;
    for (const mark of marks as unknown[]) {
      if (!isObject(mark) || Object.keys(mark).length !== 1) return undefined;
      if (!MARKS.includes(mark["type"] as string) && mark["type"] !== "math") return undefined;
    }
    const styled = (marks as { type: string }[]).filter(({ type }) => type !== "math");
    if (styled.length < marks.length) {
      nodes.push({ type: "inlineMath", attrs: { latex: text }, marks: styled });
      continue;
    }
    (text as string).split("\n").forEach((line, index) => {
      if (index > 0) nodes.push({ type: "hardBreak", marks: styled });
      if (line) nodes.push({ type: "text", text: line, marks: styled });
    });
  }
  return nodes;
}

function nodeToText(node: Node): Run[] {
  const runs: Run[] = [];
  node.forEach((child) => {
    const isMath = child.type.name === "inlineMath";
    const text = child.type.name === "hardBreak" ? "\n" : (child.text ?? "");
    const marks = child.marks.map((mark) => ({ type: mark.type.name }));
    if (isMath) marks.push({ type: "math" });
    // Alphabetical, which is the order we store.
    marks.sort((a, b) => (a.type < b.type ? -1 : 1));
    if (isMath) return void runs.push({ text: child.attrs["latex"] as string, marks });
    const last = runs.at(-1);
    if (last && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text += text;
    else runs.push(marks.length ? { text, marks } : { text });
  });
  return runs;
}

export function docToEdits(doc: Node): BlockEdit[] {
  const edits: BlockEdit[] = [];
  doc.forEach((node) => {
    const { blockId: id, source, kind, latex, display, label, level } = node.attrs;
    const edit = (type: string, data: Record<string, JsonValue> | null) =>
      edits.push({ source, id, type, data });
    switch (node.type.name) {
      case "paragraph":
        // `level` is left over when a heading becomes a paragraph.
        return edit("paragraph", { text: nodeToText(node), level: null });
      case "heading":
        return edit("heading", { text: nodeToText(node), level });
      case "equation":
        return edit("equation", { latex, display, label: label || null });
      case "opaque":
        return edit(kind, null);
      default:
        throw new Error(`cannot save a ${node.type.name} block`);
    }
  });
  return edits;
}

const SCRATCH_PAGE = '{"schemaVersion":1,"id":"p","title":"","slug":"p","blocks":[]}';

/** Pasted HTML can claim to be a block. Accept it only if Rust can read it back. */
export function isBlockSource(source: string | null, type: string): source is string {
  if (!source) return false;
  try {
    joinPage(SCRATCH_PAGE, "", [{ source, id: "b", type: "b", data: null }]);
    return blockToNode(source).type === type;
  } catch {
    return false;
  }
}
