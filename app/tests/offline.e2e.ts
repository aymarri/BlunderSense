/** The app without a connection, and on the day of a new version. */
import { expect, type Page, test } from "@playwright/test";

const stocked = (page: Page) =>
  page.evaluate(async () => {
    const copy = await caches.open("blundersense");
    const kept = (await copy.keys()).map(({ url }) => url);
    const { files } = await (await fetch("files.json")).json();
    return files.filter((file: string) => !kept.includes(new URL(file, location.href).href)).length;
  });

test.describe("without a connection", () => {
  test.use({ serviceWorkers: "allow" });
  // Playwright can only take the connection away from the service worker in Chromium.
  test.skip(({ browserName }) => browserName !== "chromium");

  test("everything still works after the first report", async ({ page, context }) => {
    await page.goto("#example");
    await expect(page.locator("#report h1")).toBeVisible();
    await expect.poll(() => stocked(page)).toBe(0);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#report h1")).toBeVisible();
    await page.goto("#practice=set");
    await expect(page.locator("#practice h1")).toBeVisible();
  });
});

test("a new version is loaded at once, but only tried once", async ({ page }) => {
  let loads = 0;
  page.on("request", (request) => request.isNavigationRequest() && loads++);
  await page.route("**/files.json", (route) =>
    route.fulfill({ json: { version: "tomorrow", files: [] } }),
  );
  await page.goto("");
  await expect.poll(() => loads).toBe(2);
  await page.goto("#findings");
  await expect(page.locator("#findings h1")).toBeVisible();
  expect(loads).toBe(2);
});
