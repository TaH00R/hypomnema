import { renderEquation } from "@hypomnema/renderer";
import type { InlineShortcutDefinitions, MathfieldElement } from "mathlive";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

type Mode = "visual" | "code";
const MODE = "math-input";

export const mathMode = (): Mode => (localStorage.getItem(MODE) === "code" ? "code" : "visual");

/** Commands of the visual editor that the renderer does not know. */
const REPLACED: Record<string, string> = {
  differentialD: "d",
  exponentialE: "e",
  imaginaryI: "i",
  imaginaryJ: "j",
  doubleprime: "\\prime\\prime",
  slash: "/",
};
const clean = (latex: string) =>
  latex
    .replace(/\\placeholder(?:\[[^\]]*\])?\{([^{}]*)\}/g, "$1")
    .replace(/\\([a-zA-Z]+)/g, (command, name: string) => REPLACED[name] ?? command);

/**
 * The meaning of a formula, to compare two ways of writing it. Only the MathML: the HTML also
 * differs where braces make no difference, as in `x_1` and `x_{1}`.
 */
function look(latex: string): string | undefined {
  const result = renderEquation(latex, true);
  if (!("html" in result)) return undefined;
  const math = /<math[^]*<\/math>/.exec(result.html)?.[0] ?? result.html;
  return math.replace(/<annotation[^]*?<\/annotation>/g, "").replace(/\s+/g, " ");
}

let library: Promise<typeof import("mathlive")> | undefined;
/** Large, so it is loaded only when a page is edited. */
export function loadMathEditor() {
  library ??= import("mathlive").then((module) => {
    // KaTeX has already loaded the same fonts.
    module.MathfieldElement.fontsDirectory = null;
    module.MathfieldElement.soundsDirectory = null;
    return module;
  });
  library.catch(() => (library = undefined));
  return library;
}

/** Without shortcuts for symbols that the renderer cannot show, such as `?=`. */
let shortcuts: InlineShortcutDefinitions | undefined;
function usableShortcuts(all: Readonly<InlineShortcutDefinitions>) {
  shortcuts ??= Object.fromEntries(
    Object.entries(all).flatMap(([keys, shortcut]) => {
      const latex = clean(typeof shortcut === "string" ? shortcut : shortcut.value);
      if (look(latex.replace(/#[?@0]/g, "x")) === undefined && !latex.startsWith("^")) return [];
      return [[keys, typeof shortcut === "string" ? latex : { ...shortcut, value: latex }]];
    }),
  );
  return shortcuts;
}

/** `#0` is what is selected, `#@` what is before the cursor, `#?` an empty place. */
type Key = [name: string, latex: string, shown?: string];
const same = (names: string): Key[] => names.split(" ").map((name) => [name, `\\${name}`]);
const KEYS: [group: string, keys: Key[]][] = [
  [
    "Common",
    [
      ["Fraction", "\\frac{#0}{#?}", "\\frac{a}{b}"],
      ["Power", "#@^{#?}", "x^n"],
      ["Index", "#@_{#?}", "x_i"],
      ["Square root", "\\sqrt{#0}", "\\sqrt{x}"],
      ["Brackets", "\\left(#0\\right)", "(x)"],
      ["Absolute value", "\\left|#0\\right|", "|x|"],
      ["Length of a vector", "\\lVert #0 \\rVert", "\\lVert x\\rVert"],
      ["Times", "\\cdot"],
      ["Plus or minus", "\\pm"],
      ["Not equal", "\\neq"],
      ["Less or equal", "\\le"],
      ["Greater or equal", "\\ge"],
      ["About equal", "\\approx"],
      ["Infinity", "\\infty"],
      ["And so on", "\\cdots"],
      ["Text", "\\text{#?}", "\\text{abc}"],
    ],
  ],
  [
    "Greek",
    [
      ...same("alpha beta gamma delta epsilon varepsilon eta theta kappa lambda mu nu xi pi rho sigma tau phi varphi chi psi omega"),
      ...same("Gamma Delta Theta Lambda Sigma Phi Psi Omega"),
    ],
  ],
  [
    "Sums and slopes",
    [
      ["Sum", "\\sum_{#?}^{#?}", "\\sum_{i=1}^{n}"],
      ["Product", "\\prod_{#?}^{#?}", "\\prod_{i=1}^{n}"],
      ["Integral", "\\int_{#?}^{#?}", "\\int_{a}^{b}"],
      ["Limit", "\\lim_{#? \\to #?}", "\\lim_{x\\to 0}"],
      ["Derivative", "\\frac{d #?}{d #?}", "\\frac{dy}{dx}"],
      ["Partial derivative", "\\frac{\\partial #?}{\\partial #?}", "\\frac{\\partial f}{\\partial x}"],
      ["Gradient", "\\nabla"],
      ["Logarithm", "\\ln"],
      ["Smallest over", "\\min_{#?}", "\\min_{x}"],
      ["Largest over", "\\max_{#?}", "\\max_{x}"],
    ],
  ],
  [
    "Vectors and sets",
    [
      ["Matrix", "\\begin{pmatrix}#? & #? \\\\ #? & #?\\end{pmatrix}", "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}"],
      ["Column vector", "\\begin{pmatrix}#? \\\\ #?\\end{pmatrix}", "\\begin{pmatrix}a\\\\b\\end{pmatrix}"],
      ["Cases", "\\begin{cases}#? & #? \\\\ #? & #?\\end{cases}", "\\begin{cases}a\\\\b\\end{cases}"],
      ["Hat", "\\hat{#0}", "\\hat{x}"],
      ["Bar", "\\bar{#0}", "\\bar{x}"],
      ["Arrow above", "\\vec{#0}", "\\vec{x}"],
      ["Transposed", "#@^{\\top}", "A^{\\top}"],
      ["Inverse", "#@^{-1}", "A^{-1}"],
      ["Real numbers", "\\mathbb{R}"],
      ["Is in", "\\in"],
      ["Part of", "\\subset"],
      ["For all", "\\forall"],
      ["There is", "\\exists"],
      ["Leads to", "\\to"],
      ["Therefore", "\\Rightarrow"],
      ["Given", "\\mid"],
    ],
  ],
];

export interface MathInputHandle {
  focus: () => void;
}

interface Props {
  ref?: Ref<MathInputHandle>;
  latex: string;
  /** For screen readers. */
  name: string;
  onChange: (latex: string) => void;
  /** Enter, Escape, Backspace in an empty field, or an arrow key at an edge. */
  onLeave: (side: "before" | "after", key: "arrow" | "other") => void;
  /** The visual editor could not be used for this formula. */
  onUnsupported: () => void;
}

/** A formula that is written as it looks, with buttons for what is not on a keyboard. */
export function MathInput({ ref, latex, name, onChange, onLeave, onUnsupported }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement>(undefined);
  const last = useRef(latex);
  const calls = useRef({ onChange, onLeave, onUnsupported });
  calls.current = { onChange, onLeave, onUnsupported };
  const [group, setGroup] = useState(0);

  useImperativeHandle(ref, () => ({
    // Until the field is there its place takes the focus, so that keys do not change the page.
    focus: () => (field.current ?? place.current)?.focus(),
  }));

  useEffect(() => {
    let current = true;
    void loadMathEditor().then(
      ({ MathfieldElement }) => {
        const parent = place.current;
        if (!current || !parent) return;
        const math = new MathfieldElement();
        const isWanted = document.activeElement === parent;
        math.setAttribute("aria-label", name);
        parent.append(math);
        math.menuItems = [];
        math.popoverPolicy = "off";
        math.inlineShortcuts = usableShortcuts(math.inlineShortcuts);
        math.setValue(last.current, { silenceNotifications: true });
        const read = () => clean(math.getValue("latex-without-placeholders"));
        // Whoever opens a formula must not lose a part of it.
        const before = last.current.trim() ? look(last.current) : "";
        if (before === undefined || math.errors.length > 0 || (before && look(read()) !== before)) {
          calls.current.onUnsupported();
          return;
        }
        field.current = math;
        const store = () => {
          const now = read();
          if (now === last.current) return;
          last.current = now;
          calls.current.onChange(now);
        };
        math.addEventListener("input", store);
        math.addEventListener("move-out", (event) => {
          event.preventDefault();
          store();
          calls.current.onLeave(event.detail.direction === "backward" ? "before" : "after", "arrow");
        });
        math.addEventListener(
          "keydown",
          (event) => {
            // After a backslash these keys finish the command.
            if (math.mode === "latex" || event.isComposing) return;
            const isEmpty = event.key === "Backspace" && math.value === "";
            if (event.key !== "Enter" && event.key !== "Escape" && !isEmpty) return;
            event.preventDefault();
            event.stopPropagation();
            store();
            calls.current.onLeave(isEmpty ? "before" : "after", "other");
          },
          true,
        );
        // The page's own editor would take these.
        for (const type of ["mousedown", "copy", "cut", "paste", "dragstart", "drop"])
          math.addEventListener(type, (event) => event.stopPropagation());
        if (isWanted) math.focus();
      },
      () => current && calls.current.onUnsupported(),
    );
    return () => {
      current = false;
      field.current?.remove();
      field.current = undefined;
    };
  }, []);

  // Undo in the page changes the formula from outside.
  useEffect(() => {
    if (latex === last.current) return;
    last.current = latex;
    field.current?.setValue(latex, { silenceNotifications: true });
  }, [latex]);

  const [groupName, keys] = KEYS[group]!;
  const shown = useMemo(
    () =>
      keys.map(([, latex, shown = latex]) => {
        const result = renderEquation(shown, false);
        return "html" in result ? result.html : shown;
      }),
    [keys],
  );

  return (
    <div className="math-input">
      <div ref={place} className="math-field" tabIndex={-1} />
      <div className="math-groups" role="group" aria-label="Kinds of symbols">
        {KEYS.map(([name], index) => (
          <button
            key={name}
            className="quiet"
            aria-pressed={index === group}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setGroup(index)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="math-keys" role="group" aria-label={groupName}>
        {keys.map(([name, latex], index) => (
          <button
            key={name}
            className="quiet"
            title={name}
            // The cursor stays in the formula.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => field.current?.insert(latex, { focus: true, selectionMode: "placeholder" })}
          >
            <span className="hidden">{name}</span>
            <span aria-hidden dangerouslySetInnerHTML={{ __html: shown[index]! }} />
          </button>
        ))}
      </div>
      <p className="hint">Or just type: 1/2, x^2, x_1, sqrt, pi, sum, &gt;=. Arrow keys move between the parts.</p>
    </div>
  );
}

/** Whether to write formulas as they look or as LaTeX. The last choice is remembered. */
export function useMathMode() {
  const [mode, setMode] = useState(mathMode);
  const [unsupported, setUnsupported] = useState(false);
  const switcher = (
    <button
      className="quiet math-mode"
      onClick={() => {
        const next = mode === "code" ? "visual" : "code";
        localStorage.setItem(MODE, next);
        setUnsupported(false);
        setMode(next);
      }}
    >
      {mode === "code" ? "Edit visually" : "Edit as code"}
    </button>
  );
  const note: ReactNode = unsupported && mode === "visual" && (
    <span className="hint">The visual editor cannot show all of this formula, so here is its LaTeX code.</span>
  );
  return {
    isVisual: mode === "visual" && !unsupported,
    onUnsupported: () => setUnsupported(true),
    switcher: unsupported && mode === "visual" ? null : switcher,
    note,
  };
}
