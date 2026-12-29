import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

/** Which version this is, for the self check: the day and the commit it was built from. */
function build(): string {
  try {
    return execSync("git log -1 --format=%cs-%h", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** The same for as long as the model and the chess code are the same. */
function judge(): string {
  const hash = createHash("sha256");
  for (const name of ["blundersense.wasm", "model.bin", "habits.bin"]) {
    hash.update(readFileSync(new URL(`public/${name}`, import.meta.url)));
  }
  return hash.digest("hex").slice(0, 12);
}

export default defineConfig(({ isPreview }) => ({
  // GitHub Pages serves the app from a folder, so every address in it is relative.
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
  worker: { format: "es" },
  // The preview shows what is built already, on a machine that may not have the parts.
  define: isPreview ? {} : { __BUILD__: JSON.stringify(build()), __JUDGE__: JSON.stringify(judge()) },
}));
