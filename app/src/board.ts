/** A chess board. Still, or one you can move on by tapping. */
import { draw, make } from "./dom.ts";
import type { Legal } from "./types.ts";

const FILES = "abcdefgh";
const NAMES: Record<string, string> = {
  P: "pawn",
  N: "knight",
  B: "bishop",
  R: "rook",
  Q: "queen",
  K: "king",
};

/** Piece letters by square name, such as `{ e1: "K" }`. */
export function pieces(fen: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [i, row] of fen.split(" ")[0].split("/").entries()) {
    let file = 0;
    for (const letter of row) {
      if (letter >= "1" && letter <= "8") file += Number(letter);
      else found.set(`${FILES[file++]}${8 - i}`, letter);
    }
  }
  return found;
}

const nameOf = (letter: string) =>
  `${letter === letter.toUpperCase() ? "white" : "black"} ${NAMES[letter.toUpperCase()]}`;

const picture = (letter: string): SVGElement => {
  const svg = draw("svg", { viewBox: "0 0 45 45", "aria-hidden": "true" });
  const colour = letter === letter.toUpperCase() ? "w" : "b";
  svg.append(draw("use", { href: `#${colour}${letter.toUpperCase()}` }));
  return svg;
};

export interface View {
  fen: string;
  /** Whose side is at the bottom. */
  white: boolean;
  /** A move to mark, like "e2e4". */
  move?: string;
  /** Draws the move as an arrow too. */
  arrow?: "bad" | "good";
  /** Says what the board shows, for people who cannot see it. */
  label: string;
}

export class Board {
  readonly element: HTMLElement;
  #view?: View;
  #legal: Legal[] = [];
  #from: string | null = null;
  #played: (move: Legal) => void = () => {};

  constructor() {
    this.element = make("div", { class: "board" });
    this.element.addEventListener("click", (event) => {
      const square = (event.target as Element).closest<HTMLElement>("[data-square]");
      if (square && this.#legal.length) this.#tap(square.dataset.square!);
    });
  }

  /** Shows a position. Without `legal` it is a picture. */
  show(view: View, legal: Legal[] = [], played: (move: Legal) => void = () => {}): void {
    this.#view = view;
    this.#legal = legal;
    this.#played = played;
    this.#from = null;
    this.#paint();
  }

  #tap(square: string): void {
    if (this.#from && this.#from !== square) {
      const moves = this.#legal.filter((m) => m.uci.startsWith(this.#from + square));
      if (moves.length > 1) return this.#promote(moves);
      if (moves.length) return this.#play(moves[0]);
    }
    const mine = this.#legal.some((m) => m.uci.startsWith(square));
    this.#from = mine && this.#from !== square ? square : null;
    this.#paint();
    this.element.querySelector<HTMLElement>(`[data-square="${square}"]`)?.focus();
  }

  #play(move: Legal): void {
    this.#from = null;
    this.#played(move);
  }

  #promote(moves: Legal[]): void {
    const white = this.#view!.fen.split(" ")[1] === "w";
    const choice = make("div", { class: "promote", role: "group", "aria-label": "Promote to" });
    for (const letter of "qrbn") {
      const move = moves.find((m) => m.uci.endsWith(letter));
      if (!move) continue;
      const button = make("button", {
        type: "button",
        "aria-label": NAMES[letter.toUpperCase()],
        onclick: () => this.#play(move),
      });
      button.append(picture(white ? letter.toUpperCase() : letter));
      choice.append(button);
    }
    this.element.append(choice);
    choice.querySelector("button")?.focus();
  }

  #paint(): void {
    const { fen, white, move, arrow, label } = this.#view!;
    const on = pieces(fen);
    const live = this.#legal.length > 0;
    const targets = new Set(
      this.#legal.filter((m) => m.uci.startsWith(this.#from ?? "-")).map((m) => m.uci.slice(2, 4)),
    );
    this.element.replaceChildren();
    this.element.setAttribute("role", live ? "group" : "img");
    this.element.setAttribute("aria-label", label);
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const file = white ? column : 7 - column;
        const rank = white ? 8 - row : row + 1;
        const square = `${FILES[file]}${rank}`;
        const piece = on.get(square);
        const marked = move && (move.startsWith(square) || move.slice(2, 4) === square);
        const shade = (file + rank) % 2 ? "dark" : "light";
        const cell = make(live ? "button" : "div", {
          class: [
            shade,
            marked && "marked",
            square === this.#from && "picked",
            targets.has(square) && (piece ? "take" : "target"),
          ]
            .filter(Boolean)
            .join(" "),
          "data-square": square,
          type: live && "button",
          "aria-label": live && `${square}${piece ? `, ${nameOf(piece)}` : ""}`,
          "aria-pressed": live && square === this.#from && "true",
        });
        if (piece) cell.append(picture(piece));
        if (column === 0) cell.append(make("span", { class: "rank" }, rank));
        if (row === 7) cell.append(make("span", { class: "file" }, FILES[file]));
        this.element.append(cell);
      }
    }
    if (move && arrow) this.element.append(arrowFor(move, white, arrow));
  }
}

function arrowFor(move: string, white: boolean, tone: string): SVGElement {
  const spot = (square: string) => {
    const [file, rank] = [FILES.indexOf(square[0]), Number(square[1]) - 1];
    return white ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
  };
  const [x, y] = spot(move.slice(0, 2));
  const [toX, toY] = spot(move.slice(2, 4));
  const length = Math.hypot(toX - x, toY - y);
  const [dx, dy] = [(toX - x) / length, (toY - y) / length];
  const [neckX, neckY] = [toX - dx * 0.36, toY - dy * 0.36];
  const svg = draw("svg", { viewBox: "0 0 8 8", class: `arrow ${tone}`, "aria-hidden": "true" });
  svg.append(
    draw("line", { x1: x, y1: y, x2: neckX, y2: neckY, "stroke-width": 0.16 }),
    draw("path", {
      d:
        `M${toX} ${toY}L${neckX - dy * 0.24} ${neckY + dx * 0.24}` +
        `L${neckX + dy * 0.24} ${neckY - dx * 0.24}Z`,
    }),
  );
  return svg;
}
