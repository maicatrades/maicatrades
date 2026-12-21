import assert from "node:assert/strict";
import test from "node:test";
import { regularSessionSeries } from "../src/lib/regular-session-quote.ts";
import { previousTradingDate } from "../src/lib/market-session.ts";
import { normalizeWatchlistStatus, watchlistStatusStyles } from "../src/lib/watchlist-status.ts";

const time = (day, clock = "14:30:00") => Date.parse(`${day}T${clock}Z`) / 1000;
const now = new Date("2026-12-21T16:45:00Z");

function chart(days, closes, meta = {}) {
  return {
    timestamp: days,
    meta,
    indicators: { quote: [{ close: closes, high: closes.map(p => p === null ? null : p + 1), low: closes.map(p => p === null ? null : p - 1) }] },
  };
}
const daily = chart([time("2026-12-17"), time("2026-12-18")], [99, 100]);
const intraday = chart([time("2026-12-21", "16:30:00")], [101], {
  regularMarketPrice: 101.57, regularMarketTime: time("2026-12-21", "16:40:00"),
  previousClose: 999, chartPreviousClose: 50,
});
const options = { minimumSessions: 3 };

test("a new regular session appends, rather than replaces, the prior daily candle", () => {
  const result = regularSessionSeries(daily, intraday, now, options);
  assert.equal(result.previousClose, 100);
  assert.deepEqual(result.closes, [99, 100, 101.57]);
  assert.equal(result.sessionDate, "2026-12-21");
  assert.equal(result.quoteTime, time("2026-12-21", "16:40:00"));
});

test("same-session daily candle is replaced once and a stale metadata quote loses to the newest bar", () => {
  const withToday = chart([...daily.timestamp, time("2026-12-21")], [99, 100, 100.4]);
  const staleMeta = chart([time("2026-12-21", "16:30:00")], [102], {
    regularMarketPrice: 999, regularMarketTime: time("2026-12-18", "21:00:00"),
  });
  const result = regularSessionSeries(withToday, staleMeta, now, options);
  assert.deepEqual(result.closes, [99, 100, 102]);
  assert.equal(result.previousClose, 100);
  assert.equal(result.quoteTime, time("2026-12-21", "16:30:00"));
});

test("missing prior close, stale quote, future and extended-hours quotes fail closed", () => {
  const missingPrior = chart([time("2026-12-17"), time("2026-12-21")], [99, 100]);
  assert.throws(() => regularSessionSeries(missingPrior, intraday, now, options), /Missing previous regular close/);
  assert.throws(() => regularSessionSeries(daily, chart([time("2026-12-21", "14:30:00")], [101]), now, options), /Stale regular-session/);
  assert.throws(() => regularSessionSeries(daily, chart([time("2026-12-21", "18:00:00")], [101]), now, options), /No regular-session quote/);
  assert.throws(() => regularSessionSeries(daily, chart([time("2026-12-21", "13:30:00")], [101]), now, options), /No regular-session quote/);
  assert.throws(() => regularSessionSeries(daily, chart([time("2026-12-18", "21:00:00")], [100]), now, options), /No regular-session quote/);
});

test("weekend and premarket retain the prior completed regular-session reference", () => {
  const friday = chart([time("2026-12-18", "21:00:00")], [100]);
  const beforeOpen = new Date("2026-12-21T13:00:00Z");
  const result = regularSessionSeries(daily, friday, beforeOpen, { minimumSessions: 2 });
  assert.equal(result.sessionDate, "2026-12-18");
  assert.equal(result.previousClose, 99);
  assert.equal(result.price, 100);
  const weekend = regularSessionSeries(daily, friday, new Date("2026-12-20T20:00:00Z"), { minimumSessions: 2 });
  assert.equal(weekend.sessionDate, "2026-12-18");
});

test("early-close and volatility close grace do not admit extended-hours equity quotes", () => {
  const before = chart([time("2026-12-23"), time("2026-12-24")], [99, 100]);
  const after = new Date("2026-12-24T18:20:00Z");
  const close = chart([time("2026-12-24", "18:00:00")], [100]);
  assert.equal(regularSessionSeries(before, close, after, { minimumSessions: 2 }).price, 100);
  const later = chart([time("2026-12-24", "18:15:00")], [101]);
  assert.throws(() => regularSessionSeries(before, later, after, { minimumSessions: 2 }), /No regular-session quote/);
  assert.equal(regularSessionSeries(before, later, after, { minimumSessions: 2, closeGraceMinutes: 15 }).price, 101);
});

test("missing daily lookback sessions cannot silently shorten a moving average", () => {
  const gap = chart([time("2026-12-16"), time("2026-12-18")], [99, 100]);
  assert.throws(() => regularSessionSeries(gap, intraday, now, options), /Missing or unexpected daily candle/);
});

test("VIX retains valid observations on equity holidays without relaxing equity history checks", () => {
  const holidayDaily = chart(["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"].map(day => time(day)), [26.36, 28.29, 26.80, 23.81]);
  const monday = chart([time("2026-11-30", "16:40:00")], [21.96]);
  const mondayNow = new Date("2026-11-30T16:45:00Z");
  assert.throws(() => regularSessionSeries(holidayDaily, monday, mondayNow, { minimumSessions: 4 }), /Missing or unexpected daily candle/);
  const result = regularSessionSeries(holidayDaily, monday, mondayNow, { minimumSessions: 4, volatilityIndex: true });
  assert.deepEqual(result.closes, [26.36, 28.29, 26.80, 23.81, 21.96]);
  assert.equal(result.previousClose, 23.81);
  const missingEquityDay = chart(holidayDaily.timestamp.filter((_, i) => i !== 1), [26.36, 26.80, 23.81]);
  assert.throws(() => regularSessionSeries(missingEquityDay, monday, mondayNow, { minimumSessions: 4, volatilityIndex: true }), /Insufficient daily indicator history/);
  const friday = chart([time("2026-11-27", "16:40:00")], [23.81]);
  const fridayResult = regularSessionSeries(holidayDaily, friday, new Date("2026-11-27T16:45:00Z"), { minimumSessions: 3, volatilityIndex: true });
  assert.equal(fridayResult.previousClose, 26.80);
});

test("verified same-session provider reference is separate from prior unadjusted indicator close", () => {
  const qqqDaily = chart(daily.timestamp, [670, 677.9000244]);
  const qqqIntraday = chart([time("2026-12-21", "16:40:00")], [674.72], {
    regularMarketPrice: 674.72, regularMarketTime: time("2026-12-21", "16:40:00"),
    previousClose: 676.7188, regularMarketChangePercent: -0.2954, chartPreviousClose: 631.8,
  });
  const result = regularSessionSeries(qqqDaily, qqqIntraday, now, options);
  assert.equal(result.previousClose, 676.7188);
  assert.equal(result.previousSessionClose, 677.9000244);
  assert.equal(result.previousCloseSource, "yahoo-session-reference");
  assert.deepEqual(result.closes, [670, 677.9000244, 674.72]);
  const wrongPercent = { ...qqqIntraday, meta: { ...qqqIntraday.meta, regularMarketChangePercent: -7 } };
  const fallback = regularSessionSeries(qqqDaily, wrongPercent, now, options);
  assert.equal(fallback.previousClose, 677.9000244);
  assert.equal(fallback.previousCloseSource, "daily-close");
  const staleReference = { ...qqqIntraday, meta: { ...qqqIntraday.meta, regularMarketTime: time("2026-12-18", "21:00:00") } };
  assert.equal(regularSessionSeries(qqqDaily, staleReference, now, options).previousClose, 677.9000244);
});

test("all seven Watchlist setup labels retain their identity and unknown values are unavailable", () => {
  for (const status of ["Bullish", "Weak", "Neutral", "Extended", "Pullback", "Breakout Watch", "Base Building"]) {
    assert.equal(normalizeWatchlistStatus(status), status);
    assert.ok(watchlistStatusStyles[status]);
  }
  assert.doesNotMatch(watchlistStatusStyles["Base Building"], /red/);
  assert.doesNotMatch(watchlistStatusStyles.Pullback, /red/);
  assert.equal(normalizeWatchlistStatus("unexpected"), "Unavailable");
});

test("Watchlist and Market Pulse share regular quote/reference but retain distinct setup rules", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const dates = [];
  let day = "2026-12-18";
  for (let index = 0; index < 205; index++) {
    dates.unshift(day);
    day = previousTradingDate(day);
  }
  const closes = dates.map((_, i) => i < 180 ? 130 - i * 0.05 : 75.2 + (i - 180) * 0.2);
  closes[closes.length - 1] = 80;
  const quoteTime = time("2026-12-21", "16:40:00");
  const resultDaily = chart(dates.map(day => time(day)), closes);
  const resultIntraday = chart([quoteTime], [81.256], {
    regularMarketPrice: 81.256, regularMarketTime: quoteTime, previousClose: 999, chartPreviousClose: 50,
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input);
    calls.push(url.toString());
    return Response.json({ chart: { result: [url.searchParams.get("interval") === "1d" ? resultDaily : resultIntraday] } });
  });
  const { GET: watchlist } = await import("../src/app/api/watchlist/route.ts");
  const { GET: pulse } = await import("../src/app/api/market-pulse/route.ts");
  const watch = await (await watchlist()).json();
  const market = await (await pulse()).json();
  const w = watch.watchlist.find(item => item.symbol === "QQQ");
  const p = market.benchmarks.find(item => item.symbol === "QQQ");
  assert.equal(w.price, p.price);
  assert.equal(w.quoteTime, p.quoteTime);
  assert.equal(w.previousClose, 80);
  assert.equal(w.previousClose, p.previousClose);
  assert.equal(w.previousCloseSource, "daily-close");
  assert.equal(w.previousCloseSource, p.previousCloseSource);
  assert.equal(w.previousSessionClose, p.previousSessionClose);
  assert.equal(w.change, 1.57);
  assert.equal(w.change, p.changePercent);
  assert.equal(w.status, "Weak");
  assert.equal(p.status, "Bullish");
  assert.ok(w.price > w.sma20 && w.price < w.sma160 && w.sma160SlopePercent < 0);
  assert.match(w.note, /Positive session, but price is below the declining 160-day SMA/);
  assert.doesNotMatch(w.note, /below both/);
  const qqqIntraday = calls.filter(url => url.includes("/QQQ?") && url.includes("interval=5m"));
  assert.equal(qqqIntraday.length, 2);
  assert.equal(qqqIntraday[0], qqqIntraday[1]);
});
