/** What the studies found, and what they did not. The numbers are from the pages in reports/. */
import { make } from "./dom.ts";
import { elsewhere, occasions, rightChances, weaknesses, years } from "./studies.ts";

const REPORTS = "https://github.com/aymarri/BlunderSense/blob/main/reports";

interface Finding {
  state: "holds" | "fails" | "open";
  title: string;
  text: string;
  source?: string;
  chart?: () => HTMLElement;
}

const FINDINGS: Finding[] = [
  {
    state: "holds",
    title: "The percentages are right",
    text:
      "When the model says 20 in 100, about 20 in 100 go wrong. Tested on 11.8 million decisions from a " +
      "month it had never seen, it was within 0.6 points for every rating and every clock.",
    source: "better-model",
    chart: rightChances,
  },
  {
    state: "holds",
    title: "Most blunders can't be seen coming",
    text:
      "The model in this app is the second one. It learned from seven months and from players of 600 to " +
      "2600, and clearly beat the first. Still, it removes only 22% of the doubt about who goes wrong. " +
      "The rest is up to you.",
    source: "better-model",
  },
  {
    state: "holds",
    title: "How much you blunder, compared with your level, lasts",
    text:
      "3,500 players had their games split in two halves. Who blundered more than expected in one half " +
      "did so in the other as well. About 14 analysed games are enough for a first answer.",
    source: "persistence",
  },
  {
    state: "fails",
    title: "“You are weak in endgames”",
    text:
      "Such weaknesses do not last. 24 were tested on 1,177 players with at least 200 analysed games " +
      "each. For forks, pins, back ranks and endgames, nothing could be shown. That is why no report " +
      "here mentions them.",
    source: "narrow-themes",
    chart: weaknesses,
  },
  {
    state: "holds",
    title: "“You are getting better”, only when it is more than luck",
    text:
      "2,000 made-up players who never change were told so at least 90% of the time, in every case. The " +
      "price: with 100 games, even a player who blunders 40% less at the end is noticed only one time in " +
      "three. Nobody has followed real players yet.",
    source: "progress",
  },
  {
    state: "holds",
    title: "Three habits do last",
    text:
      "Putting a piece where it can be taken, blundering with a capture, and going wrong right after the " +
      "opponent did. All three held up again on two other months. Your report shows them once there are " +
      "enough blunders to go by.",
    source: "when",
  },
  {
    state: "fails",
    title: "“You tilt after a loss”",
    text:
      "After a loss, late in a session, in time trouble, when moving fast: everybody blunders more in some " +
      "of these moments. But even with 200 games, nobody can tell from them that one player suffers more " +
      "from it than the next.",
    source: "when",
    chart: occasions,
  },
  {
    state: "holds",
    title: "Your opponent's mistake is your most dangerous moment",
    text:
      "44 in 100 blunders come right after the opponent went wrong, although only 13 in 100 moves do. Most " +
      "of them hand everything back. When a move surprises you, stop and look at what it gives you.",
    source: "when",
  },
  {
    state: "fails",
    title: "“A stronger player would have seen it”",
    text:
      "Rating helps less than you would think. There is no position that a 1500 gets wrong and a 1700 " +
      "gets right. Even where rating helps most, 200 points save only 3 or 4 blunders in 100.",
    source: "trainable-positions",
  },
  {
    state: "holds",
    title: "The explanations are true",
    text:
      "96% of 1,320 explanations survived a second check on the board and by a deeper search. That was the " +
      "second try, the first one failed at 94.5%. The price: three blunders in five get no explanation, " +
      "because none could be proven.",
    source: "explanations",
  },
  {
    state: "fails",
    title: "“40 in 100 players go wrong here”",
    text:
      "The practice positions were meant to say that. But for players around 2000 the number was 10 points " +
      "off, and 8 were allowed. So the app tells you what happened in the real game instead.",
    source: "practice",
  },
  {
    state: "fails",
    title: "“A blunder is a blunder, whatever the year”",
    text:
      "Lichess has changed its engine and its units several times. The same moves gave half as many " +
      "blunders again in 2022 as in 2024. We only noticed because a test failed. Now older scores are " +
      "converted before anything is counted.",
    source: "own-scores",
    chart: years,
  },
  {
    state: "holds",
    title: "Your phone can score games as well as Lichess",
    text:
      "Most games have no engine scores, so Stockfish works them out on your device. On 600 new players, " +
      "both gave the same number of blunders over expected, within 1%. That was the third test. The first " +
      "two failed: one because of the changes above, the other because of bullet.",
    source: "own-scores",
  },
  {
    state: "fails",
    title: "“1000 is 1000 on every site”",
    text:
      "Players rated 1000 in rapid on chess.com blunder about as often as 1340s on Lichess. That comes " +
      "from 16,800 public games, and your report allows for it. Blitz and rapid passed their test on new " +
      "players. Bullet failed, so bullet games from chess.com are shown without a comparison.",
    source: "chess-com",
    chart: elsewhere,
  },
  {
    state: "open",
    title: "Does practising help?",
    text:
      "Nobody has shown that yet, so nothing in this app promises it. You can find out for yourself: the " +
      "app draws one of its two drills, and 200 games later it compares that habit with the other one. " +
      "On made-up players it was wrong at most one time in twenty.",
    source: "training-test",
  },
];

const STATES = { holds: "Holds up", fails: "Does not hold up", open: "Not known" };

/** `kept` is about what is stored on this device. */
export function findings(kept: HTMLElement): HTMLElement[] {
  const outside = (href: string, text: string) =>
    make("a", { href, target: "_blank", rel: "noopener" }, text);
  return [
    make("h1", { tabindex: "-1" }, "What we found, and what we did not"),
    make(
      "p",
      { class: "lead" },
      "Every claim was tested, and the pass mark was written down before anybody looked. Some failed.",
    ),
    make(
      "ul",
      { class: "findings" },
      ...FINDINGS.map(({ state, title, text, source, chart }) =>
        make(
          "li",
          { class: state },
          make("p", { class: "state" }, STATES[state]),
          make("h2", {}, title),
          make(
            "p",
            {},
            `${text} `,
            source && outside(`${REPORTS}/${source}/README.md`, "How it was tested"),
          ),
          chart?.(),
        ),
      ),
    ),
    make("h2", {}, "How it works"),
    make(
      "p",
      {},
      "A model learned from millions of moves how often players of each rating blunder in a position, " +
        "given the time on their clock. It then looks at every move you made. A blunder is a move that " +
        "throws away at least 20 points of winning chances.",
    ),
    make(
      "p",
      {},
      "One rare blunder proves little, because everybody has them. What counts is how many you have, " +
        "compared with other players in the same positions.",
    ),
    make("h2", {}, "Your data"),
    make(
      "p",
      {},
      "Your games go straight from the chess site to this browser and are judged here. There is no " +
        "server and no account, and nobody else sees your name or your games.",
    ),
    kept,
    make(
      "footer",
      {},
      outside("https://github.com/aymarri/BlunderSense", "Source code and studies"),
      make("a", { href: "#check" }, "Does it work here?"),
      make("a", { href: "engine/COPYING.txt" }, "Stockfish 19 is included under the GPL"),
    ),
  ];
}
