// Read-only preflight against the configured public Yahoo feeds. No database
// writes, production deployment or fabricated quotes. Run from the repo:
// node --import ./tests/register.mjs scripts/check-pulse-watchlist.mjs
import { GET as pulse } from "../src/app/api/market-pulse/route.ts";
import { GET as watchlist } from "../src/app/api/watchlist/route.ts";

const endpoints = [
  { name: "Market Pulse", get: pulse, field: "benchmarks", expected: 6 },
  { name: "Watchlist", get: watchlist, field: "watchlist", expected: 7 },
];
let verified = true;
const results = await Promise.allSettled(endpoints.map(async endpoint => {
  const response = await endpoint.get();
  const data = await response.json();
  const rows = data[endpoint.field] ?? [];
  console.log(`\n=== ${endpoint.name}: HTTP ${response.status}, ${rows.length}/${endpoint.expected} symbols ===`);
  console.table(rows.map(row => ({
    symbol: row.symbol,
    date: row.sessionDate,
    price: row.price,
    priorClose: row.previousClose,
    priorSessionClose: row.previousSessionClose,
    changePercent: row.changePercent ?? row.change,
    reference: row.previousCloseSource,
    reconstructed: row.recoveredPreviousSession?.date ?? "no",
    quoteTime: new Date(row.quoteTime * 1000).toISOString(),
  })));
  if (!response.ok || rows.length !== endpoint.expected || data.coverage?.partialData) {
    console.error("Unavailable symbols:", data.coverage?.failedSymbols ?? data.failedSymbols ?? [], data.error ?? "");
    verified = false;
  }
  return rows;
}));
for (let i = 0; i < results.length; i++) {
  if (results[i].status === "rejected") {
    console.error(endpoints[i].name, results[i].reason);
    verified = false;
  }
}
const qqq = results.map(result => result.status === "fulfilled" ? result.value.find(item => item.symbol === "QQQ") : undefined);
if (qqq.every(Boolean)) {
  const [a, b] = qqq;
  if (a.sessionDate !== b.sessionDate || a.previousClose !== b.previousClose ||
    (a.quoteTime === b.quoteTime && (a.price !== b.price || a.changePercent !== b.change))) {
    console.error("QQQ session/reference alignment mismatch:", a, b);
    verified = false;
  } else if (a.quoteTime !== b.quoteTime) {
    console.log("QQQ session and reference agree; quote times differ, so current price/change are not directly comparable.");
  } else {
    console.log("QQQ session, reference, price and change agree.");
  }
}
console.log(verified ? "\nPASS: both feeds returned complete coverage." : "\nFAIL: inspect the data above before deployment.");
if (!verified) process.exitCode = 1;
