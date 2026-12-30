/** Is the player getting better? Words first, then the picture. reports/progress has the checks. */
import { type Area, line, plot, words } from "./chart.ts";
import { count, day, draw, make } from "./dom.ts";
import { EARLIER, isEarlier } from "./level.ts";
import type { Entry } from "./library.ts";
import { change, type Change, direction, FEWEST, MOST } from "./progress.ts";

const HEIGHT = 140;
/** Half as often at the bottom, twice as often at the top, like the scale of the level. */
const TWICE = 1;

/** What a visitor can expect to be told, from the simulated players in reports/progress. */
const missed = (games: number): string =>
  games < 100
    ? "With this few games, even 40% fewer blunders would be missed more often than not."
    : games < 300
      ? "With this many games, a change by a fifth would be missed about nine times in ten."
      : "Even now, a change by a fifth can be missed.";

interface Trend {
  short: string;
  inside: HTMLElement[];
}

/** `entries` from the oldest to the newest. */
export function trend(all: Entry[]): Trend {
  const entries = all.slice(-MOST);
  if (entries.length < FEWEST) {
    const text =
      `That takes at least ${FEWEST} games, and more is better. Here are ${entries.length}. With fewer, ` +
      "even a big change would be missed nine times in ten.";
    return { short: "Too early", inside: [make("p", {}, text)] };
  }
  const found = change(
    entries.map(({ kept, blunders }) => ({
      chances: kept.decisions.map((d) => d.chance),
      blunders: blunders.length,
    })),
  );
  const way = direction(found);
  const [first, last] = [entries[0], entries[entries.length - 1]].map((e) =>
    day(e.kept.decisions[0].date),
  );
  const range = `Between ${step(found.low)} and ${step(found.high)}`;
  const text = {
    fewer: `At the end you blunder less often than at the start. ${range}.`,
    more: `At the end you blunder more often than at the start. ${range}.`,
    same: `No change that stands out from luck. ${range} is possible. ${missed(entries.length)}`,
  }[way];
  return {
    short: { fewer: "Fewer blunders", more: "More blunders", same: "No clear change" }[way],
    inside: [
      make("p", {}, `${count(entries.length, "game")} ${first === last ? `on ${first}` : `from ${first} to ${last}`}. ${text}`),
      picture(found, first, last),
      ...others(entries),
      make(
        "p",
        { class: "soft" },
        "The band is the range these games allow, right 9 times out of 10. You are always compared with " +
          `players of the rating you had at the time. ${ratings(entries)}`,
      ),
    ],
  };
}

/** When everybody changed, a part of a visitor's change may not be theirs. */
function others(entries: Entry[]): HTMLElement[] {
  const then = entries.filter(({ kept }) => isEarlier(kept.decisions[0])).length;
  if (!then || then === entries.length) return [];
  const text =
    `In 2021 and 2022, all players blundered about ${EARLIER.more}% more often than players with the ` +
    "same rating do now. Some of your games are from then, so that much of a change may not be yours.";
  return [make("p", {}, text)];
}

/** 0.8 to "20% fewer" */
function step(ratio: number): string {
  const percent = Math.round(Math.abs(ratio - 1) * 100);
  return percent ? `${percent}% ${ratio < 1 ? "fewer" : "more"}` : "no change";
}

/** Getting better can also mean staying typical while the rating goes up. So that has to be there. */
function ratings(entries: Entry[]): string {
  const speeds = ["bullet", "blitz", "rapid"].map((speed) => entries.filter((e) => e.speed === speed));
  const most = speeds.sort((a, b) => b.length - a.length)[0];
  if (most.length < 20) return "";
  const middle = (some: Entry[]) => some.map((e) => e.rating).sort((a, b) => a - b)[some.length >> 1];
  const [from, to] = [middle(most.slice(0, 10)), middle(most.slice(-10))];
  return `Your ${most[0].speed} rating went from about ${from} to about ${to} in that time.`;
}

function picture({ line: found }: Change, first: string, last: string): HTMLElement {
  const y = (ratio: number) => {
    const high = Math.min(TWICE, Math.max(-TWICE, Math.log2(Math.max(ratio, 0.01))));
    return HEIGHT / 2 - (high / TWICE) * (HEIGHT / 2 - 2);
  };
  const paint = (svg: SVGElement, { width }: Area) => {
    const x = (i: number) => (i / (found.length - 1)) * width;
    const along = (what: "ratio" | "low" | "high"): [number, number][] =>
      found.map((level, i) => [x(i), y(level[what])]);
    const band = [...along("high"), ...along("low").reverse()];
    svg.append(
      draw("path", { class: "band", d: `${line(band)}Z` }),
      draw("path", { class: "grid", d: `M0 1H${width}M0 ${HEIGHT - 1}H${width}` }),
      draw("path", { class: "half", d: `M0 ${HEIGHT / 2}H${width}` }),
      draw("path", { class: "line", d: line(along("ratio")) }),
      words(0, 15, "Twice as often as typical"),
      words(0, HEIGHT - 7, "Half as often"),
    );
  };
  const { element } = plot(HEIGHT, paint);
  const say = ({ ratio }: { ratio: number }) => {
    const percent = Math.round(Math.abs(ratio - 1) * 100);
    return percent ? `${percent}% ${ratio < 1 ? "less" : "more"} often than typical` : "typical";
  };
  const [start, end] = [found[0], found[found.length - 1]].map(say);
  return make(
    "figure",
    { class: "trend" },
    make("figcaption", {}, `How often you blunder: at the start ${start}, at the end ${end}.`),
    element,
    make("div", { class: "ends" }, make("span", {}, first), make("span", {}, last)),
  );
}
