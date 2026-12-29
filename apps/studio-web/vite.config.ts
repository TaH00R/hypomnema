import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { PLAYERS } from "../../packages/renderer/src/video.ts";

/**
 * The GitHub service (D13). The development server uses a local one; a build has GitHub
 * features only if BROKER_URL is set, to "." if the service has the same address (D28).
 */
const brokerUrl = (command: string) =>
  process.env["BROKER_URL"] ?? (command === "serve" ? "http://localhost:8787" : "");

/** Set for the desktop and mobile apps (D29). */
const isNative = process.env["NATIVE"] === "1";

/** A meta tag, because GitHub Pages cannot send headers. */
const policy = (broker: string) => [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // Equations are positioned with inline styles.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  `frame-src 'self' ${PLAYERS}`,
  // `data:` covers small fonts that the build inlines; "Save as web page" reads them.
  `connect-src 'self' data: ${broker === "." ? "" : `${broker} ${broker.replace(/^http/, "ws")}`}${isNative ? " ipc: http://ipc.localhost" : ""}`.trim(),
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Not used by the dev server, which needs inline scripts. */
const securityPolicy = (broker: string): Plugin => ({
  name: "security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: policy(broker) },
      injectTo: "head-prepend",
    },
  ],
});

export default defineConfig(({ command }) => {
  const broker = brokerUrl(command);
  return {
    plugins: [react(), securityPolicy(broker)],
    define: { __BROKER_URL__: JSON.stringify(broker), __NATIVE__: JSON.stringify(isNative) },
  };
});
