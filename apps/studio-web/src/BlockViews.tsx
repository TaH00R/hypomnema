import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import katex from "katex";
import { useEffect, useId, useMemo, useRef } from "react";
import { errorText } from "./autosave";

export function EquationView({ node, editor, updateAttributes }: NodeViewProps) {
  const { latex, label } = node.attrs as { latex: string; label: string };
  const input = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();
  const result = useMemo(() => {
    try {
      // KaTeX escapes its input; `trust` stays off so formulas cannot add links or HTML.
      return { html: katex.renderToString(latex, { displayMode: true, trust: false }) };
    } catch (error) {
      return { error: errorText(error) };
    }
  }, [latex]);

  useEffect(() => {
    // No source means it was just inserted, not loaded with the page.
    if (!latex && !node.attrs["source"]) input.current?.focus();
  }, []);

  return (
    <NodeViewWrapper className="block equation" contentEditable={false}>
      {latex.trim() === "" ? (
        <p className="hint">Type a formula below, for example \frac{"{a}{b}"}</p>
      ) : result.html ? (
        <div dangerouslySetInnerHTML={{ __html: result.html }} />
      ) : (
        <p className="error" id={errorId}>
          {result.error}
        </p>
      )}
      <div className="fields">
        <textarea
          ref={input}
          aria-label="Equation (LaTeX)"
          aria-invalid={Boolean(result.error)}
          aria-describedby={result.error ? errorId : undefined}
          rows={1}
          spellCheck={false}
          readOnly={!editor.isEditable}
          value={latex}
          onChange={(event) => updateAttributes({ latex: event.target.value })}
        />
        <input
          aria-label="Equation label"
          placeholder="Label (optional)"
          readOnly={!editor.isEditable}
          value={label}
          onChange={(event) => updateAttributes({ label: event.target.value })}
        />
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
