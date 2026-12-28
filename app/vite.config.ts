import { execSync } from "node:child_process";
import { defineConfig } from "vite";

/** Which version this is, for the self check: the day and the commit it was built from. */
function build(): string {
  try {
    return execSync("git log -1 --format=%cs-%h", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  // GitHub Pages serves the app from a folder, so every address in it is relative.
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
  worker: { format: "es" },
  define: { __BUILD__: JSON.stringify(build()) },
});
