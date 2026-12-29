/** Charts of what the studies found. The numbers come straight from the files that the studies wrote. */
import blitz from "../../reports/chess-com/blitz.json";
import ratings from "../../reports/chess-com/conversion.json";
import chances from "../../reports/first-results/results.json";
import themes from "../../reports/narrow-themes/results.json";
import months from "../../reports/own-scores/months.json";
import moments from "../../reports/when/results.json";
import { line, plot, words } from "./chart.ts";
import { draw, make } from "./dom.ts";

type Row = (string | number)[];

/** The same numbers for those who can't see a chart, or want them exactly. */
function numbers(heads: string[], rows: Row[]): HTMLElement {
  const cells = (tag: "th" | "td", row: Row) => row.map((cell) => make(tag, {}, String(cell)));
  return make(
    "details",
    { class: "numbers" },
    make("summary", {}, "The numbers"),
    make(
      "table",
      {},
      make("thead", {}, make("tr", {}, ...cells("th", heads))),
      make("tbody", {}, ...rows.map((row) => make("tr", {}, ...cells("td", row)))),
    ),
  );
}

const figure = (title: string, chart: HTMLElement, table: HTMLElement, key?: HTMLElement) =>
  make("figure", {}, make("figcaption", {}, title), key, chart, table);

/** A mark and what it stands for. */
const key = (...marks: [string, string][]): HTMLElement =>
  make("p", { class: "means" }, ...marks.map(([name, text]) => make("span", { class: name }, text)));

const across = (svg: SVGElement, y: number, from: number, to: number, name = "grid") =>
  svg.append(draw("line", { class: name, x1: from, x2: to, y1: y, y2: y }));

/** What the model said against what happened, for each group of ratings. */
export function rightChances(): HTMLElement {
  const rows = chances.slices.rating_band.map(({ group, predicted, observed }) => ({
    name: group.replace("1000-", "").replace(/(\d+)-\d+/, "$1").replace("1299", "1000"),
    said: 100 * predicted,
    happened: 100 * observed,
  }));
  const top = 15;
  const { element } = plot(210, (svg, { width, height }) => {
    const [left, floor] = [26, height - 24];
    const each = (width - left) / rows.length;
    const y = (n: number) => floor - (n / top) * (floor - 12);
    for (const n of [0, 5, 10, 15]) {
      across(svg, y(n), left, width);
      svg.append(words(left - 8, y(n) + 4, String(n), "end"));
    }
    for (const [i, { name, said, happened }] of rows.entries()) {
      const x = left + (i + 0.5) * each;
      svg.append(
        draw("rect", { class: "bar", x: x - 11, y: y(happened), width: 22, height: floor - y(happened) }),
        draw("line", { class: "model", x1: x - 17, x2: x + 17, y1: y(said), y2: y(said) }),
        words(x, height - 6, name, "middle"),
      );
    }
  });
  return figure(
    "Blunders in 100 decisions, from low ratings to high",
    element,
    numbers(
      ["Rating", "The model said", "What happened"],
      chances.slices.rating_band.map(({ group, predicted, observed }) => [
        group.replace("-", " to "),
        (100 * predicted).toFixed(1),
        (100 * observed).toFixed(1),
      ]),
    ),
    key(["bar", "What happened"], ["model", "What the model said"]),
  );
}

interface Agreement {
  own_agreement?: number;
  low?: number;
  high?: number;
}

/** Every weakness that a study tested, with its range and the mark it had to reach. */
function lasting(
  study: {
    themes: Record<string, { verdict: string; alternating: object; "in time order": object }>;
  },
  title: string,
  sure: string,
): HTMLElement {
  const PASS = 0.33;
  const rows = Object.entries(study.themes)
    .flatMap(([name, theme]) => {
      const { own_agreement: first, low, high } = theme.alternating as Agreement;
      const second = (theme["in time order"] as Agreement).own_agreement;
      if (first === undefined || second === undefined) return [];
      return [{ name, first, second, low: low!, high: high!, passes: theme.verdict === "passes" }];
    })
    .sort((a, b) => b.first - a.first);
  const each = 25;
  const { element } = plot(rows.length * each + 26, (svg, { width, height }) => {
    const left = Math.min(204, width * 0.5);
    const x = (n: number) => left + ((Math.max(-0.2, n) + 0.2) / 1.1) * (width - left - 6);
    const floor = height - 22;
    const pass = { x: x(PASS), y: 0, width: x(0.9) - x(PASS), height: floor };
    svg.append(draw("rect", { class: "passes", ...pass }));
    svg.append(draw("line", { class: "half", x1: x(0), x2: x(0), y1: 0, y2: floor }));
    svg.append(words(x(0), height - 6, "luck", "middle"), words(x(PASS), height - 6, "lasts"));
    for (const [i, { name, first, low, high, passes }] of rows.entries()) {
      const y = (i + 0.5) * each;
      const tone = passes ? "mine" : name === "general level" ? "all" : "none";
      const label = words(0, y + 5, name[0].toUpperCase() + name.slice(1));
      if (tone !== "none") label.setAttribute("class", "passed");
      svg.append(
        label,
        draw("line", { class: `range ${tone}`, x1: x(low), x2: x(high), y1: y, y2: y }),
        draw("circle", { class: tone, cx: x(first), cy: y, r: 5 }),
      );
    }
  });
  return figure(
    title,
    element,
    numbers(
      ["Weakness", "Agreement", `${sure} range`, "Split by time"],
      rows.map(({ name, first, second, low, high }) => [
        name,
        first.toFixed(2),
        `${low.toFixed(2)} to ${high.toFixed(2)}`,
        second.toFixed(2),
      ]),
    ),
  );
}

export const weaknesses = () =>
  lasting(themes, "Does a weakness in half of the games show up in the other half?", "95%");

export const occasions = () =>
  lasting(
    moments,
    "Does going wrong at such moments in half of the games show up in the other half?",
    "99.6%",
  );

/** The same number means more on chess.com. */
export function elsewhere(): HTMLElement {
  const { bullet, rapid } = ratings.speeds;
  const rows = Object.entries(rapid.lichess).map(([there, { rating }]) => ({
    there: Number(there),
    here: Math.round(rating / 10) * 10,
  }));
  const each = 38;
  const { element } = plot(rows.length * each, (svg, { width }) => {
    const [least, most] = [rows[0].there, rows[rows.length - 1].here];
    const x = (rating: number) => 44 + ((rating - least) / (most - least)) * (width - 88);
    for (const [i, { there, here }] of rows.entries()) {
      const y = (i + 0.5) * each;
      svg.append(
        draw("line", { class: "range all", x1: x(there), x2: x(here), y1: y, y2: y }),
        draw("circle", { class: "there", cx: x(there), cy: y, r: 5 }),
        draw("circle", { class: "all", cx: x(here), cy: y, r: 6 }),
        words(x(there) - 12, y + 5, String(there), "end"),
        words(x(here) + 12, y + 5, String(here)),
      );
    }
  });
  const asked = Object.entries({ Rapid: rapid, Blitz: blitz, Bullet: bullet });
  return figure(
    "Players who blunder equally often in rapid",
    element,
    numbers(
      ["Speed", "On chess.com", "On Lichess", "95% range"],
      asked.flatMap(([speed, { lichess }]) =>
        Object.entries(lichess).map(([there, { rating, low, high }]) => [
          speed,
          there,
          rating.toFixed(0),
          `${low.toFixed(0)} to ${high.toFixed(0)}`,
        ]),
      ),
    ),
    key(["there", "Rating on chess.com"], ["all", "Rating on Lichess"]),
  );
}

/** The same kind of game, month after month. What changes is how Lichess scored it. */
export function years(): HTMLElement {
  const rows = Object.entries(months).map(([month, found]) => {
    const [year, of] = month.split("-").map(Number);
    return { month, at: year + (of - 1) / 12, n: found["blunders in 100 moves"] };
  });
  const [first, last] = [rows[0].at, rows[rows.length - 1].at];
  const { element } = plot(200, (svg, { width, height }) => {
    const [left, floor] = [26, height - 24];
    const x = (at: number) => left + ((at - first) / (last - first)) * (width - left - 4);
    const y = (n: number) => floor - (n / 10) * (floor - 12);
    for (const n of [0, 5, 10]) {
      across(svg, y(n), left, width);
      svg.append(words(left - 8, y(n) + 4, String(n), "end"));
    }
    for (let year = 2018; year <= last; year += 2) {
      svg.append(words(x(year), height - 6, String(year), "middle"));
    }
    svg.append(draw("path", { class: "line", d: line(rows.map(({ at, n }) => [x(at), y(n)])) }));
  });
  const byYear = new Map<string, number[]>();
  for (const { month, n } of rows) {
    const year = month.slice(0, 4);
    byYear.set(year, [...(byYear.get(year) ?? []), n]);
  }
  return figure(
    "Blunders in 100 moves of players rated 1400 to 1900, as Lichess scored them",
    element,
    numbers(
      ["Year", "Lowest month", "Highest month"],
      [...byYear].map(([year, all]) => [
        year,
        Math.min(...all).toFixed(1),
        Math.max(...all).toFixed(1),
      ]),
    ),
  );
}
