import { readFileSync } from "node:fs";
import { expect, type Page, test as base } from "@playwright/test";
import positions from "../../reports/trainable-positions/positions.json" with { type: "json" };

const LICHESS = "https://lichess.org/api/games/user/**";
const pgn = readFileSync(new URL("../public/example.pgn", import.meta.url), "utf8");
const games = (count: number, name = "Tester") =>
  pgn
    .split(/\n(?=\[Event )/)
    .slice(0, count)
    .join("\n")
    .replaceAll('"Example"', `"${name}"`);

/** Any error on the page fails the test. */
const test = base.extend<{ quiet: void }>({
  quiet: [
    async ({ page }, use) => {
      const trouble: string[] = [];
      page.on("pageerror", (error) => trouble.push(error.message));
      page.on("console", (message) => {
        // Chrome reports the failed requests that some tests cause on purpose.
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
          trouble.push(message.text());
        }
      });
      await use();
      expect(trouble).toEqual([]);
    },
    { auto: true },
  ],
});

const headers = { "access-control-allow-origin": "*" };
const answer = (page: Page, body: string, status = 200) =>
  page.route(LICHESS, (route) =>
    route.fulfill({ status, headers, contentType: "application/x-chess-pgn", body }),
  );

async function ask(page: Page, name: string) {
  await page.goto("/");
  await page.getByLabel("Your Lichess name").fill(name);
  await page.getByRole("button", { name: "Read my games" }).click();
}

async function play(page: Page, uci: string) {
  await page.locator(`#train [data-square="${uci.slice(0, 2)}"]`).click();
  await page.locator(`#train [data-square="${uci.slice(2, 4)}"]`).click();
}

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("the example gives a full report", async ({ page }) => {
  await page.goto("/");
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Try it with example games" }).click();
  await expect(page.locator("#report h1")).toHaveText(/This player blunders about .* players at the same level\./);
  await expect(page.locator("#report .lead")).toContainText("222 blunders in 104 analysed games");
  await expect(page.locator("#report circle.yours")).toHaveCount(70);
  await expect(page.locator("#report circle.shared")).toHaveCount(152);
  await expect(page.locator(".told")).toContainText("This allows Rf1#, which is checkmate.");
  await expect(page.getByRole("link", { name: "Open the game" })).toHaveCount(0);
  expect(await fits(page)).toBe(true);
});

test("a blunder can be chosen by dot, by slider and by button", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try it with example games" }).click();
  const title = page.locator(".blunder h3");
  await expect(title).toHaveText("Kc1 on 2 June 2017");
  await page.getByRole("button", { name: "More common" }).click();
  const second = await title.textContent();
  expect(second).not.toBe("Kc1 on 2 June 2017");
  await page.getByRole("button", { name: "Rarer" }).click();
  await expect(title).toHaveText("Kc1 on 2 June 2017");
  await page.getByRole("slider").focus();
  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText(second!);
  await page.locator("#report circle.shared").last().click();
  await expect(page.locator(".blunder p").first()).toContainText(/^[1-9]\d in 100 players/);
  await page.locator("#report circle.yours").first().click();
  await expect(title).toHaveText("Kc1 on 2 June 2017");
  await page.getByRole("button", { name: "Rf1#" }).click();
  await expect(page.locator(".blunder .board")).toHaveAttribute("aria-label", /^After Rf1#/);
});

test("own blunders can be played again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try it with example games" }).click();
  await page.getByRole("button", { name: "Practise my own blunders" }).click();
  await expect(page.locator("#train h2")).toHaveText("Position 1 of 10: Black to move");
  await play(page, "b2c1");
  await expect(page.locator(".answer")).toContainText("Kc1 is not the move.");
  await expect(page.locator(".answer")).toContainText("This allows Rf1#, which is checkmate.");
  await page.getByRole("button", { name: "Try again" }).click();
  await play(page, "b2a1");
  await expect(page.locator(".answer")).toContainText("Ka1 is right.");
  for (let i = 2; i <= 10; i++) {
    await page.getByRole("button", { name: "Next position" }).click();
    await expect(page.locator("#train h2")).toContainText(`Position ${i} of 10`);
    await page.getByRole("button", { name: "Show me" }).click();
    await expect(page.locator(".answer")).toContainText("is a good move here.");
  }
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator("#train h1")).toHaveText("You found 0 of 10 on the first try.");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#report")).toBeVisible();
  await expect(page.locator("#train")).toBeHidden();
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
  await expect(page.locator("#report .lead")).toContainText(/^Tester made \d+ blunders in 39 analysed/);
  await expect(page.getByRole("link", { name: "Open the game" })).toHaveAttribute(
    "href",
    /^https:\/\/lichess\.org\/example\d+(\/black)?#\d+$/,
  );
  await expect(page).toHaveURL(/\?player=Tester$/);
  await page.goBack();
  await expect(page.locator("#home")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#report")).toBeVisible();
});

test("a link with a name starts right away, and the name is remembered", async ({ page }) => {
  await answer(page, games(20));
  await page.goto("/?player=Tester");
  await expect(page.locator("#report h1")).toBeVisible();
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
  await expect(page.locator("#report .lead")).toContainText(/^Tester made \d+ blunders in 3\d analysed/);
});

test("stopping before any game has arrived goes back to the start", async ({ page }) => {
  await stall(page, "");
  await ask(page, "Tester");
  await page.getByRole("button", { name: "Stop here" }).click();
  await expect(page.locator("#home h1")).toBeVisible();
  await expect(page.locator("#problem")).toBeEmpty();
});

test("a few games give no verdict", async ({ page }) => {
  await answer(page, games(4));
  await ask(page, "Tester");
  await expect(page.locator("#report h1")).toHaveText("Too early to say.");
  await expect(page.locator("#report")).toContainText(/About \d+ more analysed games would be enough/);
  await expect(page.locator(".scale")).toHaveCount(0);
});

test("a player without analysed games can still practise at the right level", async ({ page }) => {
  await page.route(LICHESS, (route) => {
    const body = route.request().url().includes("analysed") ? "" : games(1);
    return route.fulfill({ status: 200, headers, body });
  });
  await ask(page, "Tester");
  await expect(page.locator("#nothing h1")).toHaveText("Tester has no analysed games yet.");
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Practise positions for my rating" }).click();
  // The first example game was played with a rating of 1478.
  await expect(page.locator("#train h1")).toHaveText("Positions for 1400");
  await page.getByLabel("Rating").selectOption("1600");
  await expect(page.locator("#train h1")).toHaveText("Positions for 1600");
});

test("a strong player is told that there is no set for their rating", async ({ page }) => {
  await answer(page, games(20).replace(/^\[(White|Black)Elo ".*"\]/gm, '[$1Elo "2250"]'));
  await ask(page, "Tester");
  await expect(page.locator("#report .lead")).toContainText("with a rating around 2250");
  await page.getByRole("button", { name: "Practise positions for my rating" }).click();
  await expect(page.locator("#train h1")).toHaveText("Positions for 2000");
  await expect(page.locator("#train")).toContainText("There is no set for 2250 yet.");
});

test("the known right moves of every level are accepted", async ({ page }) => {
  await answer(page, "");
  await ask(page, "Tester");
  await page.getByRole("button", { name: "Practise positions" }).click();
  for (const level of [1000, 1200, 1400, 1600, 1800, 2000]) {
    await page.getByLabel("Rating").selectOption(String(level));
    await expect(page.locator("#train h1")).toHaveText(`Positions for ${level}`);
    const first = positions.positions.find((p) => p.level === level)!;
    const uci = await page.evaluate(
      async ([fen, san]) => {
        const { instance } = await WebAssembly.instantiateStreaming(fetch("blundersense.wasm"));
        const door = instance.exports as any;
        const bytes = new TextEncoder().encode(JSON.stringify({ do: "moves", fen }));
        const room = door.room(bytes.length);
        new Uint8Array(door.memory.buffer, room, bytes.length).set(bytes);
        const at = door.ask(room, bytes.length);
        const length = new DataView(door.memory.buffer).getUint32(at, true);
        const text = new TextDecoder().decode(new Uint8Array(door.memory.buffer, at + 4, length));
        return JSON.parse(text).find((m: any) => m.san === san).uci as string;
      },
      [first.fen, first.right[0]],
    );
    await play(page, uci);
    if (uci.length > 4) await page.locator(".promote button").first().click();
    await expect(page.locator(".answer")).toContainText(`${first.right[0]} is right.`);
  }
});

test("problems are explained and can be tried again", async ({ page }) => {
  const problem = page.locator("#problem");
  await answer(page, "", 404);
  await ask(page, "Nobody");
  await expect(problem).toHaveText("Lichess has no player called Nobody. Check the spelling.");
  await page.unroute(LICHESS);
  await answer(page, "", 429);
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toContainText("Wait a minute");
  await page.unroute(LICHESS);
  await page.route(LICHESS, (route) => route.abort());
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toContainText("Could not reach Lichess");
  await page.getByLabel("Your Lichess name").fill("two words");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(problem).toContainText("only letters, digits");
  await page.unroute(LICHESS);
  await answer(page, games(20));
  await page.getByLabel("Your Lichess name").fill("Tester");
  await page.getByRole("button", { name: "Read my games" }).click();
  await expect(page.locator("#report h1")).toBeVisible();
});

test("the narrowest phones need no sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Try it with example games" }).click();
  await expect(page.locator("#report .told")).toContainText("checkmate");
  expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Practise my own blunders" }).click();
  await expect(page.locator("#train h2")).toBeVisible();
  expect(await fits(page)).toBe(true);
});
