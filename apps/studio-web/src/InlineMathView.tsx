import { renderEquation } from "@hypomnema/renderer";
import { NodeSelection } from "@tiptap/pm/state";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { isOwnChange } from "./changes";
import { MathInput, useMathMode, type MathInputHandle } from "./MathInput";

/** A formula inside a sentence. Selecting it shows its LaTeX; Enter moves into it. */
export function InlineMathView(props: NodeViewProps) {
  const { node, editor, selected, getPos, deleteNode } = props;
  const latex = node.attrs["latex"] as string;
  const input = useRef<HTMLInputElement & MathInputHandle>(null);
  const math = useMathMode();
  const popup = useRef<HTMLSpanElement>(null);
  const errorId = useId();
  const result = useMemo(() => renderEquation(latex, false), [latex]);
  const isEmpty = latex.trim() === "";
  const error = !isEmpty && "error" in result ? result.error : undefined;
  const { isVisual } = math;
  // Not while it is only part of a longer selection.
  const open = selected && editor.isEditable && editor.state.selection instanceof NodeSelection;

  useEffect(() => {
    if (latex || !isOwnChange(editor)) return;
    // Just inserted. Select it, so that its field is shown, and start typing.
    const position = getPos();
    if (position === undefined) return;
    editor.commands.setNodeSelection(position);
    requestAnimationFrame(() => input.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    // Enter on a selected formula edits it instead of replacing it with a new line.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Enter" || !editor.view.hasFocus() || popup.current?.contains(event.target as Element)) return;
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus();
    };
    editor.view.dom.addEventListener("keydown", onKey, true);
    return () => editor.view.dom.removeEventListener("keydown", onKey, true);
  }, [open]);

  // Moves the field left if it would stick out of the window.
  useLayoutEffect(() => {
    const element = popup.current;
    if (!element) return;
    element.style.translate = "";
    const room = document.documentElement.clientWidth - 8 - element.getBoundingClientRect().right;
    if (room < 0) element.style.translate = `${room}px`;
  });

  /** Goes back to the text, before or after the formula. */
  const leave = (side: "before" | "after") => {
    const position = getPos();
    if (position === undefined) return;
    // Not `latex`: the last key may not have been drawn yet.
    const isLeftEmpty = !editor.state.doc.nodeAt(position)?.attrs["latex"].trim();
    if (isLeftEmpty) deleteNode();
    const after = side === "after" && !isLeftEmpty ? node.nodeSize : 0;
    editor.commands.setTextSelection(position + after);
    // Tiptap's own focus command waits a moment, and would miss the next key.
    editor.view.focus();
  };

  const change = (value: string) =>
    editor.commands.command(({ tr }) => {
      const position = getPos();
      if (position === undefined) return false;
      // Unlike `updateAttributes`, this keeps the formula selected, and so its field open.
      tr.setNodeAttribute(position, "latex", value);
      return true;
    });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { selectionStart: start, selectionEnd: end, value } = event.currentTarget;
    const { key } = event;
    if (key === "Enter" || key === "Escape" || (key === "ArrowRight" && start === value.length)) {
      event.preventDefault();
      leave("after");
    } else if ((key === "ArrowLeft" || (key === "Backspace" && !value)) && end === 0) {
      event.preventDefault();
      leave("before");
    }
  };

  return (
    <NodeViewWrapper as="span" className={open ? "math open" : "math"} contentEditable={false}>
      <span
        // After the click has selected the formula.
        onClick={() => isVisual && requestAnimationFrame(() => input.current?.focus())}
      >
        {isEmpty ? (
          <span className="math-empty">formula</span>
        ) : "html" in result ? (
          <span dangerouslySetInnerHTML={{ __html: result.html }} />
        ) : (
          <code className="error">{latex}</code>
        )}
      </span>
      {open && (
        <span className="math-edit" ref={popup}>
          {isVisual ? (
            <MathInput
              ref={input}
              name="Formula"
              latex={latex}
              onChange={change}
              onLeave={leave}
              onUnsupported={math.onUnsupported}
            />
          ) : (
            <input
              ref={input}
              aria-label="Formula (LaTeX)"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              placeholder="x^2 + y^2"
              spellCheck={false}
              autoCapitalize="off"
              value={latex}
              onChange={(event) => change(event.target.value)}
              onKeyDown={onKeyDown}
            />
          )}
          {math.switcher}
          {math.note}
          {error && (
            <span className="error" id={errorId}>
              {error}
            </span>
          )}
        </span>
      )}
    </NodeViewWrapper>
  );
}
