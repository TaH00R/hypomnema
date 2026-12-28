import { runCode, type RunOptions } from "../../src/index";

const run = (options: Partial<RunOptions> & Pick<RunOptions, "language" | "code">) =>
  runCode({ sandboxUrl: "sandbox.html", pythonUrl: "python/", ...options });

declare global {
  interface Window {
    run: typeof run;
  }
}
window.run = run;
