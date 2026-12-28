import { defineConfig } from "@playwright/test";

// The three engines differ in how sandboxed workers behave, so all of them must pass.
// WebKit needs system libraries that not every Linux has; set BROWSERS to choose.
const browsers = (process.env["BROWSERS"] ?? "chromium,firefox,webkit").split(",");

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  fullyParallel: true,
  use: { baseURL: "http://localhost:4180/some/folder/" },
  projects: browsers.map((name) => ({ name, use: { browserName: name as "chromium" } })),
  webServer: {
    command: "vite build && node e2e/server.mjs",
    url: "http://localhost:4180/some/folder/",
  },
});
