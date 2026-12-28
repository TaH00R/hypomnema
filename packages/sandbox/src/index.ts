/**
 * Runs untrusted code away from the page. See public/sandbox.html for the isolation and
 * D11 in docs/DECISIONS.md for the reasons. Call only when a person asks to run something.
 */

export type Language = "javascript" | "python";

export interface OutputPart {
  stream: "stdout" | "stderr";
  text: string;
}

export type RunResult = { output: OutputPart[] } & (
  | { status: "finished"; /** Text of the final value, if there is one. */ result?: string }
  | { status: "failed"; error: string }
  | { status: "timedOut" | "tooMuchOutput" | "cancelled" }
);

export interface RunOptions {
  language: Language;
  code: string;
  /** Where the site serves `public/sandbox.html`. */
  sandboxUrl: string;
  /** Folder holding `PYTHON_FILES`, ending in a slash. Needed for Python. */
  pythonUrl?: string;
  /** Time for the snippet itself. */
  timeoutMs?: number;
  /** Time to start the language, before the snippet runs. */
  startupTimeoutMs?: number;
  /** Characters of output, results and errors together. */
  maxOutput?: number;
  onOutput?: (part: OutputPart) => void;
  signal?: AbortSignal;
}

/** Files from the `pyodide` package that a site must serve to offer Python (about 13 MB). */
export const PYTHON_FILES = [
  "pyodide.mjs",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
] as const;

type Files = Record<string, ArrayBuffer>;

type FrameMessage =
  | { type: "ready" | "started" | "tooMuchOutput" }
  | ({ type: "output" } & OutputPart)
  | { type: "finished"; result?: string }
  | { type: "failed"; error: string };

/** Rejects only if the sandbox itself cannot be set up, for example when offline. */
export async function runCode(options: RunOptions): Promise<RunResult> {
  const { language, code, signal, maxOutput = 50_000 } = options;
  const files = language === "python" ? await loadPython(options.pythonUrl) : undefined;
  const output: OutputPart[] = [];
  if (signal?.aborted) return { status: "cancelled", output };

  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    // Never add allow-same-origin: it would give the snippet the site's storage.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.hidden = true;
    frame.src = options.sandboxUrl;

    // The timers live out here because the snippet cannot block or change this page.
    const timeOut = () => finish({ status: "timedOut", output });
    let timer = setTimeout(timeOut, options.startupTimeoutMs ?? 60_000);
    let started = false;

    const finish = (result: RunResult) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      signal?.removeEventListener("abort", onAbort);
      frame.remove(); // Also ends the worker, even in the middle of an endless loop.
      resolve(result);
    };
    const onAbort = () => finish({ status: "cancelled", output });
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const message = event.data as FrameMessage;
      switch (message.type) {
        case "ready":
          // "*" because a sandboxed frame has no origin to name.
          frame.contentWindow!.postMessage({ language, code, files, maxOutput }, "*");
          break;
        case "started":
          // Only once: the snippet can send this too, to try to get more time.
          if (started) break;
          started = true;
          clearTimeout(timer);
          timer = setTimeout(timeOut, options.timeoutMs ?? 10_000);
          break;
        case "output": {
          const part = { stream: message.stream, text: message.text };
          output.push(part);
          options.onOutput?.(part);
          break;
        }
        case "finished":
          return finish({ status: "finished", output, result: message.result });
        case "failed":
          return finish({ status: "failed", output, error: message.error });
        case "tooMuchOutput":
          return finish({ status: "tooMuchOutput", output });
      }
    };
    window.addEventListener("message", onMessage);
    signal?.addEventListener("abort", onAbort);
    document.body.append(frame);
  });
}

const pythonFiles = new Map<string, Promise<Files>>();

/** Fetched by the page, since the sandbox has no network, and kept for the next run. */
function loadPython(url: string | undefined): Promise<Files> {
  if (!url) return Promise.reject(new Error("pythonUrl is needed to run Python"));
  let files = pythonFiles.get(url);
  if (!files) {
    files = Promise.all(
      PYTHON_FILES.map(async (name) => {
        const response = await fetch(url + name);
        if (!response.ok) throw new Error(`could not load ${name} (${response.status})`);
        return [name, await response.arrayBuffer()] as const;
      }),
    ).then(Object.fromEntries<ArrayBuffer>);
    pythonFiles.set(url, files);
    files.catch(() => pythonFiles.delete(url));
  }
  return files;
}
