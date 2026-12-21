import { isTradingDate, marketSession, previousTradingDate } from "./market-session";

type ChartResult = {
  timestamp?: number[];
  meta?: {
    regularMarketPrice?: number;
    regularMarketTime?: number;
    regularMarketDayHigh?: number;
    regularMarketDayLow?: number;
    previousClose?: number;
    regularMarketChangePercent?: number;
  };
  indicators?: { quote?: Array<{ close?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null> }> };
};

type DailyPoint = { date: string; close: number; high: number | null; low: number | null };
const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

function sessionDate(timestamp: number) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(timestamp * 1000)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * A common Yahoo regular-session quote and previous-close reference for
 * Watchlist and Market Pulse. Never use chartPreviousClose (which may refer
 * to the start of a multi-day range), or overwrite an earlier day's close
 * with the current session's price.
 */
export function regularSessionSeries(
  daily: ChartResult | undefined,
  intraday: ChartResult | undefined,
  now = new Date(),
  options: { minimumSessions: number; closeGraceMinutes?: number; volatilityIndex?: boolean } = { minimumSessions: 50 },
) {
  const current = marketSession(now);
  const expectedDate = current.isRegularSession ? current.tradingDate : current.completedDate;
  if (!expectedDate) throw new Error("No supported regular trading session");
  const grace = options.closeGraceMinutes ?? 0;
  const nowSeconds = now.getTime() / 1000;
  const candidates: { price: number; time: number }[] = [];
  const meta = intraday?.meta;
  if (positive(meta?.regularMarketPrice) && positive(meta?.regularMarketTime)) {
    candidates.push({ price: meta.regularMarketPrice, time: meta.regularMarketTime });
  }
  const intradayCloses = intraday?.indicators?.quote?.[0]?.close ?? [];
  for (let index = 0; index < (intraday?.timestamp?.length ?? 0); index++) {
    const timestamp = intraday!.timestamp![index];
    const close = intradayCloses[index];
    if (positive(timestamp) && positive(close)) candidates.push({ price: close, time: timestamp });
  }
  // Prefer the newest valid regular-session observation. A stale metadata
  // quote must not hide a more recent bar or masquerade as today's quote.
  const quote = candidates
    .filter(candidate => candidate.time <= nowSeconds && sessionDate(candidate.time) === expectedDate)
    .filter(candidate => {
      const session = marketSession(new Date(candidate.time * 1000));
      return session.isTradingDay && session.minutes >= 570 &&
        session.minutes <= session.closeMinutes + grace;
    })
    .sort((a, b) => b.time - a.time)[0];
  if (!quote) throw new Error(`No regular-session quote for ${expectedDate}`);
  const quoteSession = marketSession(new Date(quote.time * 1000));
  const referenceMinute = expectedDate === current.tradingDate
    ? Math.min(current.minutes, quoteSession.closeMinutes + grace)
    : quoteSession.closeMinutes + grace;
  // 15-minute cache plus provider delay is expected; beyond 45 minutes
  // omit the symbol instead of presenting an old observation as current.
  if (referenceMinute - quoteSession.minutes > 45) {
    throw new Error(`Stale regular-session quote for ${expectedDate}`);
  }

  const dailyQuote = daily?.indicators?.quote?.[0];
  const byDate = new Map<string, DailyPoint>();
  for (let index = 0; index < (daily?.timestamp?.length ?? 0); index++) {
    const time = daily!.timestamp![index];
    const close = dailyQuote?.close?.[index];
    if (!positive(time) || !positive(close) || time > nowSeconds) continue;
    const date = sessionDate(time);
    if (date > expectedDate) continue;
    const high = dailyQuote?.high?.[index];
    const low = dailyQuote?.low?.[index];
    byDate.set(date, { date, close, high: positive(high) ? high : null, low: positive(low) ? low : null });
  }
  const priorDate = previousTradingDate(expectedDate);
  const equityPrior = priorDate ? byDate.get(priorDate) : undefined;
  if (!equityPrior) throw new Error(`Missing previous regular close for ${expectedDate}`);
  // Yahoo can report valid VIX observations on equity-market holidays.
  // Retain them for VIX indicators (and its preceding observed close).
  const prior = options.volatilityIndex
    ? [...byDate.values()].filter(row => row.date < expectedDate).sort((a, b) => b.date.localeCompare(a.date))[0] ?? equityPrior
    : equityPrior;

  const existing = byDate.get(expectedDate);
  const sameSessionMeta = positive(meta?.regularMarketTime) &&
    sessionDate(meta.regularMarketTime) === expectedDate && meta.regularMarketTime <= quote.time &&
    quote.time - meta.regularMarketTime <= 45 * 60 &&
    marketSession(new Date(meta.regularMarketTime * 1000)).minutes >= 570 &&
    marketSession(new Date(meta.regularMarketTime * 1000)).minutes <= quoteSession.closeMinutes + grace;
  // A provider's session reference can differ from its unadjusted daily
  // candle. Accept a differing reference only when same-session metadata
  // independently confirms the reported percentage to rounding tolerance.
  const verifiedReference = sameSessionMeta && positive(meta?.previousClose) &&
    (Math.abs(meta.previousClose - prior.close) < 0.005 ||
      (positive(meta?.regularMarketPrice) &&
        typeof meta.regularMarketChangePercent === "number" &&
        Number.isFinite(meta.regularMarketChangePercent) &&
        Math.abs(((meta.regularMarketPrice - meta.previousClose) / meta.previousClose) * 100 -
          meta.regularMarketChangePercent) <= 0.05));
  const previousClose = verifiedReference && positive(meta?.previousClose) ? meta.previousClose : prior.close;
  const previousCloseSource = verifiedReference ? "yahoo-session-reference" as const : "daily-close" as const;
  const high = sameSessionMeta && positive(meta?.regularMarketDayHigh) ? meta.regularMarketDayHigh : existing?.high ?? null;
  const low = sameSessionMeta && positive(meta?.regularMarketDayLow) ? meta.regularMarketDayLow : existing?.low ?? null;
  byDate.set(expectedDate, {
    date: expectedDate, close: quote.price,
    high: high === null ? null : Math.max(high, quote.price),
    low: low === null ? null : Math.min(low, quote.price),
  });
  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const continuityRows = options.volatilityIndex ? rows.filter(row => isTradingDate(row.date)) : rows;
  if (continuityRows.length < options.minimumSessions) throw new Error("Insufficient daily indicator history");
  // Validate that the required SMA/EMA lookback did not silently skip a
  // trading day. The calendar deliberately fails closed outside its coverage.
  let expected: string | null = expectedDate;
  for (const row of continuityRows.slice(-options.minimumSessions).reverse()) {
    if (row.date !== expected) throw new Error(`Missing or unexpected daily candle: expected ${expected}`);
    expected = previousTradingDate(row.date);
  }
  return {
    price: quote.price, quoteTime: quote.time, sessionDate: expectedDate,
    previousClose, previousCloseSource, previousSessionClose: prior.close,
    rows, closes: rows.map(row => row.close),
  };
}
