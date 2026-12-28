/**
 * Every blunder as one dot, placed by how many players of the same rating would go wrong there.
 * Rare ones on the left, common ones on the right.
 */
import { draw, make } from "./dom.ts";
import { RARE } from "./level.ts";
import type { Decision } from "./types.ts";

const LEAST = 0.004;
const MOST = 0.7;
const TICKS = [0.01, 0.03, 0.1, 0.3];
const TALLEST = 150;
const EDGE = 8;

const across = (chance: number): number => {
  const held = Math.min(MOST, Math.max(LEAST, chance));
  return Math.log(held / LEAST) / Math.log(MOST / LEAST);
};

export class Strip {
  readonly element: HTMLElement;
  #svg = draw("svg", { class: "dots", "aria-hidden": "true" });
  #slider: HTMLInputElement;
  #sorted: Decision[] = [];
  #spots: { x: number; y: number }[] = [];
  #radius = 5;
  #ring?: SVGElement;
  #chosen = -1;
  #pick: (blunder: Decision, place: number, of: number) => void;

  constructor(pick: (blunder: Decision, place: number, of: number) => void) {
    this.#pick = pick;
    this.#slider = make("input", {
      type: "range",
      min: 0,
      step: 1,
      "aria-label": "Step through your blunders, from the rarest to the most common",
      oninput: () => this.choose(Number(this.#slider.value)),
    });
    this.element = make("div", { class: "strip" }, this.#svg, this.#slider);
    const nearest = (event: PointerEvent) => {
      const box = this.#svg.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left, event.clientY - box.top];
      let best = -1;
      let least = Infinity;
      for (const [i, spot] of this.#spots.entries()) {
        const far = Math.hypot(spot.x - x, spot.y - y);
        if (far < least) [best, least] = [i, far];
      }
      if (best >= 0) this.choose(best);
    };
    const svg = this.#svg as unknown as HTMLElement;
    svg.addEventListener("pointerdown", nearest);
    svg.addEventListener("pointermove", (event) => event.buttons && nearest(event));
    // Drawing changes the height, so it waits for the next frame and only follows the width.
    let drawn = 0;
    new ResizeObserver(() => {
      if (this.element.clientWidth === drawn) return;
      drawn = this.element.clientWidth;
      requestAnimationFrame(() => this.#paint());
    }).observe(this.element);
  }

  get size(): number {
    return this.#sorted.length;
  }

  get place(): number {
    return this.#chosen;
  }

  /** Puts in all blunders found so far, keeping the chosen one chosen. */
  fill(blunders: Decision[]): void {
    const chosen = this.#sorted[this.#chosen];
    this.#sorted = [...blunders].sort((a, b) => a.chance - b.chance);
    this.#chosen = chosen ? this.#sorted.indexOf(chosen) : -1;
    this.#slider.max = String(Math.max(0, this.#sorted.length - 1));
    this.#slider.value = String(Math.max(0, this.#chosen));
    this.#paint();
  }

  choose(place: number): void {
    if (!this.#sorted.length) return;
    this.#chosen = Math.min(this.#sorted.length - 1, Math.max(0, place));
    this.#slider.value = String(this.#chosen);
    const blunder = this.#sorted[this.#chosen];
    this.#slider.setAttribute("aria-valuetext", `${blunder.san}, ${this.#chosen + 1}`);
    this.#circle();
    this.#pick(blunder, this.#chosen, this.#sorted.length);
  }

  #paint(): void {
    const width = this.element.clientWidth;
    if (!width) return;
    const inner = width - 2 * EDGE;
    // The largest dots whose tallest pile still fits.
    let piles: Map<number, number[]>;
    let radius = 6.5;
    let step: number;
    let tallest: number;
    do {
      radius -= 0.5;
      step = 2 * radius + 1;
      piles = new Map();
      for (const [i, d] of this.#sorted.entries()) {
        const column = Math.round((across(d.chance) * inner) / step);
        const pile = piles.get(column);
        if (pile) pile.push(i);
        else piles.set(column, [i]);
      }
      tallest = Math.max(1, ...[...piles.values()].map((p) => p.length));
    } while (tallest * step > TALLEST && radius > 2);
    // With very many blunders even the smallest dots have to overlap.
    const rise = Math.min(step, TALLEST / tallest);
    this.#radius = radius;
    const floor = TALLEST + 14;
    const height = floor + 26;
    this.#svg.replaceChildren();
    this.#svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.#svg.setAttribute("height", String(height));
    const middle = EDGE + across(RARE) * inner;
    this.#svg.append(
      draw("line", { class: "floor", x1: 0, x2: width, y1: floor, y2: floor }),
      draw("line", { class: "border", x1: middle, x2: middle, y1: 0, y2: floor }),
    );
    for (const tick of TICKS) {
      const x = EDGE + across(tick) * inner;
      const text = draw("text", { x, y: floor + 19, "text-anchor": "middle" });
      text.textContent = `${tick * 100} in 100`;
      this.#svg.append(draw("line", { class: "tick", x1: x, x2: x, y1: floor, y2: floor + 5 }), text);
    }
    this.#spots = [];
    for (const [column, pile] of piles) {
      for (const [height, i] of pile.entries()) {
        const spot = { x: EDGE + column * step, y: floor - radius - 2 - height * rise };
        this.#spots[i] = spot;
        const tone = this.#sorted[i].chance < RARE ? "yours" : "shared";
        this.#svg.append(draw("circle", { class: tone, cx: spot.x, cy: spot.y, r: radius }));
      }
    }
    this.#circle();
  }

  /** Marks the chosen dot. Nothing else is drawn again, which keeps sliding smooth on phones. */
  #circle(): void {
    this.#ring?.remove();
    const chosen = this.#spots[this.#chosen];
    if (!chosen) return;
    const ring = { class: "chosen", cx: chosen.x, cy: chosen.y, r: this.#radius + 3.5 };
    this.#ring = draw("circle", ring);
    this.#svg.append(this.#ring);
  }
}
