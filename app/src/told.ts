/** Says why a blunder was bad, and steps through the moves that prove it on a board. */
import type { Board } from "./board.ts";
import { make } from "./dom.ts";
import { type Engine, NO_ENGINE } from "./engine.ts";
import { claims, reasonFor, type Stop, stops } from "./explain.ts";
import type { Blunder } from "./types.ts";
import type { Rust } from "./wasm.ts";

export interface Tools {
  rust: Rust;
  engine: () => Engine;
}

/** Sliding past many blunders should not queue a search for each of them. */
const PAUSE = 250;

export class Told {
  readonly element = make("div", { class: "told", role: "status" });
  #board: Board;
  #tools: Tools;
  #current: Blunder | null = null;

  constructor(board: Board, tools: Tools) {
    this.#board = board;
    this.#tools = tools;
  }

  /** Puts the position on the board, and the reason under it as soon as it is found. */
  show(blunder: Blunder): void {
    this.#current = blunder;
    this.#picture(blunder);
    this.element.hidden = false;
    this.element.replaceChildren(
      make("p", { class: "soft" }, "Stockfish is looking for the reason."),
    );
    setTimeout(() => this.#current === blunder && this.#explain(blunder), PAUSE);
  }

  hide(): void {
    this.#current = null;
    this.element.hidden = true;
  }

  #picture(blunder: Blunder): void {
    this.#board.show({
      fen: blunder.fen,
      white: blunder.white,
      move: blunder.played,
      arrow: "bad",
      label: `The position before ${blunder.san}: ${blunder.fen}`,
    });
  }

  async #explain(blunder: Blunder): Promise<void> {
    const { rust, engine } = this.#tools;
    try {
      const reason = await reasonFor(engine(), rust, blunder.fen, blunder.played);
      if (this.#current !== blunder) return;
      const afterwards = rust.moves(blunder.fen).find((m) => m.uci === blunder.played)!.fen;
      const said = claims(reason.words, blunder.fen, afterwards);
      const best = reason.best && `The engine prefers ${reason.best.san}.`;
      if (!said.length) {
        const none = " There is no one-line reason here that the engine can prove.";
        this.element.replaceChildren(make("p", {}, best, none));
        return;
      }
      const buttons: HTMLElement[] = [];
      const button = (text: string, look: () => void, pressed = false): HTMLElement => {
        const one: HTMLElement = make(
          "button",
          {
            type: "button",
            "aria-pressed": String(pressed),
            onclick: () => {
              for (const b of buttons) b.setAttribute("aria-pressed", String(b === one));
              look();
            },
          },
          text,
        );
        buttons.push(one);
        return one;
      };
      const start = button("The blunder", () => this.#picture(blunder), true);
      const step = ({ san, uci, fen }: Stop) =>
        button(san, () =>
          this.#board.show({ fen, white: blunder.white, move: uci, label: `After ${san}: ${fen}` }),
        );
      this.element.replaceChildren(
        ...said.flatMap(({ claim, from }, i) => [
          make("p", {}, claim.text),
          make("div", { class: "moves" }, i === 0 && start, ...stops(rust, from, claim.line).map(step)),
        ]),
      );
      if (best && !reason.words?.missed) {
        this.element.append(make("p", { class: "soft" }, best));
      }
    } catch {
      if (this.#current === blunder) this.element.replaceChildren(make("p", {}, NO_ENGINE));
    }
  }
}
