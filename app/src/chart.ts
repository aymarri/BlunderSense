/** What the two line charts share: a plot that is drawn again when the page gets wider or narrower. */
import { draw, make } from "./dom.ts";

export interface Area {
  width: number;
  height: number;
}

/** Calls `paint` with the size in pixels, so that lines and dots keep their shape at every width. */
export function plot(height: number, paint: (svg: SVGElement, area: Area) => void) {
  const svg = draw("svg", { class: "plot", "aria-hidden": "true", height });
  const element = make("div", { class: "chart" }, svg);
  let width = 0;
  const again = () => {
    if (!width) return;
    svg.setAttribute("width", String(width));
    svg.replaceChildren();
    paint(svg, { width, height });
  };
  new ResizeObserver(() => {
    if (element.clientWidth === width) return;
    width = element.clientWidth;
    requestAnimationFrame(again);
  }).observe(element);
  return { element, svg, again };
}

export const line = (points: [number, number][]): string =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** A label that stands still while the plot changes under it. */
export function words(x: number, y: number, text: string, anchor = "start"): SVGElement {
  const label = draw("text", { x, y, "text-anchor": anchor });
  label.textContent = text;
  return label;
}
