import type { BlockEdit, JsonValue } from "@hypomnema/core";
import { joinPage } from "@hypomnema/core";
import type { JSONContent } from "@tiptap/core";
import { CALLOUTS, isValidLink } from "@hypomnema/renderer";
import { readSimulation } from "@hypomnema/renderer/simulation";
import type { Node } from "@tiptap/pm/model";
import { newId } from "./ids";

// The only place that knows both our format and Tiptap's (D8).

/** Our mark names are the same as Tiptap's, except `math`, which is a node there. */
const MARKS = ["bold", "code", "italic", "link", "strike"];

type Mark = { type: string; href?: string };
type Run = { text: string; marks?: Mark[] };
type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
/** Anything else inside would be lost in the editor. Not needed for a block's own fields. */
const hasOnly = (value: Fields, ...known: string[]) =>
  Object.keys(value).every((key) => known.includes(key));

/** Turns block source into an editor node; an `opaque` one if it cannot be shown exactly. */
export function blockToNode(source: string): JSONContent {
  const block = JSON.parse(source) as Fields;
  const attrs = { blockId: block["id"], source };
  const data = block["data"];
  const node = block["version"] === 1 && isObject(data) && dataToNode(block["type"], data);
  return node
    ? { ...node, attrs: { ...node.attrs, ...attrs } }
    : { type: "opaque", attrs: { ...attrs, kind: block["type"] } };
}

function dataToNode(type: unknown, data: Fields): JSONContent | undefined {
  const content = textToNodes(data["text"]);
  switch (type) {
    case "paragraph":
    case "quote":
      return content && { type, content };
    case "heading": {
      const level = data["level"];
      const known = [2, 3, 4, 5, 6].includes(level as number);
      return content && known ? { type, attrs: { level }, content } : undefined;
    }
    case "callout": {
      const { kind, title } = data;
      if (!content || !isText(kind) || !Object.hasOwn(CALLOUTS, kind)) return undefined;
      if (title !== undefined && !isText(title)) return undefined;
      return { type, attrs: { kind, title: title ?? "" }, content };
    }
    case "equation": {
      const { latex, display, label } = data;
      if (!isText(latex) || typeof display !== "boolean") return undefined;
      if (label !== undefined && !isText(label)) return undefined;
      return { type, attrs: { latex, display, label: label ?? "" } };
    }
    case "code": {
      const { code, language } = data;
      if (!isText(code) || (language !== undefined && !isText(language))) return undefined;
      const text = code ? [{ type: "text", text: code }] : [];
      return { type: "codeBlock", attrs: { language: language ?? "" }, content: text };
    }
    case "image": {
      const { file, alt, caption, size, width, height } = data;
      if (!isText(file) || !isText(alt)) return undefined;
      if (caption !== undefined && !isText(caption)) return undefined;
      if (![undefined, "small", "medium"].includes(size as string | undefined)) return undefined;
      const attrs = { file, alt, caption: caption ?? "", size: size ?? "", width, height };
      return { type, attrs };
    }
    case "video": {
      const { file, url, title, caption, width, height } = data;
      if (!isText(title) || (caption !== undefined && !isText(caption))) return undefined;
      if (file !== undefined && url !== undefined) return undefined;
      if (!isText(file ?? "") || !isText(url ?? "")) return undefined;
      return { type, attrs: { file: file ?? "", url: url ?? "", title, caption: caption ?? "", width, height } };
    }
    case "simulation":
      return readSimulation(data) && { type, attrs: { scene: data } };
    case "divider":
      return { type: "horizontalRule" };
    case "list":
      return listToNode(data);
    case "table":
      return tableToNode(data);
    default:
      return undefined;
  }
}

const LISTS: Record<string, string> = { bullet: "bulletList", number: "orderedList", check: "taskList" };

function listToNode({ style, start, items }: Fields): JSONContent | undefined {
  if (!isText(style) || !Object.hasOwn(LISTS, style)) return undefined;
  if (!Array.isArray(items) || items.length === 0) return undefined;
  if (start !== undefined && (style !== "number" || !Number.isSafeInteger(start))) return undefined;
  const isCheck = style === "check";
  const content: JSONContent[] = [];
  for (const item of items as unknown[]) {
    if (!isObject(item) || !hasOnly(item, "text", "list", ...(isCheck ? ["checked"] : []))) {
      return undefined;
    }
    const text = textToNodes(item["text"]);
    if (!text) return undefined;
    const parts: JSONContent[] = [{ type: "paragraph", content: text }];
    const inner = item["list"];
    if (inner !== undefined) {
      if (!isObject(inner) || !hasOnly(inner, "style", "start", "items")) return undefined;
      const list = listToNode(inner);
      if (!list) return undefined;
      parts.push(list);
    }
    if (!isCheck) content.push({ type: "listItem", content: parts });
    else if (typeof item["checked"] !== "boolean") return undefined;
    else content.push({ type: "taskItem", attrs: { checked: item["checked"] }, content: parts });
  }
  return { type: LISTS[style]!, ...(style === "number" && { attrs: { start: start ?? 1 } }), content };
}

function tableToNode({ rows, header, align = [] }: Fields): JSONContent | undefined {
  if (!Array.isArray(rows) || rows.length === 0 || typeof header !== "boolean") return undefined;
  const width = Array.isArray(rows[0]) ? rows[0].length : 0;
  if (width === 0 || !Array.isArray(align) || align.length > width) return undefined;
  if (!align.every((side) => [null, "left", "center", "right"].includes(side))) return undefined;
  const content: JSONContent[] = [];
  for (const [index, row] of (rows as unknown[]).entries()) {
    if (!Array.isArray(row) || row.length !== width) return undefined;
    const cells = row.map((cell, column): JSONContent | undefined => {
      const text = textToNodes(cell);
      return (
        text && {
          type: header && index === 0 ? "tableHeader" : "tableCell",
          attrs: { align: align[column] ?? null },
          content: [{ type: "paragraph", content: text }],
        }
      );
    });
    if (cells.includes(undefined)) return undefined;
    content.push({ type: "tableRow", content: cells as JSONContent[] });
  }
  return { type: "table", content };
}

function textToNodes(text: unknown): JSONContent[] | undefined {
  if (!Array.isArray(text)) return undefined;
  const nodes: JSONContent[] = [];
  for (const run of text as unknown[]) {
    if (!isObject(run) || !isText(run["text"])) return undefined;
    const { text, marks = [] } = run;
    if (!hasOnly(run, "text", "marks") || !Array.isArray(marks)) return undefined;
    const styled: JSONContent["marks"] = [];
    for (const mark of marks as unknown[]) {
      if (!isObject(mark) || !isText(mark["type"])) return undefined;
      const { type, href } = mark;
      if (!hasOnly(mark, "type", ...(type === "link" ? ["href"] : []))) return undefined;
      if (type === "math") continue;
      if (!MARKS.includes(type)) return undefined;
      if (type === "link" && (!isText(href) || !isValidLink(href))) return undefined;
      styled.push(type === "link" ? { type, attrs: { href } } : { type });
    }
    if (styled.length < marks.length) {
      nodes.push({ type: "inlineMath", attrs: { latex: text }, marks: styled });
      continue;
    }
    text.split("\n").forEach((line, index) => {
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
    const marks = child.marks.map((mark): Mark => {
      const type = mark.type.name;
      return type === "link" ? { type, href: mark.attrs["href"] as string } : { type };
    });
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

type Data = Record<string, JsonValue>;

function nodeToList(node: Node): Data {
  const isCheck = node.type.name === "taskList";
  const start = node.attrs["start"] as number | undefined;
  return {
    style: isCheck ? "check" : node.type.name === "orderedList" ? "number" : "bullet",
    ...(start !== undefined && start !== 1 && { start }),
    items: node.children.map((item) => ({
      text: nodeToText(item.child(0)),
      ...(isCheck && { checked: item.attrs["checked"] === true }),
      ...(item.childCount > 1 && { list: nodeToList(item.child(1)) }),
    })),
  };
}

function nodeToTable(node: Node): Data {
  const rows = node.children.map((row) => row.children);
  const align = rows[0]!.map((cell) => (cell.attrs["align"] as string | null) ?? null);
  while (align.at(-1) === null) align.pop();
  return {
    rows: rows.map((row) => row.map((cell) => nodeToText(cell.child(0)))),
    header: rows[0]!.every((cell) => cell.type.name === "tableHeader"),
    // `null` removes it.
    align: align.length > 0 ? align : null,
  };
}

/** The type of a node in our format, and the fields the editor can change. */
function nodeToData(node: Node): [type: string, data: Data | null] {
  const { kind, latex, display, label, level, title, language } = node.attrs;
  const { file, alt, caption, size, width, height } = node.attrs;
  switch (node.type.name) {
    case "paragraph":
    case "quote":
      return [node.type.name, { text: nodeToText(node) }];
    case "heading":
      return ["heading", { text: nodeToText(node), level }];
    case "callout":
      return ["callout", { text: nodeToText(node), kind, title: title || null }];
    case "equation":
      return ["equation", { latex, display, label: label || null }];
    case "codeBlock":
      return ["code", { code: node.textContent, language: language || null }];
    case "image": {
      const optional = { caption: caption || null, size: size || null };
      return ["image", { file, alt, ...optional, width: width ?? null, height: height ?? null }];
    }
    case "video": {
      const { url } = node.attrs;
      const optional = { caption: caption || null, width: width ?? null, height: height ?? null };
      return ["video", { title, ...optional, file: file || null, url: url || null }];
    }
    case "simulation": {
      const scene = node.attrs["scene"] as Data;
      const removed = { title: null, note: null, function: null, curves: null, steps: null };
      return ["simulation", { ...removed, ...scene }];
    }
    case "horizontalRule":
      return ["divider", {}];
    case "bulletList":
    case "orderedList":
    case "taskList":
      return ["list", { start: null, ...nodeToList(node) }];
    case "table":
      return ["table", nodeToTable(node)];
    case "opaque":
      return [kind, null];
    default:
      throw new Error(`cannot save a ${node.type.name} block`);
  }
}

/** Fields that would be left over when a block becomes another type. */
const FIELDS: Record<string, string[]> = {
  heading: ["level"],
  callout: ["kind", "title"],
  code: ["code", "language"],
};

/** The editor's content. A page without blocks gets a paragraph, to have somewhere to type. */
export const pageContent = (blocks: string[], emptyId = newId("b")): JSONContent => ({
  type: "doc",
  content: blocks.length ? blocks.map(blockToNode) : [{ type: "paragraph", attrs: { blockId: emptyId } }],
});

export function docToEdits(doc: Node): BlockEdit[] {
  return doc.children.map((node) => {
    const { blockId: id, source } = node.attrs as { blockId: string; source: string | null };
    const [type, data] = nodeToData(node);
    const old = source ? ((JSON.parse(source) as Fields)["type"] as string) : type;
    const stale = old === type ? [] : (FIELDS[old] ?? []);
    const cleared = Object.fromEntries(stale.map((field) => [field, null]));
    return { source, id, type, data: data && { ...cleared, ...data } };
  });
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
