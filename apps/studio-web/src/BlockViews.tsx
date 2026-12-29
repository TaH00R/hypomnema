import { CALLOUTS, readVideoLink, renderEquation, Video } from "@hypomnema/renderer";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Check, FileVideo, Pencil } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { errorText } from "./autosave";
import { isOwnChange } from "./changes";
import { addFile, fetchImage, ImagePlaceContext } from "./images";
import { prepareVideo } from "./videos";
import { MathInput, useMathMode, type MathInputHandle } from "./MathInput";

/** YouTube and Vimeo refuse pages without a web address, as in the apps for macOS and Linux. They get a link. */
const canPlay = location.protocol !== "tauri:";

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
  const isNew = !latex && !node.attrs["source"] && isOwnChange(editor);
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
    fetchImage(place, file!).then(show, () => show(undefined));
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

export function VideoView({ node, editor, updateAttributes }: NodeViewProps) {
  const { file, url, title, caption, width, height } = node.attrs as Record<string, string>;
  const place = useContext(ImagePlaceContext);
  const [src, setSrc] = useState<string>();
  const [link, setLink] = useState(url!);
  const [failure, setFailure] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const isEmpty = !file && !url;

  useEffect(() => {
    if (isEmpty && !node.attrs["source"] && isOwnChange(editor)) input.current?.focus();
  }, []);
  useEffect(() => {
    setSrc(undefined);
    if (!file) return;
    let current = true;
    void fetchImage(place, file).then((src) => current && setSrc(src));
    return () => void (current = false);
  }, [place, file]);
  // Undo in the page changes it from outside.
  useEffect(() => setLink(url!), [url]);

  const useLink = () => {
    const text = link.trim();
    if (!text || text === url) return;
    if (!readVideoLink(text)) return setFailure("This is not a link to a YouTube or Vimeo video.");
    setFailure(undefined);
    updateAttributes({ url: text, file: "", width: null, height: null });
  };
  const useFile = async (chosen: File) => {
    setFailure(undefined);
    setBusy(true);
    try {
      const { name, source, width, height } = await prepareVideo(chosen);
      const file = await addFile(place, name, source);
      updateAttributes({ file, url: "", width, height });
    } catch (error) {
      setFailure(`Video not added: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <NodeViewWrapper className="block video" contentEditable={false}>
      {isEmpty ? (
        <div className="video-choice">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              useLink();
            }}
          >
            <input
              ref={input}
              type="url"
              aria-label="Link to a YouTube or Vimeo video"
              placeholder="Paste a YouTube or Vimeo link"
              readOnly={!editor.isEditable}
              value={link}
              onChange={(event) => setLink(event.target.value)}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text/plain").trim();
                if (!readVideoLink(text)) return;
                event.preventDefault();
                updateAttributes({ url: text });
              }}
            />
            <button disabled={!link.trim()}>Add</button>
          </form>
          <span className="hint">or</span>
          <label className="button">
            <FileVideo aria-hidden /> {isBusy ? "Adding…" : "Choose a file"}
            <input
              type="file"
              aria-label="Choose a video file"
              accept="video/mp4,video/webm"
              disabled={!editor.isEditable || isBusy}
              onChange={(event) => {
                const [chosen] = event.target.files ?? [];
                event.target.value = "";
                if (chosen) void useFile(chosen);
              }}
            />
          </label>
          <p className="hint">MP4 or WebM, up to 10 MB. Longer videos work best as a link.</p>
        </div>
      ) : (
        <>
          <Video data={{ url: url!, title: title!, ...(width && height && { width, height }) }} src={src} canPlay={canPlay} />
          <div className="fields">
            <input
              aria-label="Title of the video"
              placeholder="Title: what does it show?"
              readOnly={!editor.isEditable}
              value={title}
              onChange={(event) => updateAttributes({ title: event.target.value })}
            />
            <input
              aria-label="Caption"
              placeholder="Caption (optional)"
              readOnly={!editor.isEditable}
              value={caption}
              onChange={(event) => updateAttributes({ caption: event.target.value })}
            />
          </div>
        </>
      )}
      {failure && (
        <p role="alert" className="error">
          {failure}
        </p>
      )}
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
