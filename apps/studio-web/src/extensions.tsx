import { Extension, InputRule, Node, PasteRule, mergeAttributes } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { blockToNode, isBlockSource } from "./blocks";
import { EquationView, OpaqueView } from "./BlockViews";
import { InlineMathView } from "./InlineMathView";
import { newId } from "./ids";

/** Gives every top-level block an ID and its original source, and keeps IDs unique. */
const BlockIdentity = Extension.create({
  name: "blockIdentity",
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
    return ["paragraph", "heading", "equation", "opaque"].map(sourceFor);
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const seen = new Set<string>();
          const tr = state.tr.setMeta("addToHistory", false);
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

export const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3, 4, 5, 6] },
    blockquote: false,
    bulletList: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    trailingNode: false,
    underline: false,
  }),
  BlockIdentity,
  BlockClipboard,
  Equation,
  InlineMath,
  Opaque,
];
