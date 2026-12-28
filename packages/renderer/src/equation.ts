import katex from "katex";

export type RenderedEquation = { html: string } | { error: string };

export function renderEquation(latex: string, display: boolean): RenderedEquation {
  try {
    // KaTeX escapes its input; `trust` stays off so formulas cannot add links or HTML.
    // `maxSize` (in em) stops a formula from covering the page.
    const options = { displayMode: display, trust: false, maxSize: 50 };
    return { html: katex.renderToString(latex, options) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
