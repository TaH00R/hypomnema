import { CALLOUTS, renderEquation } from "@hypomnema/renderer";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useEffect, useId, useMemo, useRef } from "react";

export function EquationView({ node, editor, updateAttributes }: NodeViewProps) {
  const { latex, label, display } = node.attrs as {
    latex: string;
    label: string;
    display: boolean;
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();
  const result = useMemo(() => renderEquation(latex, display), [latex, display]);
  const error = "error" in result ? result.error : undefined;

  useEffect(() => {
    // No source means it was just inserted, not loaded with the page.
    if (!latex && !node.attrs["source"]) input.current?.focus();
  }, []);

  return (
    <NodeViewWrapper className="block equation" contentEditable={false}>
      {latex.trim() === "" ? (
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
