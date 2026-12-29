import sansItalic from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-italic.woff2?url";
import sans from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url";
import mono from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url";
import serifItalic from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2?url";
import serif from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?url";
import pageCss from "@hypomnema/renderer/page.css?inline";
import type { Styles } from "@hypomnema/renderer/site";
import siteCss from "@hypomnema/renderer/site.css?inline";
import { fontData, mathCss } from "./webPage";

/** Fonts that a theme's CSS names. Other themes and scripts use the reader's own fonts. */
const FONTS: Record<string, [family: string, style: string, url: string][]> = {
  modern: [
    ["Instrument Sans Variable", "normal", sans],
    ["Instrument Sans Variable", "italic", sansItalic],
  ],
  textbook: [
    ["Source Serif 4 Variable", "normal", serif],
    ["Source Serif 4 Variable", "italic", serifItalic],
  ],
  technical: [["JetBrains Mono Variable", "normal", mono]],
};
FONTS["vivid"] = FONTS["modern"]!;

const cached = new Map<string, Promise<Styles>>();

/** The website's style sheets, with their fonts inside, and its script for simulations. */
export function siteStyles(theme: string): Promise<Styles> {
  let styles = cached.get(theme);
  if (!styles) {
    styles = build(theme);
    styles.catch(() => cached.delete(theme));
    cached.set(theme, styles);
  }
  return styles;
}

async function build(theme: string): Promise<Styles> {
  const faces = (FONTS[theme] ?? []).map(
    async ([family, style, url]) =>
      `@font-face{font-family:"${family}";font-style:${style};font-weight:400 700;` +
      `font-display:swap;src:url(${await fontData(url)}) format("woff2")}`,
  );
  const [math, { default: player }, ...fonts] = await Promise.all([
    mathCss(),
    // Large, so not a part of the studio's own script.
    import("@hypomnema/player/player.js?raw"),
    ...faces,
  ]);
  return { theme: fonts.join("") + pageCss + siteCss, math, player };
}
