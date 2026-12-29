/** The two positions on the first page: one that half of all players get wrong, one that nobody does. */
import { Board } from "./board.ts";
import { Crowd } from "./crowd.ts";
import { make } from "./dom.ts";

const CASES = [
  {
    name: "A common blunder",
    chance: 0.5,
    said: "50 in 100",
    text: "players rated 1500 go wrong here. White took aim with Bf4 and allowed mate in one. Hardly worth losing sleep over.",
    fen: "r3r1k1/1bpp1ppp/pn6/2p1P3/2P5/1PN3Pq/P4P2/R1BQR1K1 w - - 1 17",
    move: "c1f4",
    white: true,
  },
  {
    name: "A rare one",
    chance: 0.005,
    said: "1 in 200",
    text: "go wrong here. Black walked into mate with Kh6, which nearly everyone avoids. This one is worth a look.",
    fen: "2r5/R5kp/6p1/8/3P1pPP/5P2/2p2K2/8 b - - 3 43",
    move: "g7h6",
    white: false,
  },
];

export function contrast(): Element[] {
  const board = new Board();
  const crowd = new Crowd();
  const number = make("strong");
  const words = make("span");
  const buttons = CASES.map((one, i) =>
    make("button", { type: "button", onclick: () => choose(i) }, one.name),
  );
  function choose(i: number): void {
    const { chance, said, text, fen, move, white } = CASES[i];
    for (const [k, button] of buttons.entries()) {
      button.setAttribute("aria-pressed", String(k === i));
    }
    board.show({ fen, white, move, arrow: "bad", label: `A position where ${said} players blunder` });
    crowd.show(chance, false);
    number.textContent = said;
    number.className = i ? "yours" : "shared";
    words.textContent = ` ${text}`;
  }
  choose(0);
  return [
    make("div", { class: "switch", role: "group", "aria-label": "Two blunders" }, ...buttons),
    crowd.element,
    make("p", { class: "said", role: "status" }, number, words),
    board.element,
  ];
}
