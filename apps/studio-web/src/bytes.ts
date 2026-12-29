import { isBinary } from "@hypomnema/core";

/** What a file contains, from the way it is stored. */
export const toBytes = (path: string, source: string): Uint8Array<ArrayBuffer> =>
  isBinary(path)
    ? Uint8Array.from(atob(source), (char) => char.charCodeAt(0))
    : new TextEncoder().encode(source);

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In parts, because a function takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
