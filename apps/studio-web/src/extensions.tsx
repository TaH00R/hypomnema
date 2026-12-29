import {
  Extension,
  InputRule,
  Node,
  PasteRule,
  mergeAttributes,
  textblockTypeInputRule,
} from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ListItem, TaskItem, TaskList } from "@tiptap/extension-list";
import Link from "@tiptap/extension-link";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import CodeBlock from "@tiptap/extension-code-block";
import { isValidLink, type Callout as CalloutKind } from "@hypomnema/renderer";
import { readSimulation } from "@hypomnema/renderer/simulation";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import StarterKit from "@tiptap/starter-kit";
import { blockToNode, isBlockSource } from "./blocks";
import { CalloutView, CodeView, EquationView, ImageView, OpaqueView, VideoView } from "./BlockViews";
import { InlineMathView } from "./InlineMathView";
import { ownChange } from "./changes";
import { newId } from "./ids";
import type { Live } from "./live";
import { SimulationView } from "./SimulationView";

/** All nodes that can be at the top level. */
const BLOCKS = [
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "taskList",
  "quote",
  "callout",
  "codeBlock",
  "table",
  "horizontalRule",
  "equation",
  "image",
  "video",
  "simulation",
  "opaque",
];

/** Gives every top-level block an ID and its original source, and keeps IDs unique. */
const BlockIdentity = Extension.create({
  name: "blockIdentity",
  addOptions: () => ({ isShared: false }),
  addGlobalAttributes() {
    const sourceFor = (type: string) => ({
      types: [type],
      attributes: {
        blockId: {
          default: null,
          keepOnSplit: false,
          parseHTML: (element: HTMLElement) => element.getAttribute("data-block-id"),
          renderHTML: ({ blockId }: Record<string, unknown>) => ({ "data-block-id": blockId }),
        },
        source: {
          default: null,
          keepOnSplit: false,
          parseHTML: (element: HTMLElement) => {
            const source = element.getAttribute("data-source");
            return isBlockSource(source, type) ? source : null;
          },
          renderHTML: ({ source }: Record<string, unknown>) =>
            source ? { "data-source": source } : {},
        },
      },
    });
    return BLOCKS.map(sourceFor);
  },
  addProseMirrorPlugins() {
    const { isShared } = this.options;
    return [
      ownChange(),
      new Plugin({
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const seen = new Set<string>();
          const { tr } = state;
          // The history of shared text sees both as one change, and would forget the whole of it.
          if (!isShared) tr.setMeta("addToHistory", false);
          state.doc.forEach((node, position) => {
            let id = node.attrs["blockId"] as string | null;
            if (!id || seen.has(id)) {
              id = newId("b");
              tr.setNodeAttribute(position, "blockId", id);
            }
            seen.add(id);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

/**
 * When a whole equation or unknown block is selected, Chromium sends copy and cut to
 * <body> instead of the editor, which would leave the clipboard empty.
 */
const BlockClipboard = Extension.create({
  name: "blockClipboard",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(view) {
          const onCopy = (event: ClipboardEvent) => {
            const { selection, tr } = view.state;
            const missed = view.hasFocus() && !view.dom.contains(event.target as HTMLElement);
            if (!missed || selection.empty || !event.clipboardData) return;
            const { dom, text } = view.serializeForClipboard(selection.content());
            event.preventDefault();
            event.clipboardData.setData("text/html", dom.innerHTML);
            event.clipboardData.setData("text/plain", text);
            if (event.type === "cut" && view.editable) view.dispatch(tr.deleteSelection());
          };
          document.addEventListener("copy", onCopy);
          document.addEventListener("cut", onCopy);
          return {
            destroy() {
              document.removeEventListener("copy", onCopy);
              document.removeEventListener("cut", onCopy);
            },
          };
        },
      }),
    ];
  },
});

const Equation = Node.create({
  name: "equation",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      latex: { default: "", parseHTML: (e) => e.getAttribute("data-latex") ?? "" },
      display: { default: true, parseHTML: (e) => e.getAttribute("data-display") !== "false" },
      label: { default: "", parseHTML: (e) => e.getAttribute("data-label") ?? "" },
    };
  },
  parseHTML: () => [{ tag: "div[data-latex]" }],
  renderHTML({ node, HTMLAttributes }) {
    const { latex, display, label } = node.attrs;
    const { "data-block-id": id, "data-source": source } = HTMLAttributes;
    const data = { "data-latex": latex, "data-display": display, "data-label": label };
    return ["div", mergeAttributes(data, { "data-block-id": id, "data-source": source }), latex];
  },
  addNodeView: () => ReactNodeViewRenderer(EquationView),
});

/**
 * `$x^2$`. No space just inside the signs, and no digit after them, so that prices such as
 * "$5 and $10" stay text.
 */
const FORMULA = String.raw`(?<![\\$])\$([^\s$](?:[^$\n]*[^\s$\\])?)\$`;

const InlineMath = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      latex: { default: "", parseHTML: (e) => e.getAttribute("data-math") ?? "" },
    };
  },
  parseHTML: () => [{ tag: "span[data-math]" }],
  renderHTML: ({ node }) => ["span", { "data-math": node.attrs["latex"] }, node.attrs["latex"]],
  renderText: ({ node }) => `$${node.attrs["latex"]}$`,
  addNodeView: () => ReactNodeViewRenderer(InlineMathView),
  addKeyboardShortcuts() {
    return {
      "Mod-m": () => this.editor.commands.insertContent({ type: this.name }),
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: new RegExp(`${FORMULA}$`),
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1] }));
        },
      }),
    ];
  },
  addPasteRules() {
    return [
      new PasteRule({
        find: new RegExp(`${FORMULA}(?!\\d)`, "g"),
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1] }));
        },
      }),
    ];
  },
});

/** A block we cannot edit. Its source is carried along untouched. */
const Opaque = Node.create({
  name: "opaque",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      kind: {
        default: "",
        parseHTML: (e) => blockToNode(e.getAttribute("data-source")!).attrs?.["kind"],
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-opaque]",
      getAttrs: (e) => (isBlockSource(e.getAttribute("data-source"), "opaque") ? null : false),
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ "data-opaque": "" }, HTMLAttributes)],
  addNodeView: () => ReactNodeViewRenderer(OpaqueView),
});

// Our format has one text in each list item and table cell, so the editor allows no more.
const ITEM = "paragraph (bulletList | orderedList | taskList)?";

const Quote = Node.create({
  name: "quote",
  group: "block",
  content: "inline*",
  defining: true,
  parseHTML: () => [{ tag: "blockquote" }],
  renderHTML: ({ HTMLAttributes }) => ["blockquote", HTMLAttributes, 0],
  addInputRules() {
    return [textblockTypeInputRule({ find: /^>\s$/, type: this.type })];
  },
});

const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "inline*",
  defining: true,
  addAttributes() {
    const attribute = (name: string, fallback: string) => ({
      default: fallback,
      parseHTML: (e: HTMLElement) => e.getAttribute(name) ?? fallback,
      renderHTML: (attrs: Record<string, unknown>) => ({ [name]: attrs[name.slice(5)] }),
    });
    return {
      kind: attribute("data-kind", "note" satisfies CalloutKind),
      title: attribute("data-title", ""),
    };
  },
  parseHTML: () => [{ tag: "aside[data-kind]" }],
  renderHTML: ({ HTMLAttributes }) => ["aside", HTMLAttributes, 0],
  addNodeView: () => ReactNodeViewRenderer(CalloutView),
});

declare module "@tiptap/core" {
  interface Storage {
    /** Set by the page editor. Stores picture and video files and puts them into the page. */
    image: { add?: (files: File[]) => void };
  }
}

const IMAGE = { file: "", alt: "", caption: "", size: "", width: null, height: null };

const VIDEO = { file: "", url: "", title: "", caption: "", width: null, height: null };

const Video = Node.create({
  name: "video",
  group: "block",
  atom: true,
  addAttributes: () => fieldsOf(VIDEO),
  parseHTML: () => [{ tag: "div[data-video]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-video": "" }],
  addNodeView: () => ReactNodeViewRenderer(VideoView),
});

/** Keeps each field in an attribute such as `data-file`. Those that are `null` here are numbers. */
const fieldsOf = (fields: Record<string, string | null>) =>
  Object.fromEntries(
    Object.entries(fields).map(([name, empty]) => [
      name,
      {
        default: empty,
        parseHTML: (e: HTMLElement) => {
          const text = e.getAttribute(`data-${name}`);
          return empty === null ? Number(text) || null : (text ?? "");
        },
        renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: attrs[name] }),
      },
    ]),
  );

const Image = Node.create({
  name: "image",
  group: "block",
  atom: true,
  addStorage: (): { add?: (files: File[]) => void } => ({}),
  addAttributes: () => fieldsOf(IMAGE),
  // Not `<img>`: a pasted one is on another website and not among our files.
  parseHTML: () => [{ tag: "div[data-file]:not([data-video])" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
  addNodeView: () => ReactNodeViewRenderer(ImageView),
  addProseMirrorPlugins() {
    const { storage } = this;
    const add = (data: DataTransfer | null) => {
      const files = [...(data?.files ?? [])].filter(({ type }) => /^(image|video)\//.test(type));
      // Text programs add a picture of the text that they copy.
      if (files.length === 0 || data!.getData("text/plain")) return false;
      storage.add?.(files);
      return true;
    };
    return [
      new Plugin({
        props: {
          handlePaste: (view, event) => view.editable && add(event.clipboardData),
          handleDrop: (view, event) => {
            if (!view.editable || !event.dataTransfer?.files.length) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (at) {
              const near = TextSelection.near(view.state.doc.resolve(at.pos));
              view.dispatch(view.state.tr.setSelection(near));
            }
            // Otherwise the browser would leave the studio and open the file.
            event.preventDefault();
            add(event.dataTransfer);
            return true;
          },
        },
      }),
    ];
  },
});

const readScene = (e: HTMLElement) => {
  try {
    return readSimulation(JSON.parse(e.getAttribute("data-scene") ?? ""));
  } catch {
    return undefined;
  }
};

const Simulation = Node.create({
  name: "simulation",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      /** Everything in the block, with details that this version does not know. */
      scene: {
        default: { controls: [] },
        parseHTML: readScene,
        renderHTML: ({ scene }) => ({ "data-scene": JSON.stringify(scene) }),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-scene]", getAttrs: (e) => (readScene(e) ? null : false) }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
  addNodeView: () => ReactNodeViewRenderer(SimulationView),
});

/** Joined cells are not in our format; pasted ones are taken apart. */
const noSpans = { colspan: { default: 1, parseHTML: () => 1 }, rowspan: { default: 1, parseHTML: () => 1 } };

/** `live`: people who edit together share its text and see each other. */
export const extensions = (live?: Live) => [
  StarterKit.configure({
    heading: { levels: [2, 3, 4, 5, 6] },
    // Replaced below.
    blockquote: false,
    codeBlock: false,
    listItem: false,
    link: false,
    trailingNode: false,
    underline: false,
    // Shared text has its own, which leaves the changes of others alone.
    ...(live && { undoRedo: false }),
  }),
  ...(live
    ? [
        Collaboration.configure({ fragment: live.fragment }),
        CollaborationCaret.configure({ provider: live, user: live.user }),
      ]
    : []),
  ListItem.extend({ content: ITEM }),
  // Text typed right after a link is not part of it.
  Link.extend({ inclusive: false }).configure({
    openOnClick: false,
    isAllowedUri: (href) => isValidLink(href),
    HTMLAttributes: { target: null, rel: null },
  }),
  TaskList,
  TaskItem.extend({ content: ITEM }).configure({ nested: true }),
  Table.configure({ renderWrapper: true }),
  TableRow,
  TableCell.extend({
    content: "paragraph",
    addAttributes() {
      return { ...this.parent?.(), ...noSpans };
    },
  }),
  TableHeader.extend({
    content: "paragraph",
    addAttributes() {
      return { ...this.parent?.(), ...noSpans };
    },
  }),
  CodeBlock.extend({ addNodeView: () => ReactNodeViewRenderer(CodeView) }),
  Quote,
  Callout,
  BlockIdentity.configure({ isShared: live !== undefined }),
  BlockClipboard,
  Equation,
  Image,
  Video,
  Simulation,
  InlineMath,
  Opaque,
];
