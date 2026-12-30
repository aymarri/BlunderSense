/** Every game with its blunders, next to the number a typical player would have made. */
import { count, day, make, whole } from "./dom.ts";
import { outcome, tally } from "./gamepage.ts";
import { kindOf } from "./level.ts";
import { type Entry, isFair, type Result } from "./library.ts";

/** A thousand games at once would make a phone slow. */
const AT_ONCE = 40;

interface Filter {
  name: string;
  /** What to call "no filter". */
  all: string;
  of: (entry: Entry) => string;
  /** In this order. Without it, the most common ones come first. */
  order?: string[];
}

const RESULTS: Record<Result, string> = { won: "Won", drew: "Drew", lost: "Lost" };
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

const FILTERS: Filter[] = [
  {
    name: "Speed",
    all: "Every speed",
    of: (e) => capital(e.speed),
    order: ["Bullet", "Blitz", "Rapid"],
  },
  {
    name: "Colour",
    all: "Both colours",
    of: (e) => (e.white ? "White" : "Black"),
    order: ["White", "Black"],
  },
  { name: "Result", all: "Every result", of: (e) => RESULTS[e.result], order: Object.values(RESULTS) },
  { name: "Opening", all: "Every opening", of: (e) => e.opening },
];

/** The answers a filter offers. One answer would be no choice. */
function answers({ of, order }: Filter, entries: Entry[]): [string, number][] {
  const times = new Map<string, number>();
  for (const e of entries) times.set(of(e), (times.get(of(e)) ?? 0) + 1);
  times.delete("");
  const found = [...times].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (order) found.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  return found;
}

/** `entries` from the newest to the oldest. `rest` goes below the list. */
export function gamesPage(entries: Entry[], ...rest: (HTMLElement | false)[]): HTMLElement[] {
  const chosen = new Map<Filter, string>();
  const list = make("ul", { class: "games" });
  const sum = make("p", { class: "summary", role: "status" });
  let shown = AT_ONCE;
  const further = make(
    "button",
    { type: "button", class: "plain", onclick: () => ((shown += AT_ONCE), fill()) },
    "Show more games",
  );

  function fill(): void {
    const some = entries.filter((e) => [...chosen].every(([f, answer]) => f.of(e) === answer));
    sum.textContent = some.length ? total(some) : "No game fits all of that.";
    const before = list.children.length;
    list.replaceChildren(...some.slice(0, shown).map(row));
    further.hidden = some.length <= shown;
    // The button may be gone now, so somebody on a keyboard goes on with the first new game.
    if (document.activeElement === further) list.children[before]?.querySelector("a")?.focus();
  }

  const filters = FILTERS.flatMap((filter) => {
    const found = answers(filter, entries);
    if (found.length < 2) return [];
    const pick = make(
      "select",
      {
        onchange: () => {
          if (pick.value) chosen.set(filter, pick.value);
          else chosen.delete(filter);
          shown = AT_ONCE;
          fill();
        },
      },
      make("option", { value: "" }, filter.all),
      ...found.map(([answer, times]) => make("option", { value: answer }, `${answer} (${times})`)),
    );
    return [make("label", {}, make("span", {}, filter.name), pick)];
  });
  fill();
  return [
    make("h1", { tabindex: "-1" }, `${count(entries.length, "game")}, newest first.`),
    filters.length > 0 && make("div", { class: "filters" }, ...filters),
    sum,
    key(entries),
    list,
    further,
    ...rest,
  ].filter((part) => part !== false);
}

/** How many blunders, and how many a typical player would have made where that is known. */
function total(some: Entry[]): string {
  const blunders = (of: Entry[]) => of.reduce((all, e) => all + e.blunders.length, 0);
  const fair = some.filter(isFair);
  const typical = whole(fair.reduce((all, e) => all + e.expected, 0));
  const start = `${count(some.length, "game")} with ${count(blunders(some), "blunder")}.`;
  const others = "a typical player at your level would have made about";
  if (!fair.length) return start;
  if (fair.length === some.length) {
    return `${start} A${others.slice(1)} ${typical} in the same positions.`;
  }
  return (
    `${start} ${count(fair.length, "game")} of them can be compared: you made ${whole(blunders(fair))}, and ` +
    `${others} ${typical}.`
  );
}

function key(entries: Entry[]): HTMLElement {
  const fair = entries.filter(isFair).length;
  return make(
    "p",
    { class: "key" },
    ...(fair
      ? [make("i", { class: "yours" }), "Rare: few others go wrong there.", make("i"), "Common."]
      : []),
    ...(fair < entries.length ? [make("i", { class: "apart" }), "Not compared."] : []),
  );
}

function row(entry: Entry): HTMLElement {
  const { kept, blunders, expected, speed, opening, against } = entry;
  const date = kept.decisions[0].date;
  const dots = blunders.map((b) => make("i", { class: kindOf(b) }));
  return make(
    "li",
    {},
    make(
      "a",
      { href: `#game=${kept.id}` },
      make("strong", {}, outcome(entry)),
      make(
        "span",
        { class: "soft" },
        [date && day(date), speed, `against ${against}`, opening].filter(Boolean).join(", "),
      ),
      make(
        "span",
        { class: "marks" },
        make("span", { class: "spots", "aria-hidden": "true" }, ...dots),
        `${capital(tally(entry))}${expected === null ? "" : `, typical ${expected.toFixed(1)}`}`,
      ),
    ),
  );
}
