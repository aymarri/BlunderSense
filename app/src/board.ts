/** A chess board. Still, or one you can move on by dragging, by tapping or by keyboard. */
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

const STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Further than this, in pixels, and a press has become a drag. */
const DRAG = 5;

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

/**
 * Which piece on the old board is which piece on the new one, as pairs of squares from and to. Pieces
 * that stay come first, then the move itself, then whatever else is of the same kind.
 */
export function journeys(
  before: Map<string, string>,
  after: Map<string, string>,
  move?: string,
): Map<string, string> {
  const pairs = new Map<string, string>();
  const free = new Map(before);
  const pair = (from: string, to: string) => {
    pairs.set(to, from);
    free.delete(from);
  };
  for (const [square, letter] of after) if (before.get(square) === letter) pair(square, square);
  if (move) {
    const [from, to] = [move.slice(0, 2), move.slice(2, 4)];
    // A pawn that promotes arrives as another piece, and still it is the one that moved.
    if (free.has(from) && after.has(to) && !pairs.has(to)) pair(from, to);
  }
  for (const [to, letter] of after) {
    if (pairs.has(to)) continue;
    const same = [...free].find(([, other]) => other === letter);
    if (same) pair(same[0], to);
  }
  return pairs;
}

const nameOf = (letter: string) =>
  `${letter === letter.toUpperCase() ? "white" : "black"} ${NAMES[letter.toUpperCase()]}`;

const symbol = (letter: string): string =>
  `#${letter === letter.toUpperCase() ? "w" : "b"}${letter.toUpperCase()}`;

const picture = (letter: string): SVGElement => {
  const svg = draw("svg", { viewBox: "0 0 45 45", "aria-hidden": "true" });
  svg.append(draw("use", { href: symbol(letter) }));
  return svg;
};

/** The board colours a visitor can choose. The first one is the usual one. */
export const COLOURS = { ink: "Ink", club: "Club green", wood: "Wood", print: "Old print" };
const CHOSEN = "blundersense-board";

/** Uses the remembered colour, or remembers a new one. */
export function boardColour(chosen?: string): string {
  let colour = chosen;
  try {
    if (chosen) localStorage.setItem(CHOSEN, chosen);
    else colour = localStorage.getItem(CHOSEN) ?? undefined;
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
  if (!colour || !(colour in COLOURS)) colour = "ink";
  document.documentElement.dataset.board = colour;
  return colour;
}

export const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface View {
  fen: string;
  /** Whose side is at the bottom. */
  white: boolean;
  /** A move to mark, like "e2e4". */
  move?: string;
  /** Draws the move as an arrow too. */
  arrow?: "bad" | "good" | "asked";
  /** Says what the board shows, for people who cannot see it. */
  label: string;
}

interface Hold {
  from: string;
  x: number;
  y: number;
  /** It was already picked up before this press, so letting go here puts it down. */
  again: boolean;
  moved: boolean;
}

export class Board {
  readonly element: HTMLElement;
  /** Turns the board and changes its colour. Goes below the board where there is room for it. */
  readonly tools: HTMLElement;
  #squares = make("div", { class: "squares" });
  #men = make("div", { class: "men", "aria-hidden": "true" });
  #view?: View;
  #legal: Legal[] = [];
  #from: string | null = null;
  #hold: Hold | null = null;
  #over: string | null = null;
  #turned = false;
  /** The square the keyboard is on. The board is one stop for Tab, and arrow keys move within it. */
  #at: string | null = null;
  #played: (move: Legal) => void = () => {};
  #cells = new Map<string, HTMLElement>();
  #standing = new Map<string, { letter: string; svg: SVGElement }>();

  constructor() {
    this.element = make("div", { class: "board" }, this.#squares, this.#men);
    this.tools = this.#makeTools();
    this.element.addEventListener("pointerdown", (event) => this.#press(event));
    this.element.addEventListener("pointermove", (event) => this.#drag(event));
    this.element.addEventListener("pointerup", (event) => this.#release(event));
    this.element.addEventListener("pointercancel", () => this.#putBack());
    // The keyboard and screen readers click. A press with a pointer has been dealt with already.
    this.#squares.addEventListener("click", (event) => {
      const square = this.#squareOf(event.target);
      if (square && event.detail === 0) this.#tap(square);
    });
    this.element.addEventListener("keydown", (event) => this.#key(event));
  }

  get #white(): boolean {
    return this.#view!.white !== this.#turned;
  }

  /** Shows a position. Without `legal` it is a picture. */
  show(view: View, legal: Legal[] = [], played: (move: Legal) => void = () => {}): void {
    this.#view = view;
    this.#legal = legal;
    this.#played = played;
    this.#from = this.#hold = this.#over = null;
    this.#at = legal[0]?.uci.slice(0, 2) ?? null;
    this.#lay();
    this.#paint();
    this.#move();
  }

  turn(): void {
    this.#turned = !this.#turned;
    if (!this.#view) return;
    this.#cells.clear();
    this.#lay();
    this.#paint();
    this.#move(false);
  }

  #squareOf(target: EventTarget | null): string | undefined {
    return (target as Element | null)?.closest<HTMLElement>("[data-square]")?.dataset.square;
  }

  /** The square under a point, also while a piece is held over it. */
  #under(event: PointerEvent): string | null {
    const box = this.element.getBoundingClientRect();
    const column = Math.floor(((event.clientX - box.left) / box.width) * 8);
    const row = Math.floor(((event.clientY - box.top) / box.height) * 8);
    if (column < 0 || column > 7 || row < 0 || row > 7) return null;
    return this.#name(column, row);
  }

  #name(column: number, row: number): string {
    return this.#white ? `${FILES[column]}${8 - row}` : `${FILES[7 - column]}${row + 1}`;
  }

  /** Column and row on the screen. */
  #spot(square: string): [number, number] {
    const [file, rank] = [FILES.indexOf(square[0]), Number(square[1])];
    return this.#white ? [file, 8 - rank] : [7 - file, rank - 1];
  }

  #canMove = (square: string): boolean => this.#legal.some((m) => m.uci.startsWith(square));

  #press(event: PointerEvent): void {
    if (!this.#legal.length || !event.isPrimary || event.button > 0) return;
    if ((event.target as Element).closest(".promote")) return;
    const square = this.#under(event);
    if (!square) return;
    this.element.querySelector(".promote")?.remove();
    if (this.#from && this.#from !== square && this.#go(this.#from, square)) return;
    if (!this.#canMove(square)) {
      this.#from = null;
      return this.#paint();
    }
    this.#hold = {
      from: square,
      x: event.clientX,
      y: event.clientY,
      again: this.#from === square,
      moved: false,
    };
    this.#from = this.#at = square;
    this.element.setPointerCapture(event.pointerId);
    this.#paint();
  }

  #drag(event: PointerEvent): void {
    const hold = this.#hold;
    if (!hold) return;
    const [dx, dy] = [event.clientX - hold.x, event.clientY - hold.y];
    if (!hold.moved && Math.hypot(dx, dy) < DRAG) return;
    hold.moved = true;
    const man = this.#standing.get(hold.from)?.svg;
    if (man) {
      const box = this.element.getBoundingClientRect();
      const size = box.width / 8;
      const x = event.clientX - box.left - size / 2;
      const y = event.clientY - box.top - size / 2;
      man.classList.add("held");
      man.style.transform = `translate(${x}px, ${y}px) scale(${event.pointerType === "touch" ? 1.5 : 1.12})`;
    }
    const over = this.#under(event);
    if (over !== this.#over) {
      this.#over = over;
      this.#paint();
    }
  }

  #release(event: PointerEvent): void {
    const hold = this.#hold;
    if (!hold) return;
    this.#hold = this.#over = null;
    if (!hold.moved) {
      // A second tap on the same piece puts it down again.
      if (hold.again) this.#from = null;
      this.#paint();
      this.#cells.get(hold.from)?.focus({ preventScroll: true });
      return;
    }
    const to = this.#under(event);
    if (to && to !== hold.from && this.#go(hold.from, to, false)) return;
    this.#putBack();
  }

  #putBack(): void {
    this.#hold = this.#over = this.#from = null;
    if (!this.#view) return;
    this.#paint();
    this.#move();
  }

  #key(event: KeyboardEvent): void {
    if (event.key === "Escape" && (this.#from || this.element.querySelector(".promote"))) {
      this.element.querySelector(".promote")?.remove();
      this.#from = null;
      this.#paint();
      if (this.#at) this.#cells.get(this.#at)?.focus();
      return;
    }
    if (event.key === "f" && this.#legal.length) {
      const at = this.#at;
      this.turn();
      if (at) this.#cells.get(at)?.focus();
      return;
    }
    const step = STEPS[event.key];
    const now = this.#squareOf(event.target);
    if (!step || !now || !this.#legal.length) return;
    event.preventDefault();
    const [column, row] = this.#spot(now);
    const [x, y] = [column + step[0], row + step[1]];
    if (x < 0 || x > 7 || y < 0 || y > 7) return;
    this.#at = this.#name(x, y);
    this.#paint();
    this.#cells.get(this.#at)!.focus();
  }

  #tap(square: string): void {
    this.#at = square;
    if (this.#from && this.#from !== square && this.#go(this.#from, square)) return;
    this.#from = this.#canMove(square) && this.#from !== square ? square : null;
    this.#paint();
    this.#cells.get(square)?.focus();
  }

  /** Plays the move between two squares, if there is one. */
  #go(from: string, to: string, glide = true): boolean {
    const moves = this.#legal.filter((m) => m.uci.startsWith(from + to));
    if (!moves.length) return false;
    this.#hold = null;
    if (moves.length > 1) {
      this.#promote(moves);
      if (!glide) this.#move();
      return true;
    }
    // A piece that was dragged is already there, so it should not fly in again.
    if (!glide) this.#set(from, to);
    this.#from = null;
    this.#played(moves[0]);
    return true;
  }

  /** Puts a dragged piece where it was dropped. */
  #set(from: string, to: string): void {
    const man = this.#standing.get(from);
    if (!man) return;
    this.#standing.get(to)?.svg.remove();
    this.#standing.delete(from);
    this.#standing.set(to, man);
    man.svg.classList.remove("held");
    this.#place(man.svg, to, false);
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
        onclick: () => {
          choice.remove();
          this.#from = null;
          this.#played(move);
        },
      });
      button.append(picture(white ? letter.toUpperCase() : letter));
      choice.append(button);
    }
    this.element.append(choice);
    choice.querySelector("button")?.focus();
  }

  /** Makes the 64 squares, unless they are there already. */
  #lay(): void {
    const live = this.#legal.length > 0;
    const first = this.#cells.get(this.#name(0, 0));
    const right = this.#squares.firstElementChild === first && first;
    if (right && (first.tagName === "BUTTON") === live) return;
    this.#cells.clear();
    this.#squares.replaceChildren();
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const square = this.#name(column, row);
        const cell = make(live ? "button" : "div", { "data-square": square, type: live && "button" });
        if (column === 0) cell.append(make("span", { class: "rank" }, square[1]));
        if (row === 7) cell.append(make("span", { class: "file" }, square[0]));
        this.#cells.set(square, cell);
        this.#squares.append(cell);
      }
    }
  }

  /** Marks squares: the last move, the piece in hand and where it can go. */
  #paint(): void {
    const { fen, move, label } = this.#view!;
    const on = pieces(fen);
    const live = this.#legal.length > 0;
    const targets = new Set(
      this.#legal.filter((m) => m.uci.startsWith(this.#from ?? "-")).map((m) => m.uci.slice(2, 4)),
    );
    this.element.classList.toggle("live", live);
    this.element.setAttribute("role", live ? "group" : "img");
    this.element.setAttribute("aria-label", label);
    for (const [square, cell] of this.#cells) {
      const piece = on.get(square);
      const marked = move && (move.startsWith(square) || move.slice(2, 4) === square);
      const shade = (FILES.indexOf(square[0]) + Number(square[1])) % 2 ? "light" : "dark";
      const names = [
        shade,
        marked && "marked",
        square === this.#from && "picked",
        targets.has(square) && (piece ? "take" : "target"),
        targets.has(square) && square === this.#over && "over",
      ];
      cell.className = names.filter(Boolean).join(" ");
      if (!live) continue;
      cell.tabIndex = square === this.#at ? 0 : -1;
      const said = [square, piece && nameOf(piece), targets.has(square) && "possible move"];
      cell.setAttribute("aria-label", said.filter(Boolean).join(", "));
      if (square === this.#from) cell.setAttribute("aria-pressed", "true");
      else cell.removeAttribute("aria-pressed");
    }
  }

  #place(man: SVGElement, square: string, glide: boolean): void {
    const [column, row] = this.#spot(square);
    man.classList.toggle("still", !glide);
    man.style.transform = `translate(${column * 100}%, ${row * 100}%)`;
  }

  /** Brings the pieces to where they belong. The ones that change place glide there. */
  #move(glide = true): void {
    const { fen, move, arrow } = this.#view!;
    const after = pieces(fen);
    const before = new Map([...this.#standing].map(([square, { letter }]) => [square, letter]));
    const pairs = journeys(before, after, move);
    // With nearly everything new it is another position, not a move.
    const moved = [...pairs].filter(([to, from]) => to !== from).length;
    const near = glide && moved <= 4 && Math.abs(before.size - after.size) <= 2;
    const old = this.#standing;
    this.#standing = new Map();
    for (const [to, letter] of after) {
      const from = pairs.get(to);
      const known = from && old.get(from);
      const svg = known ? known.svg : picture(letter);
      if (known) old.delete(from);
      else this.#men.append(svg);
      if (known && known.letter !== letter) {
        svg.querySelector("use")!.setAttribute("href", symbol(letter));
      }
      svg.classList.remove("held");
      this.#place(svg, to, near && Boolean(known));
      this.#standing.set(to, { letter, svg });
    }
    for (const { svg } of old.values()) svg.remove();
    this.element.querySelector(".arrow")?.remove();
    this.element.querySelector(".promote")?.remove();
    if (move && arrow) this.element.append(this.#arrow(move, arrow));
  }

  #arrow(move: string, tone: string): SVGElement {
    const middle = (square: string) => this.#spot(square).map((n) => n + 0.5);
    const [x, y] = middle(move.slice(0, 2));
    const [toX, toY] = middle(move.slice(2, 4));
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

  #makeTools(): HTMLElement {
    const choices = make("div", { class: "colours", role: "group", "aria-label": "Board colour" });
    choices.hidden = true;
    const mark = () => {
      const now = document.documentElement.dataset.board;
      for (const button of choices.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String(button.dataset.colour === now));
      }
    };
    for (const [colour, name] of Object.entries(COLOURS)) {
      choices.append(
        make(
          "button",
          { type: "button", "data-colour": colour, onclick: () => (boardColour(colour), mark()) },
          make("i", { "data-board": colour, "aria-hidden": "true" }),
          name,
        ),
      );
    }
    const open = make("button", { type: "button", class: "quiet", "aria-expanded": "false" });
    open.textContent = "Board colour";
    open.onclick = () => {
      choices.hidden = !choices.hidden;
      open.setAttribute("aria-expanded", String(!choices.hidden));
      mark();
    };
    const turn = make("button", { type: "button", class: "quiet", onclick: () => this.turn() });
    turn.textContent = "Turn the board";
    return make("div", { class: "tools" }, make("div", { class: "row" }, turn, open), choices);
  }
}
