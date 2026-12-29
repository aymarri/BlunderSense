/** A player's winning chances over one game. The chart is also the way to walk through the game. */
import { type Area, line, plot, words } from "./chart.ts";
import { draw, make } from "./dom.ts";
import { rare } from "./level.ts";
import type { Blunder } from "./types.ts";

const HEIGHT = 150;
/** Room for the largest dot at the edges. */
const EDGE = 9;

export class Chances {
  readonly element: HTMLElement;
  #slider: HTMLInputElement;
  #again: () => void;
  #values: (number | null)[];
  #blunders: Map<number, Blunder>;
  #at = 0;

  /**
   * `values` are the player's chances before the first move and after each one, and null where nobody
   * worked them out. `blunders` go by the number of the move, and `say` puts a place into words.
   */
  constructor(
    values: (number | null)[],
    blunders: Map<number, Blunder>,
    say: (at: number) => string,
    go: (at: number) => void,
  ) {
    this.#values = values;
    this.#blunders = blunders;
    const { element, svg, again } = plot(HEIGHT, (svg, area) => this.#paint(svg, area));
    this.#again = again;
    this.#slider = make("input", {
      type: "range",
      min: 0,
      max: values.length - 1,
      step: 1,
      class: "unseen",
      "aria-label": "Step through the game",
      oninput: () => go(Number(this.#slider.value)),
    });
    this.#say = say;
    this.element = make(
      "figure",
      { class: "chances" },
      make("figcaption", {}, "Your winning chances, move by move"),
      element,
      this.#slider,
    );
    const nearest = (event: PointerEvent) => {
      const box = svg.getBoundingClientRect();
      const part = (event.clientX - box.left - EDGE) / (box.width - 2 * EDGE);
      const last = values.length - 1;
      go(Math.round(Math.min(1, Math.max(0, part)) * last));
    };
    svg.addEventListener("pointerdown", (event) => {
      svg.setPointerCapture(event.pointerId);
      nearest(event);
    });
    svg.addEventListener("pointermove", (event) => {
      if (svg.hasPointerCapture(event.pointerId)) nearest(event);
    });
  }

  #say: (at: number) => string;

  set at(at: number) {
    this.#at = at;
    this.#slider.value = String(at);
    this.#slider.setAttribute("aria-valuetext", this.#say(at));
    this.#again();
  }

  #paint(svg: SVGElement, { width, height }: Area): void {
    const last = Math.max(1, this.#values.length - 1);
    const x = (at: number) => EDGE + (at / last) * (width - 2 * EDGE);
    const y = (chance: number) => EDGE + (1 - chance) * (height - 2 * EDGE);
    for (const part of [0, 0.5, 1]) {
      svg.append(draw("path", { class: part === 0.5 ? "half" : "grid", d: `M0 ${y(part)}H${width}` }));
    }
    svg.append(
      words(width, y(1) + 13, "100%", "end"),
      words(width, y(0.5) + 13, "50%", "end"),
      draw("path", { class: "now", d: `M${x(this.#at)} 0V${height}` }),
    );
    // Without scores there is a gap, for example in the opening moves.
    let run: [number, number][] = [];
    const end = () => {
      if (run.length > 1) svg.append(draw("path", { class: "line", d: line(run) }));
      run = [];
    };
    for (const [at, value] of this.#values.entries()) {
      if (value === null) end();
      else run.push([x(at), y(value)]);
    }
    end();
    for (const [ply, blunder] of this.#blunders) {
      const lost = Math.max(0, blunder.before - blunder.lost);
      const chosen = this.#at === ply + 1;
      const dot = { cx: x(ply + 1), cy: y(this.#values[ply + 1] ?? lost), r: chosen ? 7 : 5 };
      svg.append(draw("circle", { class: rare(blunder) ? "yours" : "shared", ...dot }));
    }
    const value = this.#values[this.#at];
    if (value !== null && value !== undefined && !this.#blunders.has(this.#at - 1)) {
      svg.append(draw("circle", { class: "here", cx: x(this.#at), cy: y(value), r: 4.5 }));
    }
  }
}
