import config from "./playwright.config";

/** Makes the pictures of docs/GUIDE.md. Needs ffmpeg. */
export default {
  ...config,
  testDir: "./guide",
  timeout: 90_000,
  use: { ...config.use, viewport: { width: 1280, height: 760 }, colorScheme: "light" as const },
};
