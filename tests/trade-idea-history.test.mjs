import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTradeIdeaHistory } from "../src/lib/trade-idea-history.ts";

const time = (day) => `2026-12-${String(day).padStart(2, "0")}T15:00:00.000Z`;
function stored(symbol, status, week = "2026-12-14", overrides = {}) {
  return {
    week_key: week, symbol, direction: "LONG", status, locked_at: time(1),
    entry_triggered_at: ["ACTIVE", "TARGET_HIT", "STOPPED_OUT"].includes(status) ? time(2) : null,
    target_hit_at: status === "TARGET_HIT" ? time(4) : null,
    stopped_out_at: status === "STOPPED_OUT" ? time(3) : null,
    ...overrides,
  };
}

const mixedHistory = [
  stored("FCX", "ACTIVE", "2026-12-14"),
  stored("BAC", "TARGET_HIT", "2026-12-07"),
  stored("TTWO", "STOPPED_OUT", "2026-11-30", { direction: "SHORT" }),
  stored("PENDING", "WAITING_FOR_ENTRY", "2026-11-23"),
  stored("EXPIRED", "EXPIRED", "2026-11-16"),
  stored("TOO_OLD", "TARGET_HIT", "2026-11-09"),
];

test("the latest five ideas show mixed statuses; only confirmed wins and losses count", () => {
  const result = summarizeTradeIdeaHistory(mixedHistory);
  assert.deepEqual(result.ideas.map(({ symbol, status, result }) => [symbol, status, result]), [
    ["FCX", "Open", null],
    ["BAC", "Target hit", "Win"],
    ["TTWO", "Stopped out", "Loss"],
    ["PENDING", "Waiting for entry", null],
    ["EXPIRED", "Expired before entry", null],
  ]);
  assert.equal(result.winRate, 0.5);
  assert.equal(result.wins, 1);
  assert.equal(result.completed, 2);
  assert.equal(result.open, 1);
});

test("pre-entry expirations and invalidations are distinguished without counting them as losses", () => {
  const result = summarizeTradeIdeaHistory([
    stored("FCX", "EXPIRED", undefined, {
      outcome_note: "Setup invalidated before entry: the published selection price was already at or beyond the stop.",
    }),
    stored("NFLX", "EXPIRED", undefined, {
      outcome_note: "The setup was invalidated before the published entry was confirmed.",
    }),
    stored("WINDOW", "EXPIRED", undefined, {
      outcome_note: "The entry was not confirmed before the weekly window ended.",
    }),
    stored("LEGACY_ACTIVE", "EXPIRED", undefined, { entry_triggered_at: time(2) }),
    stored("WIN", "TARGET_HIT"),
  ]);
  assert.deepEqual(result.ideas.map(({ status, result }) => [status, result]), [
    ["Invalidated before entry", null],
    ["Invalidated before entry", null],
    ["Expired before entry", null],
    ["Needs review", null],
    ["Target hit", "Win"],
  ]);
  assert.equal(result.completed, 1);
  assert.equal(result.winRate, 1);
  assert.equal(result.open, 0);
});

test("unconfirmed, impossible, and ambiguous outcomes never enter the rate", () => {
  const result = summarizeTradeIdeaHistory([
    stored("PREENTRY", "STOPPED_OUT", undefined, { entry_triggered_at: null }),
    stored("BACKWARDS", "TARGET_HIT", undefined, { target_hit_at: time(1) }),
    stored("BOTH", "TARGET_HIT", undefined, { stopped_out_at: time(3) }),
    stored("BAD_TIME", "STOPPED_OUT", undefined, { stopped_out_at: "not-a-time" }),
    stored("REVIEW", "NEEDS_REVIEW"),
  ]);
  assert.ok(result.ideas.every((row) => row.status === "Needs review" && row.result === null));
  assert.equal(result.completed, 0);
  assert.equal(result.winRate, null);
});

test("empty and unresolved histories show no win rate, unlike a real 0% result", () => {
  assert.deepEqual(summarizeTradeIdeaHistory([]), {
    ideas: [], wins: 0, completed: 0, open: 0, winRate: null,
  });
  assert.equal(summarizeTradeIdeaHistory([stored("OPEN", "ACTIVE")]).winRate, null);
  assert.equal(summarizeTradeIdeaHistory([stored("LOSS", "STOPPED_OUT")]).winRate, 0);
});

test("same-candle entry/target is counted when the stored tracker confirmed an unambiguous win", () => {
  const result = summarizeTradeIdeaHistory([
    stored("WIN", "TARGET_HIT", undefined, { entry_triggered_at: time(4) }),
  ]);
  assert.equal(result.winRate, 1);
});

test("history endpoint reads only minimal fields, excludes future locks, and distinguishes errors from empty data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(time(17)) });
  const calls = [];
  let error = null;
  let data = mixedHistory.slice(0, 5).map(row => ({ ...row, outcome_note: row.status === "EXPIRED" ? "The setup was invalidated before the published entry was confirmed." : "private fixture" }));
  const chain = {
    select(columns) { calls.push(["select", columns]); return chain; },
    lte(column, value) { calls.push(["lte", column, value]); return chain; },
    order(column, options) { calls.push(["order", column, options]); return chain; },
    limit(count) { calls.push(["limit", count]); return Promise.resolve({ data, error }); },
  };
  globalThis.testDatabase = { from(table) { calls.push(["from", table]); return chain; } };
  const { GET } = await import("../src/app/api/trade-idea/history/route.ts");

  let response = await GET();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const result = await response.json();
  assert.equal(result.winRate, 0.5);
  assert.equal(result.ideas.length, 5);
  assert.equal(result.ideas[4].status, "Invalidated before entry");
  assert.doesNotMatch(JSON.stringify(result), /outcome_note|locked_at|entry_triggered_at|private fixture/);
  assert.deepEqual(calls, [
    ["from", "trade_ideas_weekly"],
    ["select", "week_key, symbol, direction, status, locked_at, entry_triggered_at, target_hit_at, stopped_out_at, outcome_note"],
    ["lte", "locked_at", time(17)],
    ["order", "week_key", { ascending: false }],
    ["limit", 5],
  ]);

  data = [];
  response = await GET();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).ideas, []);

  error = { message: "internal fixture" };
  t.mock.method(console, "error", () => {});
  response = await GET();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).success, false);
});
