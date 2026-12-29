/**
 * Every blunder as one dot, in piles by how many players of the same rating would go wrong there. Rare
 * ones on the left, common ones on the right. The line on each pile is what a typical player would
 * have made in the same positions.
 */
import { draw, make } from "./dom.ts";
import { RARE } from "./level.ts";
import { type Blunder, type Decision, isBlunder } from "./types.ts";

/** Where one pile ends and the next begins. One edge is `RARE`, so each pile is rare or common. */
export const EDGES = [0.02, 0.04, 0.07, RARE, 0.15, 0.2, 0.3];
const TALLEST = 168;
const FLOOR = TALLEST + 6;

export const pileOf = (chance: number): number => {
  const at = EDGES.findIndex((edge) => chance < edge);
  return at < 0 ? EDGES.length : at;
};

/** How many blunders a typical player would have in each pile. */
export function typical(decisions: Decision[]): number[] {
  const sums = Array<number>(EDGES.length + 1).fill(0);
  for (const d of decisions) sums[pileOf(d.chance)] += d.chance;
  return sums;
}

interface Room {
  width: number;
  /** No pile gets higher than this. */
  tallest: number;
  gap: number;
  /** Of the largest and the smallest dot. */
  radii: [number, number];
}

interface Heap {
  /** Width of one pile. */
  each: number;
  radius: number;
  /** Height of the tallest pile, or of the highest line. */
  height: number;
  /** One for each chance, in the same order. The floor is at zero, and up is negative. */
  dots: { x: number; y: number; column: number }[];
  /** Where a typical player ends, for each pile that has any. */
  lines: { x: number; y: number; column: number }[];
}

/** Where every dot goes, with the largest dots for which the tallest pile still fits. */
export function heap(chances: number[], expected: number[], room: Room): Heap {
  const { width, tallest, gap, radii } = room;
  const count = EDGES.length + 1;
  const each = (width - gap * (count - 1)) / count;
  const columns = chances.map(pileOf);
  const sizes = Array<number>(count).fill(0);
  for (const column of columns) sizes[column]++;
  let radius = radii[0] + 0.25;
  let step: number;
  let across: number;
  let most: number;
  do {
    radius -= 0.25;
    step = 2 * radius + 1;
    across = Math.max(1, Math.floor((each + 1) / step));
    most = Math.max(1, ...sizes, ...expected) / across;
  } while (Math.ceil(most) * step > tallest && radius > radii[1]);
  // With very many blunders even the smallest dots have to overlap.
  const rise = Math.min(step, tallest / Math.ceil(most));
  const start = (each - across * step + 1) / 2 + radius;
  const filled = Array<number>(count).fill(0);
  const dots = columns.map((column) => {
    const at = filled[column]++;
    const x = column * (each + gap) + start + (at % across) * step;
    return { x, y: -radius - 2 - Math.floor(at / across) * rise, column };
  });
  const lines = expected.flatMap((n, column) =>
    n ? [{ x: column * (each + gap), y: -2 - (n / across) * rise, column }] : [],
  );
  return { each, radius, height: Math.ceil(most) * rise, dots, lines };
}

/** Left of this pile everything is rare. */
export const COMMON = EDGES.indexOf(RARE) + 1;

export class Pile {
  readonly element: HTMLElement;
  #svg = draw("svg", { class: "dots", "aria-hidden": "true" });
  #slider: HTMLInputElement;
  #sorted: Blunder[] = [];
  #typical: number[] = [];
  #spots: { x: number; y: number }[] = [];
  #radius = 5;
  #top = 0;
  #ring?: SVGElement;
  #chosen = -1;
  #growing: boolean;
  #pick: (blunder: Blunder, place: number, of: number, byHand: boolean) => void;

  /** `growing` keeps the full height from the start, so that nothing below it jumps. */
  constructor(
    pick: (blunder: Blunder, place: number, of: number, byHand: boolean) => void,
    growing = false,
  ) {
    this.#pick = pick;
    this.#growing = growing;
    this.#slider = make("input", {
      type: "range",
      min: 0,
      step: 1,
      class: "unseen",
      "aria-label": "Step through your blunders, from the rarest to the most common",
      oninput: () => this.choose(Number(this.#slider.value)),
    });
    this.element = make("div", { class: "pile" }, this.#svg, this.#slider);
    const nearest = (event: PointerEvent, byHand: boolean) => {
      const box = this.#svg.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left, event.clientY - box.top + this.#top];
      let best = -1;
      let least = Infinity;
      for (const [i, spot] of this.#spots.entries()) {
        const far = Math.hypot(spot.x - x, spot.y - y);
        if (far < least) [best, least] = [i, far];
      }
      if (best >= 0) this.choose(best, byHand);
    };
    const svg = this.#svg as unknown as HTMLElement;
    svg.addEventListener("click", (event) => nearest(event as PointerEvent, true));
    svg.addEventListener("pointermove", (event) => event.buttons && nearest(event, false));
    // Drawing changes the height, so it waits for the next frame and only follows the width.
    let drawn = 0;
    new ResizeObserver(() => {
      if (this.element.clientWidth === drawn) return;
      drawn = this.element.clientWidth;
      requestAnimationFrame(() => this.#paint());
    }).observe(this.element);
  }

  get place(): number {
    return this.#chosen;
  }

  /** Puts in everything found so far, keeping the chosen blunder chosen. */
  fill(decisions: Decision[]): void {
    const chosen = this.#sorted[this.#chosen];
    this.#sorted = decisions.filter(isBlunder).sort((a, b) => a.chance - b.chance);
    this.#typical = typical(decisions);
    this.#chosen = chosen ? this.#sorted.indexOf(chosen) : -1;
    this.#slider.max = String(Math.max(0, this.#sorted.length - 1));
    this.#slider.value = String(Math.max(0, this.#chosen));
    this.#paint();
  }

  /** `byHand` when a dot itself was tapped, and the blunder may be out of sight. */
  choose(place: number, byHand = false): void {
    if (!this.#sorted.length) return;
    this.#chosen = Math.min(this.#sorted.length - 1, Math.max(0, place));
    this.#slider.value = String(this.#chosen);
    const blunder = this.#sorted[this.#chosen];
    this.#slider.setAttribute("aria-valuetext", `${blunder.san}, ${this.#chosen + 1}`);
    this.#circle();
    this.#pick(blunder, this.#chosen, this.#sorted.length, byHand);
  }

  #paint(): void {
    const width = this.element.clientWidth;
    if (!width) return;
    const gap = 7;
    const { each, radius, height, dots, lines } = heap(
      this.#sorted.map(({ chance }) => chance),
      this.#typical,
      { width, tallest: TALLEST, gap, radii: [7, 1.5] },
    );
    this.#radius = radius;
    // Few blunders make low piles, and need no empty space above them.
    const top = this.#growing ? 0 : Math.max(0, FLOOR - height - 14);
    this.#svg.replaceChildren();
    this.#svg.setAttribute("viewBox", `0 ${top} ${width} ${FLOOR + 24 - top}`);
    this.#svg.setAttribute("height", String(FLOOR + 24 - top));
    this.#top = top;
    const tone = (column: number) => (column < COMMON ? "yours" : "shared");
    for (let column = 0; column <= EDGES.length; column++) {
      const x = column * (each + gap);
      const foot = { class: `foot ${tone(column)}`, x, y: FLOOR, width: each, height: 3 };
      this.#svg.append(draw("rect", foot));
      if (column === EDGES.length) break;
      const text = draw("text", {
        class: EDGES[column] === RARE ? "border" : "",
        x: x + each + gap / 2,
        y: FLOOR + 19,
        "text-anchor": "middle",
      });
      text.textContent = String(Math.round(EDGES[column] * 100));
      this.#svg.append(text);
    }
    this.#spots = dots.map(({ x, y }) => ({ x, y: FLOOR + y }));
    for (const { x, y, column } of dots) {
      this.#svg.append(draw("circle", { class: tone(column), cx: x, cy: FLOOR + y, r: radius }));
    }
    // Last, so that they lie on top of the dots.
    for (const { x, y } of lines) {
      const line = { x1: x - 2, x2: x + each + 2, y1: FLOOR + y, y2: FLOOR + y };
      this.#svg.append(
        draw("line", { class: "halo", ...line }),
        draw("line", { class: "typical", ...line }),
      );
    }
    this.#circle();
  }

  /** Marks the chosen dot. Nothing else is drawn again, which keeps sliding smooth on phones. */
  #circle(): void {
    this.#ring?.remove();
    const chosen = this.#spots[this.#chosen];
    if (!chosen) return;
    const ring = { class: "chosen", cx: chosen.x, cy: chosen.y, r: this.#radius + 3 };
    this.#ring = draw("circle", ring);
    this.#svg.append(this.#ring);
  }
}

/** What the picture shows, in one line below it. */
export const legend = (): HTMLElement =>
  make(
    "p",
    { class: "legend" },
    make("span", { class: "yours" }, "Rare"),
    make("span", { class: "middle" }, "in 100 players go wrong there"),
    make("span", { class: "shared" }, "Common"),
  );
