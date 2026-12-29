import { toBase64 } from "./bytes";

// What the desktop and mobile apps do differently from a browser (D29).

export const isNative = __NATIVE__;

/** The studio's window in Tauri. It offers a single command. */
declare global {
  interface Window {
    __TAURI_INTERNALS__?: { invoke<T>(command: string, args: object): Promise<T> };
    /** Put there by the shell when a browser opens the app after signing in. */
    hypomnemaCode?: string | undefined;
  }
}

/** Asks where to save a file. Phones have no downloads for pages in an app. */
export async function saveNatively(name: string, content: string | Uint8Array): Promise<void> {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  try {
    await window.__TAURI_INTERNALS__!.invoke("save_file", { name, content: toBase64(bytes) });
  } catch (error) {
    throw new Error(`the file could not be saved: ${String(error)}`);
  }
}

const SESSION = "hypomnema-session";
const VERIFIER = "hypomnema-sign-in";
/** Sent to the window when a sign-in has worked, or failed with a reason as its detail. */
export const SIGNED_IN = "hypomnema-signed-in";

/** What proves to the GitHub service who this is. A browser has a cookie for that instead. */
export function readSecret(): string | undefined {
  const saved = localStorage.getItem(SESSION);
  if (!saved) return undefined;
  const { secret, until } = JSON.parse(saved) as { secret: string; until: number };
  return until > Date.now() ? secret : undefined;
}
export const forgetSecret = () => localStorage.removeItem(SESSION);

const base64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** Begins a sign-in and returns the address for the person's own browser. */
export async function beginSignIn(service: string): Promise<string> {
  // Kept if there is one, so that a browser page from a moment ago still works.
  const verifier = localStorage.getItem(VERIFIER) ?? base64Url(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem(VERIFIER, verifier);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return `${service}/login?app=${base64Url(new Uint8Array(hash))}`;
}

/** Gets the sign-in that the browser made, with the code that it was given. */
export async function finishSignIn(service: string, code: string): Promise<void> {
  const verifier = localStorage.getItem(VERIFIER);
  if (!verifier) throw new Error("press Connect to GitHub first");
  const response = await fetch(`${service}/session`, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  }).catch(() => {
    throw new Error("the GitHub connection service cannot be reached");
  });
  const reply = (await response.json().catch(() => ({}))) as { secret?: string; lifetime?: number; message?: string };
  if (!response.ok || !reply.secret) throw new Error(reply.message ?? "the sign-in did not work. Try again");
  localStorage.setItem(SESSION, JSON.stringify({ secret: reply.secret, until: Date.now() + reply.lifetime! * 1000 }));
  localStorage.removeItem(VERIFIER);
  window.dispatchEvent(new CustomEvent(SIGNED_IN));
}

/** Waits for the browser to open the app with a code. */
export function listenForCodes(service: string) {
  const take = () => {
    const code = window.hypomnemaCode;
    window.hypomnemaCode = undefined;
    // Without a sign-in of ours it is from a page that only pretends.
    if (!code || !localStorage.getItem(VERIFIER)) return;
    finishSignIn(service, code).catch(({ message }: Error) =>
      window.dispatchEvent(new CustomEvent(SIGNED_IN, { detail: message })),
    );
  };
  window.addEventListener("hypomnema-code", take);
  take();
}
