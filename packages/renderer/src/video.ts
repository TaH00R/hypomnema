/** A video on a site that we can show inside a page. */
export interface Embed {
  site: "YouTube" | "Vimeo";
  /** The site's player. Readers' browsers ask for it only after they choose to. */
  player: string;
}

/** The only addresses that pages may show inside themselves. */
export const PLAYERS = "https://www.youtube-nocookie.com https://player.vimeo.com";

/** Finds the video that a link leads to. Other links are shown as links. */
export function readVideoLink(link: string): Embed | undefined {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const [first = "", second = ""] = url.pathname.split("/").filter(Boolean);
  if (["youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) {
    const id =
      host === "youtu.be"
        ? first
        : first === "watch"
          ? (url.searchParams.get("v") ?? "")
          : ["embed", "shorts", "live"].includes(first)
            ? second
            : "";
    if (!/^[\w-]{11}$/.test(id)) return undefined;
    const start = readStart(url.searchParams.get("t") ?? url.searchParams.get("start") ?? "");
    const player = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start ? `&start=${start}` : ""}`;
    return { site: "YouTube", player };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const [id, key = ""] = first === "video" ? [second] : [first, second];
    if (!/^\d{1,12}$/.test(id ?? "")) return undefined;
    // Videos that are not listed have a key in their link.
    const secret = url.searchParams.get("h") ?? key;
    const more = /^[0-9a-f]+$/.test(secret) ? `&h=${secret}` : "";
    return { site: "Vimeo", player: `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1${more}` };
  }
  return undefined;
}

/** `90`, `90s` or `1h2m3s`, in seconds. */
function readStart(text: string): number {
  const [, hours = 0, minutes = 0, seconds = 0] = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s?)?$/.exec(text) ?? [];
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}
