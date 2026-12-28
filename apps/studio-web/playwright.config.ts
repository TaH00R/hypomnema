import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 15_000,
  fullyParallel: true,
  use: { baseURL: "http://localhost:4173" },
  webServer: { command: "pnpm --filter @hypomnema/renderer build && pnpm build && pnpm preview", url: "http://localhost:4173" },
});
