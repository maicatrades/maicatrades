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

class RegularSessionHistoryError extends Error {}

type DailyPoint = { date: string; close: number; high: number | null; low: number | null };
export type RecoveredPreviousSession = {
  date: string;
  source: "yahoo-5m-regular-session";
  closingBarTime: number;
  close: number;
  barCount: number;
  referenceDifferencePercent: number;
};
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

// Recover only the immediately preceding regular trading session, using
// complete 5-minute bars. The final bar is a historical indicator input,
// not a substitute for the provider's verified session-change reference.
function recoverPreviousSession(
  intraday: ChartResult | undefined,
  date: string,
  grace: number,
  reference: number,
  volatilityIndex: boolean,
): { row: DailyPoint; provenance: RecoveredPreviousSession } | null {
  const chart = intraday?.indicators?.quote?.[0];
  const bars = new Map<number, { time: number; close: number; high: number | null; low: number | null }>();
  let end: number | undefined;
  for (let i = 0; i < (intraday?.timestamp?.length ?? 0); i++) {
    const time = intraday!.timestamp![i];
    if (!positive(time) || sessionDate(time) !== date) continue;
    const session = marketSession(new Date(time * 1000));
    if (!session.isTradingDay) return null;
    end = session.closeMinutes + grace;
    // Yahoo labels candles by their starting time. A bar at the closing
    // boundary is not part of the completed regular-session interval.
    if (session.minutes < 570 || session.minutes >= end) continue;
    const close = chart?.close?.[i];
    if (!positive(close) || time % 60 !== 0 || (session.minutes - 570) % 5 !== 0 || bars.has(session.minutes)) return null;
    const high = chart?.high?.[i];
    const low = chart?.low?.[i];
    bars.set(session.minutes, {
      time, close,
      high: positive(high) && high >= close ? high : null,
      low: positive(low) && low <= close ? low : null,
    });
  }
  if (end === undefined || (end - 570) % 5 !== 0 || bars.size !== (end - 570) / 5) return null;
  for (let minute = 570; minute < end; minute += 5) {
    if (!bars.has(minute)) return null;
  }
  const closingBar = bars.get(end - 5)!;
  const referenceDifferencePercent = Math.abs((closingBar.close - reference) / reference) * 100;
  // Allow small differences between the final five-minute bar and the
  // session reference (e.g. closing auction rounding); reject larger
  // discrepancies. This is corroboration, not an independent official close.
  // The VIX index is quoted in hundredths of an index point. For a low
  // index level a single hundredth can exceed the relative 0.05% tolerance
  // (e.g. 17.35 vs 17.3600006). Allow that single display increment only
  // for VIX, with a tiny allowance for Yahoo's float32 bar precision.
  const oneVixHundredth = volatilityIndex && Math.abs(closingBar.close - reference) <= 0.01 + 0.00001;
  if (referenceDifferencePercent > 0.05 && !oneVixHundredth) return null;
  const values = [...bars.values()];
  const highs = values.flatMap(bar => bar.high === null ? [] : [bar.high]);
  const lows = values.flatMap(bar => bar.low === null ? [] : [bar.low]);
  return {
    row: {
      date, close: closingBar.close,
      high: highs.length === values.length ? Math.max(...highs) : null,
      low: lows.length === values.length ? Math.min(...lows) : null,
    },
    provenance: {
      date, source: "yahoo-5m-regular-session", closingBarTime: closingBar.time,
      close: closingBar.close, barCount: values.length, referenceDifferencePercent,
    },
  };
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
  const sameSessionMeta = positive(meta?.regularMarketTime) &&
    sessionDate(meta.regularMarketTime) === expectedDate && meta.regularMarketTime <= quote.time &&
    quote.time - meta.regularMarketTime <= 45 * 60 &&
    marketSession(new Date(meta.regularMarketTime * 1000)).minutes >= 570 &&
    marketSession(new Date(meta.regularMarketTime * 1000)).minutes <= quoteSession.closeMinutes + grace;
  const reportedChangeVerified = sameSessionMeta && positive(meta?.previousClose) &&
    positive(meta?.regularMarketPrice) &&
    typeof meta.regularMarketChangePercent === "number" &&
    Number.isFinite(meta.regularMarketChangePercent) &&
    Math.abs(((meta.regularMarketPrice - meta.previousClose) / meta.previousClose) * 100 -
      meta.regularMarketChangePercent) <= 0.05;

  let equityPrior = priorDate ? byDate.get(priorDate) : undefined;
  let recoveredPreviousSession: RecoveredPreviousSession | null = null;
  // A missing prior daily close must not be replaced with today's price or
  // an older daily candle. For VIX, do not map its session reference to an
  // earlier equity session when a later holiday observation exists.
  const laterVolatilityObservation = options.volatilityIndex && priorDate &&
    [...byDate.keys()].some(date => date > priorDate && date < expectedDate);
  if (!equityPrior && priorDate && !laterVolatilityObservation &&
    reportedChangeVerified && positive(meta?.previousClose)) {
    const recovered = recoverPreviousSession(intraday, priorDate, grace, meta.previousClose, options.volatilityIndex === true);
    if (recovered) {
      equityPrior = recovered.row;
      byDate.set(priorDate, equityPrior);
      recoveredPreviousSession = recovered.provenance;
    }
  }
  if (!equityPrior) throw new RegularSessionHistoryError(`Missing previous regular close for ${expectedDate}`);
  // Yahoo can report valid VIX observations on equity-market holidays.
  // Retain them for VIX indicators (and its preceding observed close).
  const prior = options.volatilityIndex
    ? [...byDate.values()].filter(row => row.date < expectedDate).sort((a, b) => b.date.localeCompare(a.date))[0] ?? equityPrior
    : equityPrior;

  const existing = byDate.get(expectedDate);
  // Keep the verified provider session reference separate from the
  // unadjusted historical close, including for a reconstructed session.
  const verifiedReference = sameSessionMeta && positive(meta?.previousClose) &&
    (Math.abs(meta.previousClose - prior.close) < 0.005 || reportedChangeVerified);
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
  if (continuityRows.length < options.minimumSessions) throw new RegularSessionHistoryError("Insufficient daily indicator history");
  // Validate that the required SMA/EMA lookback did not silently skip a
  // trading day. The calendar deliberately fails closed outside its coverage.
  let expected: string | null = expectedDate;
  for (const row of continuityRows.slice(-options.minimumSessions).reverse()) {
    if (row.date !== expected) throw new RegularSessionHistoryError(`Missing or unexpected daily candle: expected ${expected}`);
    expected = previousTradingDate(row.date);
  }
  return {
    price: quote.price, quoteTime: quote.time, sessionDate: expectedDate,
    previousClose, previousCloseSource, previousSessionClose: prior.close, recoveredPreviousSession,
    rows, closes: rows.map(row => row.close),
  };
}

/**
 * A successful HTTP response can still contain null daily candles. Prefer
 * valid daily history from an alternate Yahoo host before publishing
 * reconstructed history; never retry validation failures unrelated to history.
 */
export async function regularSessionSeriesWithDailyFallback(
  daily: ChartResult | undefined,
  intraday: ChartResult | undefined,
  now: Date,
  options: Parameters<typeof regularSessionSeries>[3],
  alternateDaily: () => Promise<ChartResult | undefined>,
) {
  let recovered: ReturnType<typeof regularSessionSeries> | undefined;
  let primaryError: RegularSessionHistoryError | undefined;
  try {
    const series = regularSessionSeries(daily, intraday, now, options);
    if (!series.recoveredPreviousSession) return series;
    recovered = series;
  } catch (error) {
    if (!(error instanceof RegularSessionHistoryError)) throw error;
    primaryError = error;
  }

  try {
    const alternate = regularSessionSeries(await alternateDaily(), intraday, now, options);
    if (!alternate.recoveredPreviousSession || !recovered) return alternate;
  } catch (error) {
    if (!recovered) {
      throw new RegularSessionHistoryError(
        `${primaryError?.message ?? "Invalid daily history"}; alternate daily data: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (recovered) return recovered;
  throw primaryError ?? new RegularSessionHistoryError("Invalid daily history");
}
