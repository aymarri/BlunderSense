import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/** Which version this is, for the self check: the day and the commit it was built from. */
function build(): string {
  try {
    return execSync("git log -1 --format=%cs-%h", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

const PUBLIC = new URL("public/", import.meta.url);
/** These keep one address for good, because browsers and people look for them there. */
const PLAIN = /^(sw\.js|manifest\.webmanifest|icon.*|.*\.txt)$/;

/** A short hash for every other file in public/, so that its address changes with it. */
function files(): Record<string, string> {
  const all = readdirSync(PUBLIC, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    all
      .filter((entry) => entry.isFile() && !PLAIN.test(entry.name))
      .map((entry) => {
        const path = `${entry.parentPath}/${entry.name}`;
        const hash = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 10);
        return [relative(fileURLToPath(PUBLIC), path), hash];
      })
      .sort(),
  );
}

/** Writes files.json, which says what the newest version is and everything it consists of. */
const listed = (version: string, known: Record<string, string>): Plugin => ({
  name: "files",
  apply: "build",
  enforce: "post",
  generateBundle(_, bundle) {
    const built = Object.keys(bundle).filter((name) => name.startsWith("assets/"));
    const kept = Object.entries(known).map(([name, hash]) => `${name}?v=${hash}`);
    const icons = ["manifest.webmanifest", "icon.svg", "icon-192.png"];
    const source = JSON.stringify({ version, files: [...built, ...kept, ...icons] });
    this.emitFile({ type: "asset", fileName: "files.json", source });
  },
});

/** The same for as long as the model and the chess code are the same. */
function judge(): string {
  const hash = createHash("sha256");
  for (const name of ["blundersense.wasm", "model.bin", "habits.bin"]) {
    hash.update(readFileSync(new URL(`public/${name}`, import.meta.url)));
  }
  return hash.digest("hex").slice(0, 12);
}

/** What the code needs to know about the files it was built with. */
function known() {
  const [version, all] = [build(), files()];
  return {
    plugins: [listed(version, all)],
    define: {
      __BUILD__: JSON.stringify(version),
      __JUDGE__: JSON.stringify(judge()),
      __FILES__: JSON.stringify(all),
    },
  };
}

export default defineConfig(({ isPreview }) => ({
  // GitHub Pages serves the app from a folder, so every address in it is relative.
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
  worker: { format: "es" },
  // The preview shows what is built already, on a machine that may not have the parts.
  ...(isPreview ? {} : known()),
}));
