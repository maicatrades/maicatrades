// Run against a local MaicaTrades server. Both app endpoints use fixtures.
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const weekKey = "2026-12-14";
const idea = {
  symbol: "FCX", companyName: "Freeport-McMoRan", direction: "LONG",
  price: 51, previousClose: 50, change: 1, changePercent: 2, setup: "Breakout",
  setupType: "Swing", holdingPeriod: "Several sessions", entry: 50, stopLoss: 47,
  target: 56, riskReward: 2, confidenceScore: 80, confidenceStars: 4, grade: "A",
  tradeBias: "Bullish", biasDescription: "Fixture", patternDescription: "Fixture",
  whyItMatters: [], managementPlan: [], sma20: null, sma160: null, rsi14: null,
  marketDirection: "Neutral", chart: [],
  scoreBreakdown: {
    trend: 16, marketDirection: 6, priceAction: 14, sectorStrength: 5,
    distanceToLevel: 6, riskReward: 10, relativeStrength: 8, earningsNews: 0,
    momentum: 7, total: 72, availableMaximum: 96,
  },
};
const ideas = [
  ["FCX", weekKey, "LONG", "Open", null],
  ["BAC", "2026-12-07", "LONG", "Target hit", "Win"],
  ["TTWO", "2026-11-30", "SHORT", "Stopped out", "Loss"],
  ["IWM", "2026-11-23", "LONG", "Waiting for entry", null],
  ["XYZ", "2026-11-16", "LONG", "Invalidated before entry", null],
].map(([symbol, weekKey, direction, status, result]) => ({ symbol, weekKey, direction, status, result }));
const fullHistory = { success: true, ideas, wins: 1, completed: 2, open: 1, winRate: 0.5 };

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let current = "qualified";
    let history = "mixed";
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/trade-idea/history") {
        if (history === "error") return route.fulfill({ status: 503, json: { success: false } });
        if (history === "empty") {
          return route.fulfill({ json: { success: true, ideas: [], wins: 0, completed: 0, open: 0, winRate: null } });
        }
        if (history === "open") {
          return route.fulfill({ json: { success: true, ideas: ideas.slice(0, 1), wins: 0, completed: 0, open: 1, winRate: null } });
        }
        return route.fulfill({ json: fullHistory });
      }
      if (path === "/api/trade-idea") {
        if (current === "error") return route.fulfill({ status: 503, json: { success: false } });
        return route.fulfill({
          json: {
            success: true, hasQualifiedSetup: current === "qualified", idea,
            weekly: { status: current === "qualified" ? "ACTIVE" : null, weekKey, locked: current === "qualified" },
          },
        });
      }
      return route.fulfill({ status: 503, json: { success: false } });
    });
    const url = (process.env.TEST_BASE_URL || "http://127.0.0.1:3102") + "/markets/trade-idea";
    const section = page.getByRole("region", { name: "Last 5 trade ideas" });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 950 });
      await page.goto(url);
      await section.getByText("50%", { exact: true }).waitFor();
      assert.equal(await section.getByRole("row").count(), 6);
      await section.getByRole("row", { name: /FCX.*Open/ }).waitFor();
      await section.getByRole("row", { name: /BAC.*Target hit.*Win/ }).waitFor();
      await section.getByRole("row", { name: /TTWO.*Stopped out.*Loss/ }).waitFor();
      await section.getByRole("row", { name: /XYZ.*Invalidated before entry.*Not entered/ }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      if (process.env.SCREENSHOT_DIR) {
        await section.screenshot({ path: `${process.env.SCREENSHOT_DIR}/trade-idea-history-${width}.png` });
      }
    }
    current = "unqualified";
    history = "open";
    await page.goto(url);
    await page.getByRole("heading", { name: /No Qualified Trade Idea/ }).waitFor();
    await section.getByText("No completed trades").waitFor();
    assert.equal(await section.getByText("0%", { exact: true }).count(), 0);

    current = "error";
    history = "mixed";
    await page.goto(url);
    await page.getByRole("heading", { name: "Trade idea is unavailable" }).waitFor();
    await section.getByText("50%", { exact: true }).waitFor();

    current = "qualified";
    history = "error";
    await page.goto(url);
    await section.getByText("Trade history is temporarily unavailable.").waitFor();
    assert.equal(await section.getByRole("table").count(), 0);

    history = "empty";
    await page.goto(url);
    await section.getByText("No published trade ideas yet.").waitFor();
    assert.deepEqual(errors, []);
    console.log("Trade Idea browser checks passed: 1440, 390, 320 px, no setup, no closed ideas, history error, and empty history.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
