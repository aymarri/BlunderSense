/**
 * Playing a mistake out from the other side: the visitor is the opponent now and has to find the moves
 * that punish it. Stockfish answers for the side that went wrong.
 */
import type { Board } from "./board.ts";
import { make } from "./dom.ts";
import type { Look } from "./engine.ts";
import { AS_GOOD } from "./explain.ts";
import type { Tools } from "./told.ts";
import type { Legal } from "./types.ts";

/** More moves would be a game of their own. */
const ROUNDS = 3;
/** From here on it is won, and nobody needs to see more. */
const WON = 0.97;
/** Long enough to see what was played. */
const PAUSE = 700;

interface Place {
  board: Board;
  /** Gets the words and the buttons for under the board. */
  say: (words: (HTMLElement | string)[], buttons: HTMLElement[]) => void;
  /** The way back to the exercise. */
  back: () => HTMLElement;
}

/** `fen` is the position after the mistake. */
export async function punish(
  { rust, engine }: Tools,
  { board, say, back }: Place,
  fen: string,
): Promise<void> {
  const white = fen.split(" ")[1] === "w";
  let round = 1;
  // Leaving in the middle must not bring this back a moment later.
  let here = true;
  const leave = () => {
    const button = back();
    button.addEventListener("click", () => (here = false));
    return button;
  };
  const wait = () => new Promise((done) => setTimeout(done, PAUSE));

  async function ask(now: string, start: string): Promise<void> {
    const legal = rust.moves(now);
    const looking = engine().look(now);
    looking.catch(() => {});
    const show = () => {
      if (!here) return;
      board.show({ fen: now, white, label: "Your move for the other side" }, legal, (m) => check(m));
    };
    const buttons = () => [button("Show me", () => void give()), leave()];
    show();
    say([start], buttons());

    async function check(move: Legal): Promise<void> {
      say([`Checking ${move.san}.`], []);
      const best = await looking;
      const good =
        move.uci === best.line[0] ||
        (move.over ? move.check : 1 - (await engine().look(move.fen)).chance >= best.chance - AS_GOOD);
      if (!here) return;
      if (good) return next(move, best, `${move.san}, exactly.`);
      show();
      say([`${move.san} lets it slip. There is something stronger.`], buttons());
    }
    async function give(): Promise<void> {
      const best = await looking;
      const move = legal.find((m) => m.uci === best.line[0]);
      if (here && move) await next(move, best, `${move.san} is the move.`);
    }
  }

  async function next(move: Legal, best: Look, words: string): Promise<void> {
    board.show({ fen: move.fen, white, move: move.uci, label: `After ${move.san}` });
    if (move.over || round === ROUNDS || (round > 1 && best.chance >= WON)) {
      const end = move.over && move.check ? "That is checkmate." : "That is how it is punished.";
      return say([`${words} ${end}`], [leave()]);
    }
    say([words], []);
    const [reply] = await Promise.all([engine().look(move.fen), wait()]);
    if (!here) return;
    const answer = rust.moves(move.fen).find((m) => m.uci === reply.line[0]);
    if (!answer || answer.over) return say([`${words} That is how it is punished.`], [leave()]);
    round++;
    board.show({ fen: answer.fen, white, move: answer.uci, label: `After ${answer.san}` });
    await wait();
    if (here) await ask(answer.fen, `They play ${answer.san}. Go on.`);
  }

  const button = (text: string, onclick: () => void) =>
    make("button", { type: "button", class: "plain", onclick }, text);
  await ask(fen, "You are the opponent now. Find the move that punishes it.");
}
