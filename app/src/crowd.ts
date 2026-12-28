/**
 * A hundred pawns: players of the same rating in the same position. The ones who go wrong there fall
 * over, and one of them is you. It makes "3 in 100" something to look at.
 */
import { draw } from "./dom.ts";

const COLUMNS = 20;
const ROWS = 5;
const [WIDE, HIGH] = [17.5, 23];
/** Standing on the point 0, 0, so that it falls around its foot. */
const PAWN = "M-6 0C-6-4-3-5-2.4-9.4A4 4 0 1 1 2.4-9.4C3-5 6-4 6 0Z";

/** How many of a hundred fall. At least one, because you did. */
export const fallen = (chance: number): number => Math.min(100, Math.max(1, Math.round(chance * 100)));

export class Crowd {
  readonly element: SVGElement;
  #pawns: SVGElement[] = [];

  constructor() {
    this.element = draw("svg", {
      class: "crowd",
      viewBox: `0 0 ${COLUMNS * WIDE} ${ROWS * HIGH}`,
      role: "img",
    });
    // Column by column, so that the fallen ones grow from the left like a bar.
    for (let i = 0; i < COLUMNS * ROWS; i++) {
      const x = (Math.floor(i / ROWS) + 0.5) * WIDE;
      const y = (ROWS - (i % ROWS)) * HIGH - 3;
      const spot = draw("g", { transform: `translate(${x} ${y})` });
      const pawn = draw("path", { d: PAWN });
      spot.append(pawn);
      this.#pawns.push(pawn);
      this.element.append(spot);
    }
  }

  /** `you` marks the first one. On the home page nobody in the crowd is you. */
  show(chance: number, you = true): void {
    const down = fallen(chance);
    for (const [i, pawn] of this.#pawns.entries()) {
      pawn.setAttribute("class", i >= down ? "" : i === 0 && you ? "down you" : "down");
      (pawn as SVGElement).style.setProperty("--wait", `${Math.min(i, down) * 7}ms`);
    }
    const others = down - 1;
    const said = you
      ? others
        ? `100 pawns. You and ${others} ${others === 1 ? "other" : "others"} have fallen over.`
        : "100 pawns. Only you have fallen over."
      : `100 pawns. ${down} ${down === 1 ? "has" : "have"} fallen over.`;
    this.element.setAttribute("aria-label", said);
  }
}
