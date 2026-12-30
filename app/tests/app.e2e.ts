import { readFileSync } from "node:fs";
import axe from "axe-core";
import { expect, type Page, test as base } from "@playwright/test";

const LICHESS = "https://lichess.org/api/games/user/**";
const pgn = readFileSync(new URL("../public/example.pgn", import.meta.url), "utf8");
const games = (count: number, name = "Tester") =>
  pgn
    .split(/\n(?=\[Event )/)
    .slice(0, count)
    .join("\n")
    .replaceAll('"Example"', `"${name}"`);

/** What some browsers say when a download ends because its page was left. */
const CUT_OFF: Record<string, RegExp> = {
  webkit: /due to access control checks|TypeError: Load failed/,
  firefox: /NS_BINDING_ABORTED/,
};

/** Any error on the page fails the test. */
const test = base.extend<{ quiet: void }>({
  quiet: [
    async ({ page, browserName }, use) => {
      const trouble: { text: string; at: number }[] = [];
      const add = (text: string) => trouble.push({ text, at: Date.now() });
      const loaded: number[] = [];
      page.on("domcontentloaded", () => loaded.push(Date.now()));
      page.on("pageerror", (error) => add(error.message));
      page.on("console", (message) => {
        // Browsers report the failed requests that some tests cause on purpose.
        const onPurpose = /^Failed to load resource|Cross-Origin Request Blocked/;
        if (message.type() === "error" && !onPurpose.test(message.text())) add(message.text());
      });
      await use();
      const leaving = ({ text, at }: (typeof trouble)[0]) =>
        CUT_OFF[browserName]?.test(text) &&
        loaded.some((next) => next > at - 500 && next < at + 5000);
      expect(trouble.filter((one) => !leaving(one)).map(({ text }) => text)).toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * A test on a screen of this size from the start. Changing the size half way makes the renderer of
 * Firefox without a window complain, and once it crashed right after.
 */
const on = (width: number, height: number) => test.extend({ viewport: { width, height } });

const headers = { "access-control-allow-origin": "*" };
const answer = (page: Page, body: string, status = 200) =>
  page.route(LICHESS, (route) =>
    route.fulfill({ status, headers, contentType: "application/x-chess-pgn", body }),
  );

/**
 * Waits for the engine. What it says moves everything below, and leaving would cut its download. In 160 tries,
 * that crashed Firefox without a window 8 times. Only works while the report is on show.
 */
async function explained(page: Page) {
  const looking = page.getByText("Stockfish is looking for the reason.").filter({ visible: true });
  await expect(looking).toHaveCount(0);
}

async function ask(page: Page, name: string) {
  await page.goto("/");
  await page.getByLabel("Your Lichess name").fill(name);
  await page.getByRole("button", { name: "Read my games" }).click();
}

type Row = [string, string[], string, number];
const rowsOf = (name: string) =>
  JSON.parse(readFileSync(new URL(`../public/practice/${name}.json`, import.meta.url), "utf8"));
/** Only these positions, so that a test knows what it will see. */
const serve = (page: Page, name: string, rows: unknown[]) =>
  page.route(`**/practice/${name}.json*`, (route) => route.fulfill({ json: rows }));

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

async function accessible(page: Page) {
  await page.evaluate(`${axe.source};0`);
  const found = await page.evaluate(async () => {
    // It wants the "1" on a square as a word of its own in the name "h1, white king".
    const rules = { "label-content-name-mismatch": { enabled: false } };
    const { violations } = await (window as any).axe.run(document, { rules });
    return violations.map((v: any) => `${v.id}: ${v.nodes[0].html}`);
  });
  expect(found).toEqual([]);
}

async function play(page: Page, uci: string) {
  await page.locator(`#practice [data-square="${uci.slice(0, 2)}"]`).click();
  await page.locator(`#practice [data-square="${uci.slice(2, 4)}"]`).click();
}

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("the example gives a full report", async ({ page }) => {
  await page.goto("/");
  expect(await fits(page)).toBe(true);
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.locator("#report h1")).toHaveText(/This player blunders about .* others at this level\./);
  await expect(page.locator("#report .summary")).toContainText("252 blunders in 104 games");
  await expect(page.locator("#report circle.yours")).toHaveCount(73);
  await expect(page.locator("#report circle.shared")).toHaveCount(179);
  await expect(page.locator(".told")).toContainText("You had Ba5, a pin that wins the knight.");
  await expect(page.locator("#report")).toContainText("73 rare, 179 common");
  await page.getByText("How you go wrong").click();
  await expect(page.locator("#report")).toContainText("Right after your opponent's mistake: about as often");
  await expect(page.locator("#report")).toContainText("The other two, putting a piece where it can be");
  await expect(page.locator("#report")).toContainText("No clear change");
  await page.getByText("Are you getting better?").click();
  await expect(page.locator(".trend")).toContainText(/at the start .* typical, at the end .* typical/);
  await expect(page.locator(".trend .band")).toBeVisible();
  await page.getByText("Where they happen").click();
  const stages = await page.getByRole("table").first().locator("td:first-of-type").allTextContents();
  expect(stages.map(Number).reduce((sum, n) => sum + n, 0)).toBe(252);
  expect(stages.every((n) => Number(n) > 0)).toBe(true);
  expect(await fits(page)).toBe(true);
});

/** Waits until the page has stopped scrolling. */
const stands = (page: Page) =>
  page.evaluate(async () => {
    for (let before = NaN; before !== scrollY; ) {
      before = scrollY;
      await new Promise((done) => setTimeout(done, 150));
    }
  });

test("a blunder can be chosen by dot, by slider and by button", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  const title = page.locator(".blunder h2");
  await expect(title).toHaveText("dxc4");
  await page.getByRole("button", { name: "More common" }).click();
  const second = await title.textContent();
  expect(second).not.toBe("dxc4");
  await page.getByRole("button", { name: "Rarer" }).click();
  await expect(title).toHaveText("dxc4");
  await page.getByRole("slider").focus();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText(second!);
  await page.locator("#report circle.shared").last().click();
  await expect(page.locator(".blunder")).toContainText(/About [1-9]\d in 100 players at your level/);
  // The page glides to the blunder, and a tap on a moving page hits another dot.
  await stands(page);
  await page.locator("#report circle.yours").first().click();
  await expect(title).toHaveText("dxc4");
  await page.getByText("Show me why").click();
  await page.getByRole("button", { name: "Ba5" }).click();
  await expect(page.locator(".blunder .board")).toHaveAttribute("aria-label", /^After Ba5/);
});

test("own blunders can be played again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  await page.getByRole("link", { name: "Replay your 10 rarest blunders" }).click();
  await expect(page.locator("#practice h2")).toHaveText("Position 1 of 10: Black to move");
  await play(page, "d5c4");
  await expect(page.locator(".answer")).toContainText("dxc4 is not the move.");
  // The reason would give the right move away.
  await expect(page.locator(".answer")).not.toContainText("Ba5");
  await page.getByRole("button", { name: "Try again" }).click();
  await play(page, "b6a5");
  await expect(page.locator(".answer")).toContainText("Ba5 is right.");
  for (let i = 2; i <= 10; i++) {
    await page.getByRole("button", { name: "Next position" }).click();
    await expect(page.locator("#practice h2")).toContainText(`Position ${i} of 10`);
    if (i === 5) {
      await play(page, "c1e3");
      await expect(page.locator(".answer")).toContainText("This allows d4, a fork that wins the knight.");
      await page.getByRole("button", { name: "Try again" }).click();
    }
    await page.getByRole("button", { name: "Show me" }).click();
    await expect(page.locator(".answer")).toContainText("is a good move here.");
  }
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator("#practice h1")).toHaveText("You got 0 of 10 on the first try.");
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.locator("#practice h1")).toHaveText("Done for today.");
  await page.getByRole("link", { name: "Report" }).click();
  await expect(page.locator("#report h1")).toBeVisible();
  await expect(page.locator("#practice")).toBeHidden();
});

on(390, 664)("the first screen of a report holds the message, the picture and the next step", async ({ page }) => {
  await page.goto("/#example");
  await expect(page.locator("#report h1")).toBeVisible();
  const tabs = (await page.locator("nav").boundingBox())!;
  const next = (await page.locator("#report .next a").boundingBox())!;
  expect(next.y + next.height).toBeLessThanOrEqual(tabs.y);
});

test("the crowd shows how many go wrong, and rare blunders leave one alone", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#contrast .down")).toHaveCount(50);
  await page.getByRole("button", { name: "A rare one" }).click();
  await expect(page.locator("#contrast .down")).toHaveCount(1);
  await expect(page.locator("#contrast .said")).toContainText("1 in 200 go wrong here.");
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.locator(".blunder .crowd")).toHaveAttribute("aria-label", /Only you have fallen/);
  await page.locator("#report circle.shared").last().click();
  expect(await page.locator(".blunder .crowd .down").count()).toBeGreaterThan(30);
  await expect(page.locator(".blunder .crowd .you")).toHaveCount(1);
});

test("the first page is light, and loads neither model nor engine", async ({ page }) => {
  const loaded: Promise<[string, number]>[] = [];
  page.on("response", (response) =>
    loaded.push(response.body().then((body) => [response.url(), body.length])),
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const files = await Promise.all(loaded);
  expect(files.map(([url]) => url).join(" ")).not.toMatch(/model|engine|wasm|pgn/);
  // Not even compressed, which GitHub Pages does on top.
  expect(files.reduce((sum, [, size]) => sum + size, 0)).toBeLessThan(200_000);
});

/** Drags from one square to another, in small steps like a hand would. */
async function drag(page: Page, uci: string, drop = true) {
  const middle = async (square: string) => {
    const box = (await page.locator(`#practice [data-square="${square}"]`).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...(await middle(uci.slice(0, 2))));
  await page.mouse.down();
  await page.mouse.move(...(await middle(uci.slice(2, 4))), { steps: 8 });
  if (drop) await page.mouse.up();
}

test("pieces can be dragged, and go back when dropped on a wrong square", async ({ page }) => {
  await page.goto("/#example");
  await page.getByRole("link", { name: "Replay your 10 rarest blunders" }).click();
  const place = () => page.locator("#practice .men .held").count();
  await expect(page.locator("#practice .men svg").first()).toBeVisible();
  await page.locator("#practice .board").scrollIntoViewIfNeeded();
  await drag(page, "b6b8", false);
  expect(await place()).toBe(1);
  await page.mouse.up();
  expect(await place()).toBe(0);
  await expect(page.locator(".answer")).toContainText("Find a good move.");
  await drag(page, "b6a5");
  await expect(page.locator(".answer")).toContainText("Ba5 is right.");
});

test("the board turns, and its colour is remembered", async ({ page }) => {
  await serve(page, "1400", [[START, ["e2e4"], "e2e4", 0]]);
  await page.goto("/#practice=1400");
  const corner = page.locator("#practice .squares > :first-child");
  await expect(corner).toHaveAttribute("data-square", "a8");
  await page.getByRole("button", { name: "Turn the board" }).click();
  await expect(corner).toHaveAttribute("data-square", "h1");
  await page.getByRole("button", { name: "Board colour" }).click();
  await page.getByRole("button", { name: "Club green" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-board", "club");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-board", "club");
});

test("a typed name asks Lichess for the right games", async ({ page }) => {
  // One of these 40 games ends before the opening does, so it holds no decisions.
  await answer(page, games(40));
  const asked = page.waitForRequest(LICHESS);
  await ask(page, " @Tester ");
  const request = await asked;
  expect(request.url()).toContain("/user/Tester?");
  expect(request.url()).toContain("analysed=true");
  expect(request.headers().accept).toBe("application/x-chess-pgn");
  await expect(page.locator("#report .summary")).toContainText(/^Tester made \d+ blunders in 39 games/);
  await expect(page).toHaveURL(/#player=Tester$/);
  // The reason takes more room than the line before it, so the link moves once more.
  await explained(page);
  await page.getByRole("link", { name: "See the whole game" }).click();
  await expect(page.getByRole("link", { name: "Open it on Lichess" })).toHaveAttribute(
    "href",
    /^https:\/\/lichess\.org\/example\d+(\/black)?#\d+$/,
  );
  await page.goBack();
  await expect(page.locator("#report")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#home")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#report")).toBeVisible();
});

test("a link with a name starts right away, and the name is remembered", async ({ page }) => {
  await answer(page, games(20));
  await page.goto("/#player=Tester");
  await expect(page.locator("#report h1")).toBeVisible();
  await explained(page);
  await page.goto("/");
  await expect(page.getByLabel("Your Lichess name")).toHaveValue("Tester");
});

/** A download that delivers some games and then never ends. */
const stall = (page: Page, body: string) =>
  page.addInitScript((text) => {
    const usual = window.fetch;
    window.fetch = (from, settings) => {
      if (!String(from).startsWith("https://lichess.org/")) return usual(from, settings);
      const stream = new ReadableStream({
        start(control) {
          control.enqueue(new TextEncoder().encode(text));
          const end = () => control.error(new DOMException("Stopped", "AbortError"));
          if (settings!.signal!.aborted) end();
          settings!.signal!.addEventListener("abort", end);
        },
      });
      return Promise.resolve(new Response(stream));
    };
  }, body);

test("a slow download can be stopped, and the games so far still count", async ({ page }) => {
  await stall(page, games(40));
  await ask(page, "Tester");
  await expect(page.locator("#so-far")).toContainText(/^(3[0-9]|4\d) games judged/);
  await page.getByRole("button", { name: "Stop here" }).click();
  await expect(page.locator("#report .summary")).toContainText(/^Tester made \d+ blunders in (29|3\d|40) games/);
});

test("stopping before any game has arrived goes back to the start", async ({ page }) => {
  await stall(page, "");
  await ask(page, "Tester");
  await page.getByRole("button", { name: "Stop here" }).click();
  await expect(page.locator("#home h1")).toBeVisible();
  await expect(page.locator("#problem")).toBeEmpty();
  // Also in the very moment the page appears, when nothing has started yet.
  await page.evaluate(() => {
    const reading = document.getElementById("reading")!;
    const press = () => reading.hidden || document.getElementById("enough")!.click();
    new MutationObserver(press).observe(reading, { attributeFilter: ["hidden"] });
  });
  await page.getByLabel("Your Lichess name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.locator("#reading")).toBeHidden();
  await expect(page.locator("#home h1")).toBeVisible();
});

test("a few games give no verdict", async ({ page }) => {
  await answer(page, games(4));
  await ask(page, "Tester");
  await expect(page.locator("#report h1")).toHaveText("Too early to say.");
  await expect(page.locator("#report")).toContainText(/About \d+ more games would be enough/);
  await expect(page.locator(".scale")).toHaveCount(0);
});

const plain = (count: number) => games(count).replace(/\[%eval [^\]]*\] ?/g, "");

/** Lichess has analysed the first games, and knows more. */
const partly = (page: Page, analysed: string, all: string) =>
  page.route(LICHESS, (route) => {
    const body = route.request().url().includes("analysed") ? analysed : all;
    return route.fulfill({ status: 200, headers, body });
  });

test("games from 2021 and 2022 come with a warning", async ({ page }) => {
  const text = games(105);
  const half = text.indexOf("[Event ", text.length / 2);
  const [then, now] = [text.slice(0, half), text.slice(half)];
  await answer(page, then.replaceAll('"2017.', '"2022.') + now.replaceAll('"2017.06', '"2026.10'));
  await ask(page, "Tester");
  await page.getByText("What this is based on").click();
  await expect(page.locator("#report")).toContainText(/about 7% more often, so \d+ games from then may look/);
  await page.getByText("Are you getting better?").click();
  await expect(page.locator("#report")).toContainText("so that much of a change may not be yours");
});

test("games without an analysis are scored on this device, once", async ({ page }) => {
  // One of these four ends before the opening does.
  await partly(page, "", plain(4));
  await ask(page, "Tester");
  await expect(page.locator("#scoring h1")).toBeVisible();
  await expect(page.locator("#status")).toContainText(/\d of 3 games scored/);
  expect(await fits(page)).toBe(true);
  await expect(page.locator("#report h1")).toHaveText("Too early to say.", { timeout: 50_000 });
  await expect(page.locator("#report .summary")).toContainText(/^Tester made \d+ blunders? in 3 games/);
  await expect(page.locator("#job")).toBeHidden();
  await page.getByText("What this is based on").click();
  await expect(page.locator("#report")).toContainText("Stockfish scored them on this device.");
  await explained(page);
  // The scores are still there the next time.
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(/ in 3 games/, { timeout: 5000 });
  await explained(page);
  // Until the visitor deletes them.
  await page.getByRole("link", { name: "Findings" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await page.getByRole("button", { name: "Yes, delete everything" }).click();
  await expect(page.locator("#findings")).toContainText("Nothing is kept here any more.");
  await page.goto("/");
  await expect(page.getByLabel("Your Lichess name")).toHaveValue("");
  await ask(page, "Tester");
  await expect(page.locator("#status")).toContainText("of 3 games scored");
});

test("every game can be found, filtered and looked through", async ({ page }) => {
  await page.goto("/#example");
  await page.getByRole("link", { name: "Games" }).click();
  await expect(page.locator("#games h1")).toHaveText("104 games, newest first.");
  await expect(page.locator("#games .summary")).toContainText("104 games with 252 blunders.");
  await expect(page.locator(".games li")).toHaveCount(40);
  await page.getByRole("button", { name: "Show more games" }).click();
  await expect(page.locator(".games li")).toHaveCount(80);
  await page.getByRole("combobox", { name: "Colour" }).selectOption("White");
  await page.getByRole("combobox", { name: "Result" }).selectOption("Lost");
  const lost = page.locator(".games li", { hasText: "Lost as White" });
  await expect(lost).toHaveCount(await page.locator(".games li").count());
  expect(await fits(page)).toBe(true);
  await accessible(page);
  const row = page.locator(".games li", { hasText: /[2-9] blunders/ }).nth(3);
  await row.scrollIntoViewIfNeeded();
  await stands(page);
  const down = await page.evaluate(() => scrollY);
  await row.getByRole("link").click();

  await expect(page.locator("#game h1")).toHaveText(/^Lost as White, \d+ blunders\.$/);
  expect((await page.locator("#game .board").boundingBox())!.width).toBeGreaterThan(300);
  await expect(page.locator(".jumps [aria-pressed=true]")).toHaveCount(1);
  await expect(page.locator("#game .told")).not.toContainText("Stockfish is looking");
  await expect(page.locator("#game")).toContainText("Your winning chances fell from");
  expect(await fits(page)).toBe(true);
  await accessible(page);
  const now = page.locator("#game .now[role=status]");
  const before = await now.textContent();
  await page.getByRole("button", { name: "Next move" }).click();
  await expect(now).not.toHaveText(before!);
  await expect(page.locator("#game .told")).toBeHidden();
  await page.getByRole("slider", { name: "Step through the game" }).focus();
  await page.keyboard.press("Home");
  await expect(now).toHaveText("The start of the game.");
  await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();
  const plot = (await page.locator("#game .plot").boundingBox())!;
  await page.mouse.click(plot.x + plot.width - 2, plot.y + 40);
  await expect(page.getByRole("button", { name: "Next move" })).toBeDisabled();
  await page.locator(".jumps button").last().click();
  await expect(page.locator(".jumps button").last()).toHaveAttribute("aria-pressed", "true");

  // Back where the visitor was, with the same filters.
  await page.goBack();
  await expect(page.locator(".games li").first()).toContainText("Lost as White");
  expect(Math.abs((await page.evaluate(() => scrollY)) - down)).toBeLessThan(5);
});

test("the next visit only asks for new games, and shows the old ones without Lichess", async ({ page }) => {
  const asked: URL[] = [];
  let up = true;
  await page.route(LICHESS, (route) => {
    asked.push(new URL(route.request().url()));
    if (!up) return route.abort();
    return route.fulfill({ status: 200, headers, body: asked.length === 1 ? games(20) : "" });
  });
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
  expect(asked[0].searchParams.has("since")).toBe(false);
  await explained(page);
  await page.reload();
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
  const week = Date.now() - 7 * 24 * 60 * 60 * 1000;
  expect(Math.abs(Number(asked[1].searchParams.get("since")) - week)).toBeLessThan(60_000);
  up = false;
  await explained(page);
  await page.reload();
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
  await expect(page.locator("#report .problem")).toContainText("These are the games from last time.");
});

test("games that an older version of the app kept are still there", async ({ page }) => {
  await answer(page, "");
  // The first page opens no database, so an old one can be made there.
  await page.goto("/");
  await page.evaluate(async (texts) => {
    const request = indexedDB.open("blundersense", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("games", { keyPath: ["player", "id"] });
    await new Promise((done) => (request.onsuccess = done));
    const transaction = request.result.transaction("games", "readwrite");
    for (const pgn of texts) {
      const id = pgn.match(/\/(\w+)"\]/)![1];
      transaction.objectStore("games").put({ player: "tester", id, pgn });
    }
    await new Promise((done) => (transaction.oncomplete = done));
    request.result.close();
  }, games(20).trim().split(/\n\n(?=\[Event )/));
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
});

test("opening an older copy leaves the practice of this device alone", async ({ page }) => {
  await page.goto("/#practice=1400");
  await page.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator("#practice .pips .wrong")).toHaveCount(1);
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<{ id: string; step: number }[]>((done, fail) => {
          const opening = indexedDB.open("blundersense");
          opening.onerror = () => fail(opening.error);
          opening.onsuccess = () => {
            const asking = opening.result.transaction("cards").objectStore("cards").getAll();
            asking.onsuccess = () => (opening.result.close(), done(asking.result));
          };
        }),
    );
  await expect.poll(async () => (await stored()).length).toBe(1);
  const [here] = await stored();
  const other = { ...here, id: "other", task: { ...(here as any).task, id: "other" } };
  const old = { app: "BlunderSense", version: 2, games: [], cards: [{ ...here, step: 4 }, other] };
  await page.goto("/#findings");
  await page.locator("#findings").getByLabel("A file that BlunderSense saved").setInputFiles({
    name: "old.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(old)),
  });
  await expect(page.locator("#findings")).toContainText("0 games added.");
  const now = await stored();
  expect(now.map(({ id, step }) => [id, step])).toEqual(
    [
      [here.id, 0],
      ["other", 0],
    ].sort(),
  );
});

test("a copy of the games can be saved, and opened after everything was deleted", async ({ page }) => {
  await answer(page, games(20));
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
  await page.getByRole("link", { name: "Games" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save a copy" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^blundersense-\d{4}-\d\d-\d\d\.json$/);
  const file = (await download.path())!;
  await page.getByRole("button", { name: "Delete everything" }).click();
  await page.getByRole("button", { name: "Yes, delete everything" }).click();
  await expect(page.locator("#games h1")).toHaveText("Nothing is kept here any more.");
  await expect(page.locator(".games li")).toHaveCount(0);

  await page.unroute(LICHESS);
  await answer(page, "");
  await page.goto("/#findings");
  const chooser = page.locator("#findings").getByLabel("A file that BlunderSense saved");
  await chooser.setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator("#findings")).toContainText("It has to be a file that BlunderSense saved.");
  await chooser.setInputFiles(file);
  await expect(page.locator("#findings")).toContainText("20 games added.");
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 19 games");
});

test("scoring can be paused, looked at half way and stopped", async ({ page }) => {
  await partly(page, games(3), plain(13));
  await ask(page, "Tester");
  // One of these three ends before the opening does. The other two are not scored again.
  await expect(page.locator("#status")).toContainText("of 10 games scored");
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.locator("#status")).toContainText(/^Paused\. \d+ of 10 games scored\.$/);
  await accessible(page);
  await page.getByRole("button", { name: "Show the report so far" }).click();
  await expect(page.locator("#report .summary")).toContainText(/ in \d+ games/);
  await expect(page.locator("#job")).toContainText("Paused.");
  expect(await fits(page)).toBe(true);
  await accessible(page);
  await page.locator("#job").getByRole("button", { name: "Go on" }).click();
  await page.getByRole("link", { name: "Practice" }).click();
  // The same button all the time. A new one in the middle of a tap would swallow the tap.
  const stop = await page.locator("#job").getByRole("button", { name: "Stop" }).elementHandle();
  await page.getByRole("button", { name: /^Add \d+ to the report$/ }).click({ timeout: 40_000 });
  await expect(page.locator("#report h1")).toBeVisible();
  expect(await stop!.evaluate((button) => button.isConnected)).toBe(true);
  await page.locator("#job").getByRole("button", { name: "Stop" }).click();
  await expect(page.locator("#job")).toContainText("Stopped.");
  await page.locator("#job").getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#job")).toBeHidden();
});

test("an engine that does not load leaves the analysed games", async ({ page }) => {
  await page.route("**/stockfish-19-lite-single.wasm*", (route) => route.abort());
  await partly(page, games(4), plain(8));
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 3 games");
  await expect(page.locator("#report .problem")).toContainText("The engine could not start here.");
});

test("the analysed games still count when Lichess refuses the second question", async ({ page }) => {
  await page.route(LICHESS, (route) => {
    const first = route.request().url().includes("analysed");
    return route.fulfill({ status: first ? 200 : 503, headers, body: first ? games(4) : "" });
  });
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText(" in 3 games");
  await expect(page.locator("#report .problem")).toContainText("did not hand over more games");
});

/** The example games, the way chess.com would hand them out. */
const month = (count: number, seconds: number) =>
  games(count)
    .replace(/^\[TimeControl .*$/gm, `[TimeControl "${seconds}+0"]`)
    .trim()
    .split(/\n\n(?=\[Event )/)
    .map((text, i) => ({
      url: `https://www.chess.com/game/live/${1000 + i}`,
      rules: "chess",
      rated: true,
      time_class: "blitz",
      time_control: String(seconds),
      pgn: text.replace(/\[%eval [^\]]*\] ?/g, "").replace(/^\[Site .*$/m, '[Site "Chess.com"]'),
    }));

/** Answers instead of chess.com, asks for the games of Tester, and notes what the app asked. */
async function onChessCom(page: Page, games: object[]): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/^https:\/\/lichess\.org\//, (route) => route.abort());
  await page.route("https://api.chess.com/pub/player/**", (route) => {
    const url = route.request().url();
    asked.push(url.split("/pub/player/")[1]);
    const months = ["11", "12"].map((m) => `https://api.chess.com/pub/player/tester/games/2026/${m}`);
    const json = url.endsWith("/archives") ? { archives: months } : { games };
    return route.fulfill({ status: 200, headers, json });
  });
  await page.goto("/");
  await page.getByText("chess.com", { exact: true }).click();
  await page.getByLabel("Your chess.com name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  return asked;
}

test("games from chess.com are scored on this device", async ({ page }) => {
  const asked = await onChessCom(page, month(4, 300));
  await expect(page.locator("#scoring")).toContainText("chess.com does not hand out engine scores");
  await expect(page).toHaveURL(/#chesscom=Tester$/);
  await expect(page.locator("#report .summary")).toContainText(/ in 3 games/, { timeout: 50_000 });
  // The same four games in both months, but nothing is counted twice.
  expect(asked).toEqual(["tester/games/archives", "tester/games/2026/12", "tester/games/2026/11"]);
  await page.getByRole("link", { name: "Games" }).click();
  await page.locator(".games a").first().click();
  await expect(page.getByRole("link", { name: "Open it on chess.com" })).toHaveAttribute(
    "href",
    /^https:\/\/www\.chess\.com\/game\/live\/100\d$/,
  );
  await explained(page);
  // The site is remembered together with the name.
  await page.goto("/");
  await expect(page.getByLabel("Your chess.com name")).toHaveValue("Tester");
  expect(await fits(page)).toBe(true);
  await accessible(page);
});

test("with a low rating and many games, the range says that it is too narrow", async ({ page }) => {
  const low = games(105).replace(/^\[(White|Black)Elo .*$/gm, '[$1Elo "700"]');
  // The same games on two more days, to get past 200.
  const later = (day: number) =>
    low
      .replace(/^\[Site "(.*)"\]$/gm, `[Site "$1${day}"]`)
      .replace(/^\[(UTC)?Date .*$/gm, `[$1Date "2017.07.0${day}"]`);
  await answer(page, [later(1), later(2), later(3)].join("\n\n"));
  await ask(page, "Tester");
  await page.getByText("How sure is this?").click();
  await expect(page.locator("#report")).toContainText("but for you it is too narrow");
});

test("bullet on chess.com is shown without a comparison", async ({ page }) => {
  await onChessCom(page, month(4, 60));
  await expect(page.locator("#report h1")).toHaveText(/^\d+ blunders in 3 games\.$/, { timeout: 50_000 });
  await expect(page.locator("#report")).toContainText("For bullet on chess.com, our test could not say");
  await expect(page.locator("#report")).not.toContainText("players at your level");
  await page.getByRole("link", { name: "Games" }).click();
  await expect(page.locator("#games")).toContainText("Not compared.");
  expect(await fits(page)).toBe(true);
  await accessible(page);
});

test("a player without any games can still practise", async ({ page }) => {
  await answer(page, "");
  await ask(page, "Tester");
  await expect(page.locator("#nothing h1")).toHaveText("Tester has no games to read yet.");
  expect(await fits(page)).toBe(true);
  await page.getByRole("link", { name: "Practise" }).click();
  await expect(page.locator("#practice")).toContainText("new ones for a rating of 1400");
  await page.getByLabel("Rating").selectOption("1600");
  await page.getByRole("link", { name: "Start" }).last().click();
  await expect(page.locator("#practice h1")).toHaveText("Positions for 1600");
  // The rating is remembered for the daily practice.
  await page.getByRole("link", { name: "Practice" }).click();
  await expect(page.locator("#practice")).toContainText("new ones for a rating of 1600");
});

test("the known right moves of every level are accepted", async ({ page }) => {
  await page.goto("/");
  for (let level = 800; level <= 2400; level += 200) {
    const [first]: Row[] = rowsOf(String(level));
    await serve(page, String(level), [first]);
    await page.getByRole("link", { name: "Practice" }).click();
    await page.getByLabel("Rating").selectOption(String(level));
    await page.getByRole("link", { name: "Start" }).last().click();
    await expect(page.locator("#practice h1")).toHaveText(`Positions for ${level}`);
    await expect(page.locator("#practice h2")).toContainText("Position 1 of 1:");
    const [uci] = first[1];
    await play(page, uci);
    if (uci.length > 4) {
      const piece = { q: "queen", r: "rook", b: "bishop", n: "knight" }[uci[4]]!;
      await page.locator(".promote").getByRole("button", { name: piece }).click();
    }
    await expect(page.locator(".answer")).toContainText("is right.");
    await expect(page.locator(".others")).toContainText(`In the real game, a player rated about ${level} `);
  }
});

const UNSAFE = ["4k3/8/2p5/8/4P3/2N5/8/4K3 w - - 0 1", "c3d5", false, ["c6d5", "e4d5"]];
const SAFE = ["4k3/8/2p5/8/4P3/2NQ4/8/4K3 w - - 0 1", "d3d6", true, ["e8f7"]];

test("a drill asks for yes or no, and a mistake can be punished", async ({ page }) => {
  for (const group of [0, 1, 2]) await serve(page, `safe-${group}`, [UNSAFE]);
  await page.goto("/#practice");
  await page.getByRole("link", { name: "Start" }).nth(1).click();
  await expect(page.locator("#practice h1")).toHaveText("Is this piece safe there?");
  await expect(page.locator(".answer")).toHaveText("Nd5: is this piece safe there?");
  expect(await fits(page)).toBe(true);
  await accessible(page);
  await page.getByRole("button", { name: "Yes, it is safe" }).click();
  await expect(page.locator(".answer")).toHaveText("No. Nd5 is not safe. The answer is cxd5.");
  await page.getByRole("button", { name: "Punish it yourself" }).click();
  await expect(page.locator("#practice h2")).toHaveText("You are Black now");
  await play(page, "e8d7");
  await expect(page.locator(".answer")).toHaveText("Kd7 lets it slip. There is something stronger.");
  await play(page, "c6d5");
  await expect(page.locator(".answer")).toContainText(/They play .* Go on\.|That is how it is punished\./);
  await page.getByRole("button", { name: "Back to the exercise" }).click();
  await expect(page.locator("#practice h2")).toHaveText("Position 1 of 1: White to move");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator("#practice h1")).toHaveText("You got 0 of 1 on the first try.");
  await expect(page.locator("#practice")).toContainText("1 for tomorrow so far.");
});

test("the right answer of a drill is not always no", async ({ page }) => {
  for (const group of [0, 1, 2]) await serve(page, `safe-${group}`, [SAFE]);
  await page.goto("/#practice=safe");
  await page.getByRole("button", { name: "Yes, it is safe" }).click();
  await expect(page.locator(".answer")).toContainText("Right. Qd6 is safe.");
  await expect(page.getByRole("button", { name: "Punish it yourself" })).toHaveCount(0);
});

test("what was missed comes back the next day", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 1, 12));
  const [row]: Row[] = rowsOf("1400");
  await serve(page, "1400", [row]);
  await page.goto("/#practice=1400");
  await page.getByRole("button", { name: "Show me" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator("#practice")).toContainText("1 for tomorrow so far.");
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.locator("#practice h1")).toHaveText("Done for today.");

  await page.clock.setFixedTime(new Date(2026, 11, 2, 12));
  await page.reload();
  await expect(page.locator("#practice h1")).toHaveText("Today's practice");
  await expect(page.locator("#practice .lead")).toContainText("1 that you missed before");
  await page.getByRole("link", { name: "Start" }).first().click();
  await expect(page.locator("#practice .task h2")).toContainText("Position 1 of");
  await play(page, row[1][0]);
  if (row[1][0].length > 4) await page.locator(".promote button").first().click();
  await expect(page.locator(".answer")).toContainText("is right.");
});

/** Gives every position up, and leaves. */
async function surrender(page: Page) {
  const next = page.getByRole("button", { name: /Next position|Finish/ });
  const give = page.getByRole("button", { name: /Show me|^Yes/ });
  for (let left = true; left; ) {
    await give.click();
    left = (await next.textContent()) !== "Finish";
    await next.click();
  }
  await page.getByRole("link", { name: "Done" }).click();
}

test("the test of the training trains one habit only, for five days", async ({ page }) => {
  test.slow();
  await page.clock.setFixedTime(new Date(2026, 11, 1, 12));
  await answer(page, games(105));
  await ask(page, "Tester");
  await expect(page.locator("#report h1")).toBeVisible();
  await page.getByRole("link", { name: "Practice" }).click();
  const box = page.locator(".offer", { hasText: "Does it help you?" });
  await expect(box).toContainText("this app doesn't claim it");
  await box.getByRole("button", { name: "Start the test" }).click();
  await expect(box).toContainText("0 of 5 sessions are done");
  const drills = page.locator(".offer h2", { hasText: /piece safe|you take/ });
  await expect(drills).toHaveCount(1);
  const drawn = (await drills.textContent())!;
  await expect(box).toContainText(`The app drew "${drawn}" for you`);
  await accessible(page);
  for (let day = 1; day <= 5; day++) {
    await page.clock.setFixedTime(new Date(2026, 11, day, 13));
    await page.goto("/#practice=today");
    await page.reload();
    await expect(page.locator("#practice h1")).toHaveText("Today's practice");
    await surrender(page);
    if (day < 5) await expect(box).toContainText(`${day} of 5 sessions are done`);
  }
  await expect(box).toContainText("All 5 sessions are done. 0 of 200 games since then");
  await box.getByRole("button", { name: "Stop the test" }).click();
  await expect(drills).toHaveCount(2);
});

test("problems are explained and can be tried again", async ({ page }) => {
  const problem = page.locator("#problem");
  await answer(page, "", 404);
  await ask(page, "Nobody");
  await expect(problem).toHaveText("Lichess has no player called Nobody. Check the spelling.");
  await page.unroute(LICHESS);
  await answer(page, "", 500);
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toHaveText("Lichess answered with error 500. Try again later.");
  await page.unroute(LICHESS);
  await page.route(LICHESS, (route) => route.abort());
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toContainText("Could not reach Lichess");
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toHaveText("You are offline. Connect to the internet and try again.");
  await page.getByLabel("Your Lichess name").fill("two words");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toContainText("2 to 30 letters, digits");
  await page.unroute(LICHESS);
  await answer(page, games(20));
  await page.getByLabel("Your Lichess name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.locator("#report h1")).toBeVisible();
});

test("a busy Lichess is asked again after a countdown, and waiting can be stopped", async ({ page }) => {
  let asked = 0;
  await page.route(LICHESS, (route) => {
    asked++;
    const wait = { "retry-after": "2", "access-control-expose-headers": "retry-after" };
    return asked === 1
      ? route.fulfill({ status: 429, headers: { ...headers, ...wait }, body: "" })
      : route.fulfill({ status: 200, headers, body: games(20) });
  });
  await ask(page, "Tester");
  await expect(page.locator("#why")).toContainText("asks us to wait");
  await expect(page.locator("#countdown")).toHaveText(/^Trying again in [12] seconds?\.$/);
  await expect(page.locator("#report h1")).toBeVisible();
  expect(asked).toBe(2);
  // Without a time from Lichess it is a minute, and nobody has to sit through that.
  await page.unroute(LICHESS);
  await answer(page, "", 429);
  await ask(page, "Somebody");
  await expect(page.locator("#countdown")).toContainText(/(60|5\d) seconds/);
  await page.getByRole("button", { name: "Stop here" }).click();
  await expect(page.locator("#home h1")).toBeVisible();
  await expect(page.locator("#problem")).toBeEmpty();
});

/** Lichess and chess.com as the self check asks them. */
async function sites(page: Page, lichess: number, chessCom: number) {
  await page.route("https://lichess.org/**", (route) =>
    route.fulfill({ status: lichess, headers, body: games(1) }),
  );
  await page.route("https://api.chess.com/**", (route) =>
    route.fulfill({ status: chessCom, headers, body: '{"pgn":""}' }),
  );
}

on(390, 660)("the self check tries every part, on one screen and without the name", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("blundersense-player", "Tester"));
  await sites(page, 200, 200);
  await page.goto("/#check");
  await expect(page.locator("#check .lead")).toHaveText("All 6 parts work.");
  await expect(page.locator("#check .fine")).toHaveCount(6);
  await expect(page.locator("#check")).toContainText("thousand positions a second");
  await expect(page.locator("#check")).toContainText("one of your games arrived");
  await expect(page.locator("#check")).toContainText(/app version 20\d\d-\d\d-\d\d-\w{7}/);
  await expect(page.locator("#check")).not.toContainText("Tester");
  expect(page.url()).not.toContain("Tester");
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(tall).toBeLessThanOrEqual(660);
});

test("the self check says what is broken, and can be run again", async ({ page }) => {
  await sites(page, 429, 503);
  await page.route("**/engine/*.wasm*", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("link", { name: "Findings" }).click();
  await page.getByRole("link", { name: "Does it work here?" }).click();
  await expect(page.locator("#check .lead")).toHaveText("3 of 6 parts have a problem.");
  await expect(page.locator("#check .broken")).toHaveCount(3);
  await expect(page.locator("#check")).toContainText("Too many requests.");
  await expect(page.locator("#check")).toContainText("It answered with error 503.");
  await page.unroute("https://lichess.org/**");
  await page.unroute("https://api.chess.com/**");
  await page.unroute("**/engine/*.wasm*");
  await sites(page, 200, 200);
  await page.getByRole("button", { name: "Run it again" }).click();
  await expect(page.locator("#check .lead")).toHaveText("All 6 parts work.");
  await expect(page.locator("#check")).toContainText("a game arrived with its analysis");
  await page.goBack();
  await expect(page.locator("#findings h1")).toBeVisible();
});

on(320, 640)("the narrowest phones need no sideways scrolling", async ({ page }) => {
  await page.goto("/");
  expect(await fits(page)).toBe(true);
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.locator("#report .told")).toContainText("a pin that wins");
  expect(await fits(page)).toBe(true);
  await page.getByRole("link", { name: "Replay your 10 rarest blunders" }).click();
  await expect(page.locator("#practice h2")).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test("how it works can be read without losing the report", async ({ page }) => {
  await answer(page, games(20));
  await ask(page, "Tester");
  await expect(page.locator("#report h1")).toBeVisible();
  await page.getByRole("link", { name: "Findings" }).click();
  await expect(page.locator("#findings h1")).toBeVisible();
  await expect(page.locator("#findings")).toContainText("How it works");
  await page.unroute(LICHESS);
  // Going back shows the report that is there, without asking Lichess again.
  await page.goBack();
  await expect(page.locator("#report h1")).toBeVisible({ timeout: 1000 });
});

// Two tests, because Firefox without a window sometimes crashes when a page this small is left while it
// still draws ("RenderCompositorSWGL failed mapping default framebuffer").
const LONG = "Wwwwwwwwwwmmmmmmmmmmwwwwwwwwww";
for (const [box, count] of [
  ["#report .summary", 20],
  ["#nothing h1", 0],
] as const) {
  on(320, 640)(`the longest name fits on a phone, with ${count} games`, async ({ page }) => {
    await answer(page, count ? games(count, LONG) : "");
    await ask(page, LONG);
    const said = page.locator(box);
    await expect(said).toContainText(LONG);
    expect(await said.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  });
}

test("a pasted link to a profile is understood", async ({ page }) => {
  await answer(page, games(20));
  await ask(page, "https://lichess.org/@/Tester/all");
  await expect(page.locator("#report .summary")).toContainText("Tester made");
});

test("the example can be stopped too", async ({ page }) => {
  await page.route("**/model.bin*", async (route) => {
    await new Promise((done) => setTimeout(done, 3000));
    await route.continue().catch(() => {});
  });
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  await page.getByRole("button", { name: "Stop here" }).click();
  await expect(page.locator("#home h1")).toBeVisible({ timeout: 1500 });
  await expect(page.locator("#problem")).toBeEmpty();
});

test("going back while games are read ends the reading", async ({ page }) => {
  await answer(page, games(20));
  await ask(page, "Tester");
  await expect(page.locator("#report h1")).toBeVisible();
  await page.goBack();
  let send = () => {};
  const held = new Promise<void>((done) => (send = done));
  await page.unroute(LICHESS);
  await page.route(LICHESS, async (route) => {
    await held;
    await route.fulfill({ status: 200, headers, body: games(20, "Other") }).catch(() => {});
  });
  await page.getByLabel("Your Lichess name").fill("Other");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.locator("#reading h1")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#home h1")).toBeVisible();
  send();
  await page.waitForTimeout(1500);
  await expect(page.locator("#home h1")).toBeVisible();
});

test("a download that breaks off keeps the games that arrived", async ({ page }) => {
  await page.addInitScript((text) => {
    const usual = window.fetch;
    window.fetch = (from, settings) => {
      if (!String(from).startsWith("https://lichess.org/")) return usual(from, settings);
      let sent = false;
      const stream = new ReadableStream({
        pull(control) {
          if (sent) return control.error(new TypeError("network error"));
          sent = true;
          control.enqueue(new TextEncoder().encode(text));
        },
      });
      return Promise.resolve(new Response(stream));
    };
  }, games(40));
  await ask(page, "Tester");
  // It tries to fetch the rest three times first, a little longer apart each time.
  await expect(page.locator("#countdown")).toContainText("Trying again in");
  await expect(page.locator("#report .problem")).toContainText("The download broke off");
  await expect(page.locator("#report .summary")).toContainText(/^Tester made \d+ blunders in 38 games/);
});

test("three hundred games of blunders stay inside the picture", async ({ page }) => {
  const many = [1, 2, 3].map((n) => games(105).replaceAll("lichess.org/example", `lichess.org/ex${n}`));
  await answer(page, many.join("\n"));
  await ask(page, "Tester");
  await expect(page.locator("#report .summary")).toContainText("756 blunders in 312 games");
  // The picture is drawn one frame after the words.
  await expect(page.locator("#report circle.yours")).not.toHaveCount(0);
  const dots = await page.evaluate(() => {
    const svg = document.querySelector("#report .dots")!;
    const all = (name: string, side: string) =>
      [...svg.querySelectorAll(name)].map((e) => Number(e.getAttribute(side)));
    return {
      border: all(".border", "x")[0],
      yours: Math.max(...all("circle.yours", "cx")),
      shared: Math.min(...all("circle.shared", "cx")),
      highest: Math.min(...all("circle:not(.chosen)", "cy")),
      top: Number(svg.getAttribute("viewBox")!.split(" ")[1]),
    };
  });
  // Rare blunders end where 10 in 100 is, and common ones begin there.
  expect(dots.yours).toBeLessThan(dots.border);
  expect(dots.shared).toBeGreaterThan(dots.border);
  expect(dots.highest).toBeGreaterThan(dots.top);
  // Enough blunders for all three habits, each with its own range.
  await page.getByText("How sure is this?").click();
  await page.getByText("How you go wrong").click();
  await expect(page.locator("#report h3").filter({ hasText: "than typical" })).not.toHaveCount(0);
  await expect(page.locator("#report .scale")).toHaveCount(4);
  await expect(page.locator("#report")).toContainText("of your 756 blunders were captures");
  await expect(page.locator("#report")).toContainText("came right after your opponent had gone wrong");
  expect(await fits(page)).toBe(true);
});

test("an engine that does not load is said out loud, and tried again", async ({ page }) => {
  await page.route("**/engine/*.wasm*", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.locator(".told")).toContainText("The engine could not start here.");
  await page.unroute("**/engine/*.wasm*");
  await page.getByRole("button", { name: "More common" }).click();
  await expect(page.locator(".told")).toContainText(/This allows|The engine prefers|You /);
});

test("an old browser is told so, instead of to try again", async ({ page }) => {
  await page.addInitScript(() => (WebAssembly.validate = () => false));
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.getByRole("alert")).toContainText("This browser is too old for BlunderSense.");
  await page.getByLabel("Your Lichess name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.getByRole("alert")).toContainText("iOS 16.4");
});

test("the board is one stop for Tab, and arrow keys move on it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "See an example report" }).click();
  await page.getByRole("link", { name: "Replay your 10 rarest blunders" }).click();
  const board = page.locator("#practice .board");
  const stop = board.locator('button[tabindex="0"]');
  await expect(board.locator("button[data-square]")).toHaveCount(64);
  await expect(stop).toHaveCount(1);
  // The first stop is a piece that can move. Choosing it names the squares it can go to.
  await stop.focus();
  await page.keyboard.press("Enter");
  await expect(board.getByRole("button", { pressed: true })).toBeFocused();
  expect(await board.getByRole("button", { name: /possible move/ }).count()).toBeGreaterThan(0);

  const at = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.square);
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
  const corner = await at();
  expect(["a1", "h8"]).toContain(corner);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  expect(await at()).toBe(corner === "a1" ? "b2" : "g7");
  await expect(stop).toHaveCount(1);
  await page.keyboard.press("Tab");
  expect(await at()).toBeUndefined();
});

test("every page passes the accessibility rules", async ({ page }) => {
  await answer(page, "");
  await page.goto("/");
  await accessible(page);
  await page.getByLabel("Your Lichess name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.locator("#nothing h1")).toBeVisible();
  await accessible(page);
  await page.getByRole("link", { name: "See an example report" }).click();
  await expect(page.locator(".told")).toContainText("a pin that wins");
  for (const line of await page.locator("summary").all()) await line.click();
  await page.getByRole("button", { name: "Board colour" }).click();
  await accessible(page);
  await page.getByRole("link", { name: "Practice" }).click();
  await accessible(page);
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await page.getByRole("link", { name: "Replay your 10 rarest blunders" }).click();
  await expect(page.locator("#practice .board button").first()).toBeVisible();
  await accessible(page);
  await page.getByRole("link", { name: "Findings" }).click();
  await accessible(page);
  await sites(page, 200, 503);
  await page.goto("/#check");
  await expect(page.locator("#check .lead")).toHaveText("1 of 6 parts has a problem.");
  await accessible(page);
});

test("a picture of the report, with the name only for those who want it", async ({ page }) => {
  await answer(page, games(105));
  await ask(page, "Tester");
  await page.getByText("A picture of this").click();
  const picture = page.locator(".sharing img");
  await expect(picture).toHaveAttribute("alt", /^I blunder about .* others at my level\.$/);
  const saved = page.waitForEvent("download");
  await page.getByRole("link", { name: "Save the picture" }).click();
  const file = readFileSync(await (await saved).path());
  // The size stands in the first bytes of a PNG file.
  expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([1080, 1350]);
  await page.getByLabel(/Put my name on it/).check();
  await expect(picture).toHaveAttribute("alt", /^Tester blunders about /);
});
