/**
 * Writes downloaded chess.com months as one PGN file, with the app's own code, for the study in
 * reports/chess-com.
 *
 *   node app/tools/chesscom-games.ts out.pgn months/*.json
 */
import { createWriteStream, readFileSync } from "node:fs";
import { asLichess } from "../src/chesscom.ts";

const [output, ...months] = process.argv.slice(2);
const out = createWriteStream(output);
let games = 0;
for (const month of months) {
  for (const game of JSON.parse(readFileSync(month, "utf8")).games) {
    const pgn = asLichess(game);
    if (!pgn) continue;
    out.write(pgn);
    games++;
  }
}
out.end();
console.log(`${games} games`);
