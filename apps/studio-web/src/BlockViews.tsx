import { CALLOUTS, renderEquation } from "@hypomnema/renderer";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Check, Pencil } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { ImagePlaceContext, loadImage } from "./images";
import { MathInput, useMathMode, type MathInputHandle } from "./MathInput";

function Formula({ latex, result }: { latex: string; result: ReturnType<typeof renderEquation> }) {
  if ("html" in result) return <div dangerouslySetInnerHTML={{ __html: result.html }} />;
  return (
    <p className="error">
      <code>{latex}</code> {result.error}
    </p>
  );
}

export function EquationView({ node, editor, getPos, updateAttributes, deleteNode }: NodeViewProps) {
  const { latex, label, display } = node.attrs as {
    latex: string;
    label: string;
    display: boolean;
  };
  // No source means it was just inserted, not loaded with the page.
  const isNew = !latex && !node.attrs["source"];
  const [open, setOpen] = useState(isNew && editor.isEditable);
  const math = useMathMode();
  const block = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const field = useRef<MathInputHandle>(null);
  const errorId = useId();
  const result = useMemo(() => renderEquation(latex, display), [latex, display]);
  const error = "error" in result ? result.error : undefined;
  const isEmpty = latex.trim() === "";
  const { isVisual } = math;
  const isOpen = open && editor.isEditable;

  const wanted = useRef(isNew);
  useEffect(() => {
    if (!wanted.current && !isOpen) return;
    wanted.current = false;
    (isVisual ? field.current : input.current)?.focus();
  }, [isOpen, isVisual]);

  useEffect(() => {
    if (!isOpen) return;
    const onOutside = ({ target }: Event) => {
      if (!(target instanceof Element) || block.current?.contains(target)) return;
      // The visual editor's keyboard on touch screens.
      if (!target.closest(".ML__keyboard")) setOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
    };
  }, [isOpen]);

  /** Goes on with the text below. */
  const leave = (side: "before" | "after") => {
    const position = getPos();
    if (position === undefined) return;
    setOpen(false);
    if (side === "before") {
      if (isEmpty) deleteNode();
      editor.commands.focus(position);
      return;
    }
    const next = position + node.nodeSize;
    if (!editor.state.doc.nodeAt(next)?.isTextblock) editor.commands.insertContentAt(next, { type: "paragraph" });
    editor.commands.setTextSelection(next + 1);
    editor.view.focus();
  };

  const labelField = (
    <input
      aria-label="Equation label"
      placeholder="Label (optional)"
      readOnly={!editor.isEditable}
      value={label}
      onChange={(event) => updateAttributes({ label: event.target.value })}
    />
  );

  if (isVisual)
    return (
      <NodeViewWrapper ref={block} className="block equation visual" contentEditable={false}>
        {isOpen ? (
          <>
            <MathInput
              ref={field}
              name="Equation"
              latex={latex}
              onChange={(latex) => updateAttributes({ latex })}
              onLeave={(side, key) => key === "other" && leave(side)}
              onUnsupported={math.onUnsupported}
            />
            {error && !isEmpty && <p className="error">{error}</p>}
            <div className="fields">
              {labelField}
              {math.switcher}
              <button className="quiet" onClick={() => leave("after")}>
                <Check aria-hidden /> Done
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="shown" onClick={() => setOpen(true)}>
              {isEmpty ? (
                <p className="hint">Empty equation</p>
              ) : (
                <Formula latex={latex} result={result} />
              )}
            </div>
            {label && <span className="hint label">{label}</span>}
            {editor.isEditable && (
              <button className="quiet edit" onClick={() => setOpen(true)}>
                <Pencil aria-hidden /> Edit equation
              </button>
            )}
          </>
        )}
      </NodeViewWrapper>
    );

  return (
    <NodeViewWrapper ref={block} className="block equation" contentEditable={false}>
      {isEmpty ? (
        <p className="hint">Type a formula below, for example \frac{"{a}{b}"}</p>
      ) : "html" in result ? (
        <div dangerouslySetInnerHTML={{ __html: result.html }} />
      ) : (
        <p className="error" id={errorId}>
          {error}
        </p>
      )}
      <div className="fields">
        <textarea
          ref={input}
          aria-label="Equation (LaTeX)"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          rows={1}
          spellCheck={false}
          readOnly={!editor.isEditable}
          value={latex}
          onFocus={() => setOpen(true)}
          onChange={(event) => updateAttributes({ latex: event.target.value })}
        />
        {labelField}
        {editor.isEditable && math.switcher}
        {math.note}
      </div>
    </NodeViewWrapper>
  );
}

const SIZES = [
  ["small", "Small"],
  ["medium", "Medium"],
  ["", "Full width"],
] as const;

export function ImageView({ node, editor, updateAttributes }: NodeViewProps) {
  const { file, alt, caption, size, width, height } = node.attrs as Record<string, string>;
  const place = useContext(ImagePlaceContext);
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let current = true;
    const show = (src: string | undefined) => current && setSrc(src ?? null);
    loadImage(place, file!).then(show, () => show(undefined));
    return () => void (current = false);
  }, [place, file]);
  return (
    <NodeViewWrapper className="block image" contentEditable={false}>
      <div className="hyp-image" data-size={size || undefined}>
        {src && <img src={src} alt={alt} width={width} height={height} />}
        {src === null && <p className="error">The picture {file} is not in this workspace.</p>}
      </div>
      <div className="fields">
        <input
          aria-label="Description for people who cannot see the picture"
          placeholder="Describe it for people who cannot see it"
          readOnly={!editor.isEditable}
          value={alt}
          onChange={(event) => updateAttributes({ alt: event.target.value })}
        />
        <input
          aria-label="Caption"
          placeholder="Caption (optional)"
          readOnly={!editor.isEditable}
          value={caption}
          onChange={(event) => updateAttributes({ caption: event.target.value })}
        />
        <select
          className="quiet"
          aria-label="Size of the picture"
          disabled={!editor.isEditable}
          value={size}
          onChange={(event) => updateAttributes({ size: event.target.value })}
        >
          {SIZES.map(([size, name]) => (
            <option key={size} value={size}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </NodeViewWrapper>
  );
}

export function OpaqueView({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper className="block opaque" contentEditable={false}>
      <strong>“{node.attrs["kind"]}” block</strong>
      <p>This version cannot edit this block. It is kept exactly as it is.</p>
    </NodeViewWrapper>
  );
}

export function CodeView({ node, editor, updateAttributes }: NodeViewProps) {
  return (
    <NodeViewWrapper className="block code">
      <input
        contentEditable={false}
        aria-label="Programming language"
        placeholder="Language (optional)"
        readOnly={!editor.isEditable}
        value={(node.attrs["language"] as string | null) ?? ""}
        onChange={(event) => updateAttributes({ language: event.target.value })}
      />
      <pre spellCheck={false}>
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

export function CalloutView({ node, editor, updateAttributes }: NodeViewProps) {
  const { kind, title } = node.attrs as { kind: string; title: string };
  return (
    <NodeViewWrapper className="hyp-callout" data-kind={kind}>
      <div className="callout-head" contentEditable={false}>
        <select
          className="quiet"
          aria-label="Kind of box"
          disabled={!editor.isEditable}
          value={kind}
          onChange={(event) => updateAttributes({ kind: event.target.value })}
        >
          {Object.entries(CALLOUTS).map(([kind, name]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
        <input
          aria-label="Title of the box"
          placeholder="Title (optional)"
          readOnly={!editor.isEditable}
          value={title}
          onChange={(event) => updateAttributes({ title: event.target.value })}
        />
      </div>
      <NodeViewContent />
    </NodeViewWrapper>
  );
}
