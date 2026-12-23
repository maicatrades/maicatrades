import assert from "node:assert/strict";
import test from "node:test";
import { regularSessionSeries, regularSessionSeriesWithDailyFallback } from "../src/lib/regular-session-quote.ts";
import { previousTradingDate } from "../src/lib/market-session.ts";

const epoch = (date, clock = "14:30:00") => Date.parse(`${date}T${clock}Z`) / 1000;
const observedNow = new Date("2026-12-23T15:15:00Z");
const observedQuote = {
  regularMarketPrice: 730.42, regularMarketTime: 1798038608,
  previousClose: 728.70, chartPreviousClose: 696.15, regularMarketChangePercent: 0.236,
};
const chart = (timestamp, closes, meta = {}) => ({
  timestamp, meta, indicators: { quote: [{
    close: closes, high: closes.map(value => value === null ? null : value + 0.25),
    low: closes.map(value => value === null ? null : value - 0.25),
  }] },
});
const missingDaily = chart(["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"].map(day => epoch(day)),
  [719.1400146484375, 727.3900146484375, 731.47998046875, null, 730.1950073242188]);
const options = { minimumSessions: 5 };

function fixture(date = "2026-12-22", count = 78, finalClose = 728.6799926757812, quote = observedQuote) {
  const bars = Array.from({ length: count }, (_, i) => epoch(date) + i * 300);
  const closes = bars.map((_, i) => i === count - 1 ? finalClose : finalClose - 0.5);
  return chart([...bars, quote.regularMarketTime], [...closes, quote.regularMarketPrice], quote);
}

test("Dec 23 missing prior close: reconstruct exact expected session and retain distinct session reference", () => {
  const response = regularSessionSeries(missingDaily, fixture(), observedNow, options);
  assert.equal(response.sessionDate, "2026-12-23");
  assert.equal(response.previousClose, 728.70);
  assert.equal(response.previousCloseSource, "yahoo-session-reference");
  assert.equal(response.previousSessionClose, 728.6799926757812);
  assert.equal(response.price, 730.42);
  assert.equal(((response.price - response.previousClose) / response.previousClose * 100).toFixed(3), "0.236");
  assert.equal(response.recoveredPreviousSession.date, "2026-12-22");
  assert.equal(response.recoveredPreviousSession.closingBarTime, epoch("2026-12-22", "20:55:00"));
  assert.equal(response.recoveredPreviousSession.barCount, 78);
  assert.equal(response.recoveredPreviousSession.source, "yahoo-5m-regular-session");
  assert.equal(response.closes.length, 5);
  assert.equal(response.rows.at(-2).date, "2026-12-22");
  assert.equal(response.rows.at(-2).close, response.previousSessionClose);
  assert.equal(response.rows.at(-1).close, response.price);
});

test("metadata alone, truncated bars, corrupt bars, missing intervals, duplicate intervals and wrong dates fail closed", () => {
  const bad = [
    chart([observedQuote.regularMarketTime], [observedQuote.regularMarketPrice], observedQuote),
    fixture("2026-12-22", 77),
    fixture("2026-12-21"),
  ];
  for (const mutate of [
    data => { data.indicators.quote[0].close[12] = null; },
    data => { data.timestamp[12] = data.timestamp[11]; },
    data => { data.timestamp[12] += 60; },
  ]) {
    const data = fixture();
    mutate(data);
    bad.push(data);
  }
  for (const data of bad) assert.throws(() => regularSessionSeries(missingDaily, data, observedNow, options), /Missing previous regular close/);
});

test("bad or stale metadata, chartPreviousClose, and materially different final bar cannot recover", () => {
  for (const data of [
    fixture("2026-12-22", 78, 725),
    fixture("2026-12-22", 78, 728.68, { ...observedQuote, regularMarketChangePercent: 1.23 }),
    fixture("2026-12-22", 78, 728.68, { ...observedQuote, previousClose: undefined }),
    fixture("2026-12-22", 78, 728.68, { ...observedQuote, regularMarketTime: epoch("2026-12-22", "20:59:00") }),
  ]) assert.throws(() => regularSessionSeries(missingDaily, data, observedNow, options), /Missing previous regular close|No regular-session quote/);
});

test("do not fill an unrelated historical gap or use extended-hours bars as the closing bar", () => {
  const olderMissing = structuredClone(missingDaily);
  olderMissing.indicators.quote[0].close[1] = null;
  assert.throws(() => regularSessionSeries(olderMissing, fixture(), observedNow, options), /Insufficient daily indicator history|Missing or unexpected daily candle/);
  const extended = fixture();
  extended.timestamp.push(epoch("2026-12-22", "21:05:00"));
  extended.indicators.quote[0].close.push(750);
  assert.equal(regularSessionSeries(missingDaily, extended, observedNow, options).previousSessionClose, 728.6799926757812);
});

test("regular early close uses 42 bars; volatility close grace uses 81 bars", () => {
  const earlyQuote = { ...observedQuote, regularMarketTime: epoch("2026-12-28", "15:10:00") };
  const earlyDaily = chart(["2026-12-23", "2026-12-24"].map(day => epoch(day)), [730, null]);
  const early = regularSessionSeries(earlyDaily, fixture("2026-12-24", 42, 728.68, earlyQuote),
    new Date("2026-12-28T15:15:00Z"), { minimumSessions: 3 });
  assert.equal(early.recoveredPreviousSession.barCount, 42);
  assert.equal(early.recoveredPreviousSession.closingBarTime, epoch("2026-12-24", "17:55:00"));
  assert.throws(() => regularSessionSeries(missingDaily, fixture(), observedNow,
    { ...options, closeGraceMinutes: 15, volatilityIndex: true }), /Missing previous regular close/);
  const vix = regularSessionSeries(missingDaily, fixture("2026-12-22", 81), observedNow,
    { ...options, closeGraceMinutes: 15, volatilityIndex: true });
  assert.equal(vix.recoveredPreviousSession.barCount, 81);
  assert.equal(vix.recoveredPreviousSession.closingBarTime, epoch("2026-12-22", "21:10:00"));
});

test("VIX Dec 22 closing bar may differ by one hundredth of an index point, but equities and larger gaps remain strict", () => {
  const vixQuote = {
    regularMarketPrice: 16.74, previousClose: 17.35,
    regularMarketTime: 1798038496, regularMarketChangePercent: -3.508,
  };
  const vixDaily = chart(missingDaily.timestamp, [17.8, 18.0, 17.7, null, 16.8]);
  const vixOptions = { ...options, volatilityIndex: true, closeGraceMinutes: 15 };
  const vix = regularSessionSeries(vixDaily, fixture("2026-12-22", 81, 17.360000610351562, vixQuote), observedNow, vixOptions);
  assert.equal(vix.previousClose, 17.35);
  assert.equal(vix.previousSessionClose, 17.360000610351562);
  assert.equal(vix.recoveredPreviousSession.barCount, 81);
  assert.ok(vix.recoveredPreviousSession.referenceDifferencePercent > 0.05);
  assert.throws(() => regularSessionSeries(vixDaily,
    fixture("2026-12-22", 81, 17.37, vixQuote), observedNow, vixOptions), /Missing previous regular close/);
  assert.throws(() => regularSessionSeries(vixDaily,
    fixture("2026-12-22", 78, 17.360000610351562, vixQuote), observedNow, options), /Missing previous regular close/);
});

test("valid original or alternate daily data takes precedence over reconstructed history", async () => {
  const complete = structuredClone(missingDaily);
  complete.indicators.quote[0].close[3] = 728.7;
  let requests = 0;
  const alternate = async () => { requests++; return complete; };
  const original = await regularSessionSeriesWithDailyFallback(complete, fixture(), observedNow, options, alternate);
  assert.equal(original.recoveredPreviousSession, null);
  assert.equal(requests, 0);
  const repaired = await regularSessionSeriesWithDailyFallback(missingDaily, fixture(), observedNow, options, alternate);
  assert.equal(repaired.recoveredPreviousSession, null);
  assert.equal(repaired.previousSessionClose, 728.7);
  assert.equal(requests, 1);
  const precaution = await regularSessionSeriesWithDailyFallback(missingDaily, fixture(), observedNow, options,
    async () => { throw new Error("alternate unavailable"); });
  assert.equal(precaution.recoveredPreviousSession.source, "yahoo-5m-regular-session");
});

test("alternate daily data can repair an older gap; it cannot repair a stale current quote", async () => {
  const complete = structuredClone(missingDaily);
  complete.indicators.quote[0].close[3] = 728.7;
  const olderMissing = structuredClone(complete);
  olderMissing.indicators.quote[0].close[1] = null;
  let requests = 0;
  const alternate = async () => { requests++; return complete; };
  assert.equal((await regularSessionSeriesWithDailyFallback(olderMissing, fixture(), observedNow, options, alternate)).previousSessionClose, 728.7);
  assert.equal(requests, 1);
  await assert.rejects(regularSessionSeriesWithDailyFallback(complete, fixture(), new Date("2026-12-23T17:15:00Z"), options, alternate), /Stale regular-session quote/);
  assert.equal(requests, 1);
});

test("both API routes publish reconstructed data provenance and preserve aligned daily changes", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: observedNow });
  const dates = [];
  let day = "2026-12-22";
  for (let i = 0; i < 205; i++) {
    dates.unshift(day);
    day = previousTradingDate(day);
  }
  const historical = chart(dates.map(day => epoch(day)), dates.map((_, i) => i === dates.length - 1 ? null : 700 + i * 0.1));
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input);
    const intraday = fixture("2026-12-22", url.pathname.endsWith("%5EVIX") ? 81 : 78);
    return Response.json({ chart: { result: [url.searchParams.get("interval") === "1d" ? historical : intraday] } });
  });
  const { GET: pulse } = await import("../src/app/api/market-pulse/route.ts");
  const { GET: watchlist } = await import("../src/app/api/watchlist/route.ts");
  const pulseResponse = await pulse();
  const watchResponse = await watchlist();
  assert.equal(pulseResponse.status, 200);
  assert.equal(watchResponse.status, 200);
  const p = await pulseResponse.json();
  const w = await watchResponse.json();
  assert.equal(p.coverage.returned, 6);
  assert.equal(w.coverage.returned, 7);
  assert.equal(p.coverage.recoveredSymbols.length, 6);
  assert.equal(w.coverage.recoveredSymbols.length, 7);
  const qqqPulse = p.benchmarks.find(item => item.symbol === "QQQ");
  const qqqWatch = w.watchlist.find(item => item.symbol === "QQQ");
  assert.equal(qqqPulse.previousClose, 728.7);
  assert.equal(qqqPulse.previousSessionClose, 728.68);
  assert.deepEqual(qqqPulse.recoveredPreviousSession, qqqWatch.recoveredPreviousSession);
  assert.equal(qqqPulse.changePercent, qqqWatch.change);
});
