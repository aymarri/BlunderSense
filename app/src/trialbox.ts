/** The part of the practice page that finds out whether a drill changes anything for this visitor. */
import { count, day, make } from "./dom.ts";
import { type Kept, judgedOf } from "./library.ts";
import type { Diary } from "./store.ts";
import { AFTER, BEFORE, DRILLS, type Effect, outcome, SESSIONS, type Trial } from "./trial.ts";

/** Fewer say too little about how it was before. */
const FEWEST = 50;

const TITLES = { safe: "Is this piece safe there?", take: "Should you take?" };
export const titleOf = (trial: Trial): string => `"${TITLES[DRILLS[trial.drill]]}"`;

interface Box {
  diary: Diary;
  /** Like "player=Name". Nothing for the example and for somebody without a report. */
  player?: string;
  kept: Kept[];
  /** Keeps the test as it is now, or none, and shows the page again. */
  change: (trial?: Trial) => void;
}

const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

function verdict({ ratio, low, high }: Effect): string {
  const numbers =
    `Blunders of this kind came to about ${percent(ratio)} of what they would have been, judged by the ` +
    `other habit. The true number is probably between ${percent(low)} and ${percent(high)}.`;
  if (high < 1) {
    return `${numbers} That speaks for the drill. By luck alone, this happens to 1 in 20 people.`;
  }
  if (low > 1) return `${numbers} So this habit did worse than the other one.`;
  return `${numbers} That is no clear difference. A small effect could not be seen with so few games.`;
}

function running(trial: Trial, kept: Kept[]): string[] {
  const drawn = `The app drew ${titleOf(trial)} for you, on ${day(trial.started)}.`;
  if (!trial.trained) {
    return [
      drawn,
      `${trial.sessions} of ${SESSIONS} sessions are done, at most one counts for each day. The other ` +
        "drill waits until the test is over.",
    ];
  }
  const { after, effect } = outcome(kept, trial);
  if (effect) return [drawn, verdict(effect)];
  return [
    drawn,
    `All ${SESSIONS} sessions are done. ${after} of ${AFTER} games since then are here and judged. ` +
      "The result comes once, when all of them are there, because looking again and again until it fits " +
      "finds an effect in the end, whether there is one or not.",
  ];
}

export function trialBox({ diary, player, kept, change }: Box): HTMLElement {
  const { trial } = diary;
  const button = (text: string, onclick: () => void) =>
    make("button", { type: "button", class: "plain", onclick }, text);
  const box = (texts: string[], ...rest: HTMLElement[]) =>
    make(
      "div",
      { class: "offer" },
      make("h2", {}, "Does it help you?"),
      ...texts.map((text) => make("p", {}, text)),
      ...rest,
    );
  if (trial) {
    if (trial.player !== player) {
      return box(["A test is running for another player. Open that report to see how it goes."]);
    }
    const done = trial.trained && outcome(kept, trial).effect;
    return box(running(trial, kept), button(done ? "Finish the test" : "Stop the test", () => change()));
  }
  const { games } = judgedOf(kept);
  const why =
    "Nobody has shown yet that such drills make anybody better, and this app doesn't claim it. You can " +
    "find out for yourself. The app draws one of the two drills by chance, you train only that one, and " +
    "later it compares both habits in your games.";
  if (!player) return box([why, "It needs your games, so read them first."]);
  if (games < FEWEST) {
    return box([why, `It needs at least ${FEWEST} judged games from before. You have ${games}.`]);
  }
  const start = () =>
    change({ player, drill: Math.random() < 0.5 ? 0 : 1, started: Date.now(), sessions: 0 });
  return box(
    [
      why,
      `It takes ${SESSIONS} sessions and then ${AFTER} more judged games. That is enough to notice when a ` +
        "habit is cut in half, in 8 of 10 cases. A cut by a third would need more than 600 games before " +
        `and after, so it will often be missed. You have ${count(Math.min(games, BEFORE), "game")} for the ` +
        "comparison.",
    ],
    button("Start the test", start),
  );
}
