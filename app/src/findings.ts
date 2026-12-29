/** What the studies found, and what they did not. The numbers are from the pages in reports/. */
import { make } from "./dom.ts";

const REPORTS = "https://github.com/aymarri/BlunderSense/blob/main/reports";

interface Finding {
  state: "holds" | "fails" | "open";
  title: string;
  text: string;
  source?: string;
}

const FINDINGS: Finding[] = [
  {
    state: "holds",
    title: "The percentages are right",
    text:
      "When the model says 20 in 100, about 20 in 100 go wrong. Tested on 1.6 million decisions from a " +
      "month it had never seen, it was within half a point for every rating and every clock.",
    source: "first-results",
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
  },
  {
    state: "holds",
    title: "Two habits do last",
    text:
      "Putting a piece where it can be taken, and blundering with a capture. Your report shows them once " +
      "there are about 280 blunders to go by.",
    source: "narrow-themes",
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
      "98% of 1,113 explanations survived a second check on the board and by a deeper search. The price: " +
      "two blunders in three get no explanation, because none could be proven.",
    source: "explanations",
  },
  {
    state: "holds",
    title: "Your phone can score games as well as Lichess",
    text:
      "Most games have no engine scores, so Stockfish works them out on your device. On 600 " +
      "new players, both gave the same number of blunders over expected, within 1%. Two earlier tests " +
      "failed. The first one showed that Lichess has changed the size of its scores over the years, and " +
      "the app now makes up for that.",
    source: "own-scores",
  },
  {
    state: "open",
    title: "Does practising help?",
    text: "Nobody has tested that here yet, so nothing in this app promises it.",
  },
];

const STATES = {
  holds: "Holds up",
  fails: "Does not hold up",
  open: "Not known",
};

/** `forget` deletes everything that is kept on this device. */
export function findings(forget: () => Promise<void>): HTMLElement[] {
  const outside = (href: string, text: string) =>
    make("a", { href, target: "_blank", rel: "noopener" }, text);
  const gone = make("p", { role: "status" });
  const clear = () =>
    forget().then(
      () => (gone.textContent = "Done. Nothing is kept here any more."),
      () =>
        (gone.textContent =
          "This browser did not allow it. Its own settings can delete it."),
    );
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
      ...FINDINGS.map(({ state, title, text, source }) =>
        make(
          "li",
          { class: state },
          make("p", { class: "state" }, STATES[state]),
          make("h2", {}, title),
          make(
            "p",
            {},
            `${text} `,
            source &&
              outside(`${REPORTS}/${source}/README.md`, "How it was tested"),
          ),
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
      "Your games go straight from Lichess to this browser and are judged here. There is no server and " +
        "no account, and nobody else sees your name or your games.",
    ),
    make(
      "p",
      {},
      "Your name, your board colour and the games that were scored here are kept in this browser, so " +
        "that it does not have to score them twice.",
    ),
    make(
      "button",
      { type: "button", class: "plain", onclick: clear },
      "Delete all of that",
    ),
    gone,
    make(
      "footer",
      {},
      outside(
        "https://github.com/aymarri/BlunderSense",
        "Source code and studies",
      ),
      make("a", { href: "#check" }, "Does it work here?"),
      make(
        "a",
        { href: "engine/COPYING.txt" },
        "Stockfish 19 is included under the GPL",
      ),
    ),
  ];
}
