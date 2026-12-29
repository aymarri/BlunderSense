/** What is kept on this device: take a copy along, put one back, or delete it all. */
import { count, make } from "./dom.ts";
import { copy, putBack } from "./store.ts";

/** `forget` deletes everything, and `renewed` runs after games were added from a file. */
export function keeping(forget: () => Promise<void>, renewed: () => void): HTMLElement {
  const said = make("p", { role: "status" });
  const tell = (text: string): void => void (said.textContent = text);

  async function download(): Promise<void> {
    const { text, games } = await copy();
    if (!games) return tell("Nothing is kept here yet.");
    const address = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const day = new Date().toISOString().slice(0, 10);
    make("a", { href: address, download: `blundersense-${day}.json` }).click();
    // Safari starts the download a moment later.
    setTimeout(() => URL.revokeObjectURL(address), 60_000);
    tell(`A file with ${count(games, "game")} is in your downloads.`);
  }

  async function upload(): Promise<void> {
    const [chosen] = file.files ?? [];
    file.value = "";
    if (!chosen) return;
    try {
      const games = await putBack(await chosen.text());
      tell(`${count(games, "game")} added.`);
      renewed();
    } catch {
      tell("That did not work. It has to be a file that BlunderSense saved.");
    }
  }

  // It can take hours to score them again, so one tap is not enough.
  let sure = false;
  const wording = () => (clear.textContent = sure ? "Yes, delete everything" : "Delete everything");
  function remove(): void {
    sure = !sure;
    wording();
    if (sure) return tell("This also deletes the games that were scored here. Tap again to do it.");
    forget().then(
      () => tell("Done. Nothing is kept here any more."),
      () => tell("This browser did not allow it. Its own settings can delete it."),
    );
  }

  const button = (text: string, onclick: () => void) =>
    make("button", { type: "button", class: "plain", onclick }, text);
  const file = make("input", {
    type: "file",
    accept: ".json,application/json",
    hidden: true,
    "aria-label": "A file that BlunderSense saved",
    onchange: upload,
  });
  const clear = button("Delete everything", remove);
  return make(
    "div",
    { class: "keeping" },
    make("h2", {}, "Kept on this device"),
    make(
      "p",
      {},
      "Your name, your games, what was found in them and your board colour stay in this browser, so that " +
        "nothing has to be done twice. Some browsers throw them away when you stay away for a week or " +
        "more. A copy is safe, and moves them to another device.",
    ),
    make(
      "div",
      { class: "row" },
      button("Save a copy", () => void download()),
      button("Open a copy", () => file.click()),
      clear,
    ),
    file,
    said,
  );
}
