import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** A meta tag, because GitHub Pages cannot send headers. */
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // Equations are positioned with inline styles.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  // `data:` covers small fonts that the build inlines; "Save as web page" reads them.
  "connect-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Not used by the dev server, which needs inline scripts. */
const securityPolicy: Plugin = {
  name: "security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: POLICY },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({ plugins: [react(), securityPolicy] });
