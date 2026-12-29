import type { Page } from "@hypomnema/core";
import type { FindImage } from "@hypomnema/renderer";
import pageCss from "@hypomnema/renderer/page.css?inline";
import katexCss from "katex/dist/katex.min.css?inline";
import { toBase64 } from "./bytes";

/** Builds one HTML file that works offline, with its fonts and pictures inside. */
export async function buildWebPage(page: Page, findImage: FindImage): Promise<string> {
  // Loaded on demand: writing does not need React's HTML renderer.
  const { renderDocument } = await import("@hypomnema/renderer/document");
  const html = renderDocument(page, pageCss, findImage);
  if (!html.includes('class="katex')) return html;
  return renderDocument(page, pageCss + (await mathCss()), findImage);
}

let cached: Promise<string> | undefined;

/** Styles for formulas, with their fonts inside. */
export function mathCss(): Promise<string> {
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
      return `src:url(${await fontData(url!)}) format("woff2")`;
    }),
  );
  return sources.reduce((text, [match], index) => text.replace(match, inlined[index]!), css);
}

/** A WOFF2 file as a `data:` address. */
export async function fontData(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`could not load a font (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return `data:font/woff2;base64,${toBase64(bytes)}`;
}
