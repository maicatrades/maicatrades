import assert from "node:assert/strict";
import test from "node:test";

// The registration hook captures the client once. Route each test to its own fixture.
let fixtureDatabase;
globalThis.testDatabase = { from: (...args) => fixtureDatabase.from(...args) };

const marketTime = (day) => `${day}T14:30:00.000Z`;
const weekOf = (weeksAgo) => new Date(Date.UTC(2026, 11, 14 - 7 * weeksAgo))
  .toISOString().slice(0, 10);

function idea(symbol, weeksAgo, status, overrides = {}) {
  const week = weekOf(weeksAgo);
  return {
    id: symbol, week_key: week, symbol, direction: "LONG", status,
    entry_price: 100, stop_price: 95, target_price: 110,
    locked_at: `${week}T00:00:00.000Z`,
    entry_triggered_at: ["ACTIVE", "TARGET_HIT", "STOPPED_OUT"].includes(status)
      ? marketTime(week) : null,
    stopped_out_at: null, target_hit_at: null, expired_at: null,
    needs_review_at: null, outcome_note: null, last_checked_at: null,
    idea_snapshot: { symbol, price: 99, entryFramework: "fixture" },
    market_context: {},
    ...overrides,
  };
}

function setup(t, records, priceOverrides = {}, { beforeWrite } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-17T20:00:00Z") });
  const preview = process.env.MAICATRADES_READ_ONLY_PREVIEW;
  delete process.env.MAICATRADES_READ_ONLY_PREVIEW;
  t.after(() => {
    if (preview === undefined) delete process.env.MAICATRADES_READ_ONLY_PREVIEW;
    else process.env.MAICATRADES_READ_ONLY_PREVIEW = preview;
    fixtureDatabase = undefined;
  });
  const fetched = [];
  const writes = [];
  const pages = [];
  fixtureDatabase = {
    from(table) {
      assert.equal(table, "trade_ideas_weekly");
      let fields;
      let change;
      let insertion;
      let sortKey;
      let limit;
      let carryoverQuery = false;
      const filters = [];
      function run(single = false) {
        if (insertion) {
          const row = { ...insertion, id: "new-week-fixture" };
          records.push(row);
          return { data: row, error: null };
        }
        if (change) beforeWrite?.(change);
        let selected = records.filter((row) => filters.every((filter) => filter(row)));
        if (sortKey) selected.sort((a, b) => String(b[sortKey]).localeCompare(String(a[sortKey])));
        if (limit) selected = selected.slice(0, limit);
        if (carryoverQuery) pages.push(selected.map((row) => row.id));
        if (change) {
          selected.forEach((row) => {
            writes.push(row.id);
            Object.assign(row, change);
          });
        }
        if (fields && fields !== "*") {
          selected = selected.map((row) =>
            Object.fromEntries(fields.split(", ").map((key) => [key, row[key]]))
          );
        }
        return { data: single ? selected[0] ?? null : selected, error: null };
      }
      const query = {
        select(columns) { fields = columns; return query; },
        update(value) { change = value; return query; },
        insert(value) { insertion = value; return query; },
        eq(key, value) { filters.push((row) => row[key] === value); return query; },
        is(key, value) { return query.eq(key, value); },
        lt(key, value) { filters.push((row) => row[key] < value); return query; },
        in(key, values) {
          carryoverQuery = true;
          filters.push((row) => values.includes(row[key]));
          return query;
        },
        not(key, operator, value) {
          assert.equal(operator, "is");
          filters.push((row) => row[key] !== value);
          return query;
        },
        order(key, options) {
          assert.equal(options.ascending, false);
          sortKey = key;
          return query;
        },
        limit(count) { limit = count; return query; },
        async maybeSingle() { return run(true); },
        async single() { return run(true); },
        then(resolve, reject) { return Promise.resolve().then(() => run()).then(resolve, reject); },
      };
      return query;
    },
  };

  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.match(url.hostname, /^query[12]\.finance\.yahoo\.com$/);
    const symbol = url.pathname.split("/").at(-1);
    fetched.push(symbol);
    const edits = priceOverrides[symbol];
    if (edits === null) return new Response(null, { status: 503 });
    const timestamp = [];
    const open = [], high = [], low = [], close = [], volume = [];
    for (let index = 0; index < 480; index++) {
      const date = new Date(Date.UTC(2026, 11, 17 - 479 + index, 14, 30));
      const day = date.toISOString().slice(0, 10);
      const [h, l] = edits?.[day] ?? [99, 97];
      timestamp.push(date.getTime() / 1000);
      open.push(98);
      high.push(h);
      low.push(l);
      close.push(98);
      volume.push(1000);
    }
    return Response.json({
      chart: { result: [{ timestamp, indicators: { quote: [{ open, high, low, close, volume }] } }] },
    });
  });

  return { fetched, writes, pages };
}

async function getTradeIdea() {
  const { GET } = await import("../src/app/api/trade-idea/route.ts");
  const response = await GET();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.success, true);
  return result;
}

test("older active and waiting ideas keep tracking without replacing the previous idea card", async (t) => {
  const current = idea("CURRENT", 0, "TARGET_HIT", {
    target_hit_at: marketTime("2026-12-15"),
  });
  const previous = idea("BAC", 1, "STOPPED_OUT", {
    stopped_out_at: marketTime("2026-12-10"),
  });
  const older = idea("FCX", 2, "ACTIVE");
  const pending = idea("PENDING", 3, "WAITING_FOR_ENTRY");
  const review = idea("REVIEW", 4, "NEEDS_REVIEW");
  const expired = idea("EXPIRED", 5, "EXPIRED");
  const run = setup(t, [current, previous, older, pending, review, expired], {
    FCX: { [older.week_key]: [102, 97], "2026-12-17": [111, 99] },
    PENDING: { "2026-12-17": [104, 99] },
  });

  const result = await getTradeIdea();
  assert.equal(result.previousWeekly.idea.symbol, "BAC");
  assert.equal(result.previousWeekly.status, "STOPPED_OUT");
  assert.equal(result.lastTradeResult.symbol, "FCX");
  assert.equal(older.status, "TARGET_HIT");
  assert.equal(older.entry_triggered_at, marketTime(older.week_key));
  assert.equal(pending.status, "ACTIVE");
  assert.deepEqual(result.openCarryovers.map((trade) => trade.idea.symbol), ["PENDING", "REVIEW"]);
  assert.deepEqual(run.writes.sort(), ["FCX", "PENDING"]);
  assert.deepEqual(run.fetched.sort(), ["CURRENT", "FCX", "PENDING"]);
});

test("unavailable quotes and unverified or concurrently changed entries do not overwrite saved states", async (t) => {
  const current = idea("CURRENT", 0, "TARGET_HIT");
  const previous = idea("PREVIOUS", 1, "EXPIRED");
  const unavailable = idea("UNAVAILABLE", 2, "ACTIVE");
  const revised = idea("REVISED", 3, "ACTIVE");
  const raced = idea("RACED", 4, "WAITING_FOR_ENTRY");
  const healthy = idea("HEALTHY", 5, "WAITING_FOR_ENTRY");
  const invalidated = idea("INVALIDATED", 6, "WAITING_FOR_ENTRY");
  const run = setup(t, [current, previous, unavailable, revised, raced, healthy, invalidated], {
    UNAVAILABLE: null,
    REVISED: { "2026-12-17": [111, 97] },
    RACED: { "2026-12-16": [102, 97] },
    HEALTHY: { "2026-12-17": [102, 97] },
    INVALIDATED: { "2026-12-17": [99, 94] },
  }, {
    beforeWrite(change) {
      if (change.entry_triggered_at === marketTime("2026-12-16")) {
        raced.status = "STOPPED_OUT";
        raced.last_checked_at = marketTime("2026-12-17");
      }
    },
  });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});

  await getTradeIdea();
  assert.deepEqual(run.writes.sort(), ["HEALTHY", "INVALIDATED"]);
  assert.equal(unavailable.status, "ACTIVE");
  assert.equal(revised.entry_triggered_at, marketTime(revised.week_key));
  assert.equal(raced.status, "STOPPED_OUT");
  assert.equal(healthy.status, "ACTIVE");
  assert.equal(invalidated.status, "EXPIRED");
  assert.equal(invalidated.stopped_out_at, null);
});

test("pagination still reaches the oldest open idea when resolved rows leave the result set", async (t) => {
  const current = idea("CURRENT", 0, "TARGET_HIT");
  const previous = idea("PREVIOUS", 1, "EXPIRED");
  const carryovers = Array.from({ length: 33 }, (_, index) =>
    idea(`OLDER-${index}`, index + 2, "WAITING_FOR_ENTRY")
  );
  const quotes = Object.fromEntries(carryovers.map((row) =>
    [row.symbol, { "2026-12-17": [99, 94] }]
  ));
  const run = setup(t, [current, previous, ...carryovers], quotes);

  await getTradeIdea();
  assert.deepEqual(run.pages.map((page) => page.length), [32, 1]);
  assert.equal(run.writes.length, 33);
  assert.ok(carryovers.every((row) => row.status === "EXPIRED"));
});

test("read-only preview never queries or updates carryover ideas", async (t) => {
  const run = setup(t, [
    idea("CURRENT", 0, "ACTIVE"),
    idea("OLDER", 2, "ACTIVE"),
  ]);
  process.env.MAICATRADES_READ_ONLY_PREVIEW = "true";

  const result = await getTradeIdea();
  assert.equal(result.preview.readOnly, true);
  assert.deepEqual(run.pages, []);
  assert.deepEqual(run.writes, []);
  assert.deepEqual(run.fetched, []);
});

test("older ideas still update when a new weekly idea is first locked", async (t) => {
  const previous = idea("PREVIOUS", 1, "EXPIRED");
  const older = idea("FCX", 2, "ACTIVE");
  const run = setup(t, [previous, older], {
    FCX: { [older.week_key]: [102, 97], "2026-12-17": [111, 99] },
  });

  const result = await getTradeIdea();
  assert.equal(result.hasQualifiedSetup, true);
  assert.equal(result.weekly.locked, true);
  assert.equal(result.previousWeekly.idea.symbol, "PREVIOUS");
  assert.equal(result.lastTradeResult.symbol, "FCX");
  assert.deepEqual(run.writes, ["FCX"]);
  assert.equal(run.fetched.filter((symbol) => symbol === "FCX").length, 1);
});

test("an older still-active FCX remains visible when the next week publishes an invalid FCX setup", async (t) => {
  const prior = idea("FCX", 2, "ACTIVE", { id: "fcx-original" });
  const current = idea("FCX", 0, "WAITING_FOR_ENTRY", {
    id: "fcx-duplicate", direction: "SHORT", entry_price: 47.64,
    stop_price: 50.50, target_price: 41.92, selected_price: 50.55,
    idea_snapshot: { symbol: "FCX", price: 50.55, entryFramework: "fixture" },
  });
  const previous = idea("BAC", 1, "STOPPED_OUT", { stopped_out_at: marketTime("2026-12-10") });
  setup(t, [current, previous, prior], {
    FCX: { [prior.week_key]: [102, 97] },
  });

  const result = await getTradeIdea();
  assert.equal(result.weekly.status, "EXPIRED");
  assert.match(result.weekly.outcomeNote, /invalidated before entry/i);
  assert.equal(result.hasActiveTradeIdea, false);
  assert.equal(current.entry_triggered_at, null);
  assert.equal(current.stopped_out_at, null);
  assert.equal(prior.status, "ACTIVE");
  assert.equal(prior.entry_triggered_at, marketTime(prior.week_key));
  assert.equal(prior.entry_price, 100);
  assert.equal(result.openCarryovers[0].idea.symbol, "FCX");
  assert.equal(result.openCarryovers[0].weekKey, prior.week_key);
});

test("a valid-price duplicate pending setup is held for review and cannot activate", async (t) => {
  const prior = idea("FCX", 2, "ACTIVE", { id: "fcx-original" });
  const current = idea("FCX", 0, "WAITING_FOR_ENTRY", { id: "fcx-duplicate" });
  setup(t, [prior, current], { FCX: { [prior.week_key]: [102, 97], "2026-12-17": [102, 97] } });
  const result = await getTradeIdea();
  assert.equal(result.weekly.status, "NEEDS_REVIEW");
  assert.equal(result.hasActiveTradeIdea, false);
  assert.equal(current.entry_triggered_at, null);
  assert.equal(current.stopped_out_at, null);
  assert.match(current.outcome_note, /duplicate setup/i);
  assert.equal(prior.status, "ACTIVE");
});

test("new weekly scanner excludes unresolved symbols in both directions", async (t) => {
  const prior = idea("AAPL", 2, "ACTIVE");
  const fcx = idea("FCX", 3, "NEEDS_REVIEW");
  setup(t, [prior, fcx], { AAPL: { [prior.week_key]: [102, 97] }, MSFT: { [prior.week_key]: [102, 97], "2026-12-17": [111, 99] } });
  const result = await getTradeIdea();
  assert.equal(result.hasQualifiedSetup, true);
  assert.notEqual(result.idea.symbol, "AAPL");
  assert.notEqual(result.idea.symbol, "FCX");
  const blocked = result.rankings.filter((rank) => ["AAPL", "FCX"].includes(rank.symbol));
  assert.equal(blocked.length, 4);
  assert.ok(blocked.every((rank) => !rank.actionable));
  assert.equal(result.openCarryovers.length, 2);
});

test("a pending long at its stop is invalidated without recording a losing trade", async (t) => {
  const current = idea("LONG", 0, "WAITING_FOR_ENTRY", { selected_price: 95 });
  setup(t, [current], { LONG: { "2026-12-17": [111, 97] } });
  const result = await getTradeIdea();
  assert.equal(result.weekly.status, "EXPIRED");
  assert.equal(current.entry_triggered_at, null);
  assert.equal(current.target_hit_at, null);
  assert.equal(current.stopped_out_at, null);
});

test("missing revised entry history cannot reset a current active trade", async (t) => {
  const current = idea("FCX", 0, "ACTIVE");
  setup(t, [current]);
  t.mock.method(console, "warn", () => {});
  const result = await getTradeIdea();
  assert.equal(result.weekly.status, "ACTIVE");
  assert.equal(current.entry_triggered_at, marketTime(current.week_key));
});
