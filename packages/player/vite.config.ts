import { defineConfig } from "vite";

/** One file without imports, because browsers load no modules from a folder on disk. */
export default defineConfig({
  build: {
    lib: { entry: "src/main.ts", formats: ["iife"], name: "hypomnemaPlayer", fileName: () => "player.js" },
  },
});
