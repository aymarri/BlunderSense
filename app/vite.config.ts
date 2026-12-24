import { defineConfig } from "vite";

export default defineConfig({
  // GitHub Pages serves the app from a folder, so every address in it is relative.
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
  worker: { format: "es" },
});
