import type { Page } from "@hypomnema/core";
import pageCss from "@hypomnema/renderer/page.css?inline";
import katexCss from "katex/dist/katex.min.css?inline";

/** Builds one HTML file that works offline, with its fonts inside. */
export async function buildWebPage(page: Page): Promise<string> {
  // Loaded on demand: writing does not need React's HTML renderer.
  const { renderDocument } = await import("@hypomnema/renderer/document");
  const html = renderDocument(page, pageCss);
  return html.includes('class="katex') ? renderDocument(page, pageCss + (await mathCss())) : html;
}

let cached: Promise<string> | undefined;

function mathCss(): Promise<string> {
  cached ??= inlineFonts(katexCss).catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
  return cached;
}

/** Keeps only the WOFF2 version of each font, which every supported browser reads. */
async function inlineFonts(css: string): Promise<string> {
  const sources = [...css.matchAll(/src:\s*url\(["']?([^"')]+)["']?\)[^;}]*/g)];
  const inlined = await Promise.all(
    sources.map(async ([, url]) => {
      const response = await fetch(url!);
      if (!response.ok) throw new Error(`could not load a math font (${response.status})`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")`;
    }),
  );
  return sources.reduce((text, [match], index) => text.replace(match, inlined[index]!), css);
}
