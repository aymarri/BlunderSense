/**
 * Scores a file of games with the app's own engine and the app's own code, for the studies.
 *
 *   node app/tools/score-games.ts games.pgn scored.pgn [jobs] ['{"nodes":20000}']
 *
 * The setting is the app's own, with changes at the end if some are to be tried. Scores that are
 * already there are thrown away first. A file next to the games, with .sides after the name and
 * "game white" or "game black" on every line, says whose moves get the second look.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Splitter } from "../src/games.ts";
import {
  HASH,
  NEW_GAME,
  orders,
  readScore,
  type Score,
  scores,
  SETTING,
  type Setting,
  withScores,
} from "../src/score.ts";
import { Rust } from "../src/wasm.ts";

const [input, output, jobs = "4", changes = "{}"] = process.argv.slice(2);
const setting: Setting = { ...SETTING, ...JSON.parse(changes) };
const here = (name: string) => new URL(`../public/${name}`, import.meta.url);
const rust = await Rust.start(readFileSync(here("blundersense.wasm")));

const sides = new Map<string, "white" | "black">();
const sidesFile = `${input}.sides`;
if (existsSync(sidesFile)) {
  for (const line of readFileSync(sidesFile, "utf8").trim().split("\n")) {
    const [game, side] = line.split(" ");
    sides.set(game, side as "white" | "black");
  }
}

// Node takes every .js file in app/ for a module, and the engine is not one. A copy elsewhere works.
const folder = mkdtempSync(join(tmpdir(), "engine-"));
for (const kind of ["js", "wasm"]) {
  const name = `stockfish-19-lite-single.${kind}`;
  copyFileSync(here(`engine/${name}`), join(folder, name));
}

class Engine {
  #process: ChildProcessWithoutNullStreams;
  #hear: (line: string) => void = () => {};
  nodes = 0;

  constructor() {
    this.#process = spawn(process.execPath, [join(folder, "stockfish-19-lite-single.js")]);
    createInterface({ input: this.#process.stdout }).on("line", (line) => this.#hear(line));
  }

  talk<T>(commands: string[], listen: (line: string) => T | undefined): Promise<T> {
    return new Promise((done) => {
      this.#hear = (line) => {
        const answer = listen(line);
        if (answer !== undefined) done(answer);
      };
      this.#process.stdin.write(`${commands.join("\n")}\n`);
    });
  }

  ready = (commands: string[]) =>
    this.talk([...commands, "isready"], (line) => line === "readyok" || undefined);

  search(moves: string[], nodes: number): Promise<Score> {
    let last: Score = { kind: "cp", value: 0 };
    let looked = 0;
    return this.talk(orders(moves, nodes), (line) => {
      last = readScore(line) ?? last;
      looked = Number(line.match(/ nodes (\d+)/)?.[1] ?? looked);
      if (!line.startsWith("bestmove")) return undefined;
      this.nodes += looked;
      return last;
    });
  }

  quit() {
    this.#process.kill();
  }
}

const queue: string[] = [];
const splitter = new Splitter();
for await (const part of createReadStream(input, "utf8")) queue.push(...splitter.add(part));
queue.push(...splitter.end());

const out = createWriteStream(output);
const started = Date.now();
const total = queue.length;
let [games, positions, nodes, left] = [0, 0, 0, 0];
await Promise.all(
  Array.from({ length: Number(jobs) }, async () => {
    const engine = new Engine();
    await engine.ready(["uci", `setoption name Hash value ${HASH}`]);
    for (let pgn = queue.shift(); pgn; pgn = queue.shift()) {
      const plain = pgn.replace(/\[%eval [^\]]*\] ?/g, "");
      const [game] = rust.bare(plain);
      if (!game) {
        left++;
        continue;
      }
      await engine.ready([NEW_GAME]);
      const found = await scores(
        game,
        (moves, count) => engine.search(moves, count),
        setting,
        sides.get(game.id),
      );
      const text = withScores(plain, found);
      if (!text) {
        left++;
        continue;
      }
      out.write(`${text.trim()}\n\n`);
      games++;
      positions += found.filter(Boolean).length;
      if (games % 200 === 0) console.error(`${games} of ${total}`);
    }
    nodes += engine.nodes;
    engine.quit();
  }),
);
out.end();
rmSync(folder, { recursive: true });
const seconds = (Date.now() - started) / 1000;
console.log(
  JSON.stringify({ games, left, positions, nodes, seconds, perPosition: Math.round(nodes / positions) }),
);
