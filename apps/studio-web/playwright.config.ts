import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 15_000,
  fullyParallel: true,
  use: { baseURL: "http://localhost:4173" },
  webServer: [{
    // Its own folder, so that a test build with a fake broker is never released by mistake.
    command:
      "pnpm --filter @hypomnema/renderer build && pnpm build --outDir dist-e2e && pnpm preview --outDir dist-e2e",
    env: { BROKER_URL: "http://broker.test" },
    url: "http://localhost:4173",
  }, {
    // The studio as it is in the desktop and mobile apps.
    command: "pnpm build --outDir dist-e2e-native && pnpm exec vite preview --port 4174 --strictPort --bypass-lock --outDir dist-e2e-native",
    env: { BROKER_URL: "http://broker.test", NATIVE: "1" },
    url: "http://localhost:4174",
  }],
});
