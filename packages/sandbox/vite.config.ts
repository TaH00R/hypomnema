import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { PYTHON_FILES } from "./src/index";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Builds the test page the way a site would use the sandbox: plain files, any folder. */
export default defineConfig({
  root: here("e2e/harness"),
  base: "./",
  publicDir: here("public"),
  build: { outDir: here("dist"), emptyOutDir: true },
  plugins: [
    {
      name: "python-files",
      closeBundle() {
        for (const file of PYTHON_FILES) {
          cpSync(here(`node_modules/pyodide/${file}`), here(`dist/python/${file}`));
        }
      },
    },
  ],
});
