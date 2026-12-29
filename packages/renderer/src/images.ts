import { isBinary, type JsonValue, type Page } from "@hypomnema/core";

/** The address of a picture in the assets folder, or `undefined` if it is missing. */
export type FindImage = (file: string) => string | undefined;

/** The contents of a picture file as a `data:` address. */
export function imageData(path: string, source: string): string {
  const kind = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (isBinary(path)) return `data:image/${kind === "jpg" ? "jpeg" : kind};base64,${source}`;
  // Shown only by `<img>`, where browsers run no scripts from it.
  return `data:image/svg+xml,${encodeURIComponent(source)}`;
}

/** The files that a page's pictures name. */
export const imageFiles = (page: Page): string[] =>
  page.blocks.flatMap(({ type, version, data }) => {
    const file = type === "image" && version === 1 && (data as { file?: JsonValue } | null)?.file;
    return typeof file === "string" ? [file] : [];
  });
