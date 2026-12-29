import { toBase64 } from "./bytes";
import { nameFor, type NewImage } from "./images";

/** What the GitHub service can pass on in the memory it has (D28). */
const MAX_BYTES = 10 * 1024 * 1024;

/** Gets a video file ready to be stored, without the place where it was filmed. */
export async function prepareVideo(file: File): Promise<NewImage> {
  const kind = { "video/mp4": "mp4", "video/webm": "webm" }[file.type];
  if (!kind) throw new Error(`${file.name} is not an MP4 or WebM video. Other kinds do not play in every browser.`);
  if (file.size > MAX_BYTES) {
    throw new Error(`${file.name} is larger than 10 MB. Put it on YouTube or Vimeo and add its link instead.`);
  }
  const { width, height } = await readSize(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  removePlace(bytes);
  return { name: `${nameFor(file.name, "video")}.${kind}`, source: toBase64(bytes), width, height };
}

/** Also shows that this browser can play it. */
function readSize(file: File): Promise<{ width: number; height: number }> {
  const video = document.createElement("video");
  const address = URL.createObjectURL(file);
  return new Promise<{ width: number; height: number }>((done, fail) => {
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const { videoWidth: width, videoHeight: height } = video;
      if (width && height) done({ width, height });
      else fail(new Error(`${file.name} has no picture.`));
    };
    video.onerror = () => fail(new Error(`this browser cannot play ${file.name}. Save it as MP4 (H.264) or WebM.`));
    video.src = address;
  }).finally(() => URL.revokeObjectURL(address));
}

/**
 * Phones write the place as text such as `+48.8577+002.2950/`. Zeros of the same length take
 * its place, so that nothing else in the file moves.
 */
export function removePlace(bytes: Uint8Array): void {
  const text = new TextDecoder("latin1").decode(bytes);
  for (const { 0: place, index } of text.matchAll(/[+-]\d{2}\.\d{2,}[+-]\d{3}\.\d{2,}(?:[+-]\d+(?:\.\d+)?)?\//g)) {
    for (let i = 0; i < place.length; i++) if (/\d/.test(place[i]!)) bytes[index + i] = 0x30;
  }
}
