import { type Page } from "@hypomnema/core";
import { imageData, imageFiles, type FindImage } from "@hypomnema/renderer";
import { createContext } from "react";
import { toBase64 } from "./bytes";
import { newId } from "./ids";
import { addImage, getFile } from "./store";

/** Where the pictures of the open workspace are. */
export interface ImagePlace {
  workspace: string;
  /** The assets folder. */
  folder: string;
  /** While others edit too: gets a file that only they have. */
  fetchFile?: ((file: string) => Promise<string | undefined>) | undefined;
}
export const ImagePlaceContext = createContext<ImagePlace>({ workspace: "", folder: "" });

export async function loadImage({ workspace, folder }: ImagePlace, file: string) {
  const stored = await getFile(workspace, `${folder}/${file}`);
  return stored && imageData(stored.path, stored.source);
}

/** Like `loadImage`, but waits for a file that has to come from others. */
export async function fetchImage(place: ImagePlace, file: string) {
  const source = (await loadImage(place, file)) ?? (await place.fetchFile?.(file));
  return source && loadImage(place, file);
}

/** Returns the name it was stored under. */
export function addFile({ workspace, folder, fetchFile }: ImagePlace, name: string, source: string) {
  // Someone else may have another picture of this name, which only shows when both are saved.
  const free = fetchFile ? name.replace(/\.\w+$/, `-${newId("n").slice(-6)}$&`) : name;
  return addImage(workspace, folder, free, source);
}

/** Reads all pictures of a page, so that it can be shown at once. */
export async function loadImages(place: ImagePlace, page: Page): Promise<FindImage> {
  const files = [...new Set(imageFiles(page))];
  const images = new Map(
    await Promise.all(files.map(async (file) => [file, await loadImage(place, file)] as const)),
  );
  return (file) => images.get(file);
}

const MAX_BYTES = 10 * 1024 * 1024;
/** Sharp on any screen at the width of a page, and small enough for readers on a phone. */
const MAX_SIDE = 2400;

export interface NewImage {
  name: string;
  source: string;
  width: number;
  height: number;
}

/**
 * Gets a picture ready to be stored. Photos are written anew, which removes hidden details such
 * as the place where they were taken.
 */
export async function prepareImage(file: File, maxSide = MAX_SIDE): Promise<NewImage> {
  const name = nameFor(file.name);
  if (file.type === "image/svg+xml") return prepareSvg(name, await file.text());
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} is not a picture this browser can read. Use PNG, JPEG, GIF, WebP or SVG.`);
  }
  let { width, height } = bitmap;
  let blob: Blob = file;
  const isGif = file.type === "image/gif";
  const keeps = isGif || ["image/png", "image/webp"].includes(file.type);
  const isLarge = Math.max(width, height) > maxSide;
  // A GIF may move, which a drawing of it would not.
  if (!isGif && (!keeps || isLarge || (await hasDetails(file)))) {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    [width, height] = [Math.round(width * scale), Math.round(height * scale)];
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width, height });
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
    const type = file.type === "image/jpeg" || file.type === "image/webp" ? file.type : "image/png";
    blob = await new Promise((done, fail) =>
      canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("the picture is too large"))), type, 0.9),
    );
  }
  bitmap.close();
  if (blob.size > MAX_BYTES) throw new Error(`${file.name} is larger than 10 MB.`);
  const kind = { "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[blob.type] ?? "png";
  const source = toBase64(new Uint8Array(await blob.arrayBuffer()));
  return { name: `${name}.${kind}`, source, width, height };
}

/** Whether a PNG or WebP file holds a block of camera details. */
async function hasDetails(file: File): Promise<boolean> {
  return /eXIf|EXIF|Exif/.test(new TextDecoder("latin1").decode(await file.arrayBuffer()));
}

/** Whether an SVG file holds a program. It never runs inside a page, but could if opened by itself. */
export function hasProgram(svg: string): boolean {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  return [root, ...root.querySelectorAll("*")].some(
    ({ localName, attributes }) =>
      ["script", "foreignObject", "iframe"].includes(localName) ||
      [...attributes].some(({ name, value }) => /^on/i.test(name) || /^\s*javascript:/i.test(value)),
  );
}

function prepareSvg(name: string, source: string): NewImage {
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (root.localName !== "svg") throw new Error("this SVG picture is damaged.");
  if (hasProgram(source)) throw new Error("this SVG picture contains a program. Save it as PNG instead.");
  if (source.length > MAX_BYTES) throw new Error("this picture is larger than 10 MB.");
  const box = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number) ?? [];
  const side = (name: string, fallback?: number) => {
    const size = Math.round(parseFloat(root.getAttribute(name)?.match(/^[\d.]+(px|pt)?$/)?.[0] ?? "") || fallback || 0);
    return size > 0 ? size : 600;
  };
  return { name: `${name}.svg`, source, width: side("width", box[2]), height: side("height", box[3]) };
}

/** A short name that works in addresses and on every system. */
export const nameFor = (name: string, other = "picture") =>
  name
    .replace(/\.[^.]*$/, "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "") || other;
