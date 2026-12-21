export const RECENT_TRADE_IDEA_LIMIT = 5;

export type StoredTradeIdeaOutcome = {
  week_key: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  status: string;
  locked_at: string;
  entry_triggered_at: string | null;
  target_hit_at: string | null;
  stopped_out_at: string | null;
  outcome_note?: string | null;
};

export type TradeIdeaHistoryStatus =
  | "Waiting for entry"
  | "Open"
  | "Target hit"
  | "Stopped out"
  | "Expired before entry"
  | "Invalidated before entry"
  | "Needs review";

export type TradeIdeaHistoryRow = {
  weekKey: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  status: TradeIdeaHistoryStatus;
  result: "Win" | "Loss" | null;
};

export type TradeIdeaHistory = {
  ideas: TradeIdeaHistoryRow[];
  wins: number;
  completed: number;
  open: number;
  winRate: number | null;
};

// EXPIRED is also used for pre-entry invalidation in existing saved records.
// Only return a label implying no entry when there is no conflicting evidence.
export function expiredIdeaLabel(
  entryTriggeredAt?: string | null,
  outcomeNote?: string | null,
  targetHitAt?: string | null,
  stoppedOutAt?: string | null,
): "Expired before entry" | "Invalidated before entry" | "Needs review" {
  if (entryTriggeredAt || targetHitAt || stoppedOutAt) return "Needs review";
  return /invalidat/i.test(outcomeNote ?? "")
    ? "Invalidated before entry"
    : "Expired before entry";
}

function historyStatus(row: StoredTradeIdeaOutcome): TradeIdeaHistoryStatus {
  const lock = Date.parse(row.locked_at);
  const entry = Date.parse(row.entry_triggered_at ?? "");
  const verifiedEntry = Number.isFinite(lock) && Number.isFinite(entry) && entry >= lock;

  if (row.status === "TARGET_HIT" || row.status === "STOPPED_OUT") {
    const won = row.status === "TARGET_HIT";
    const closed = Date.parse((won ? row.target_hit_at : row.stopped_out_at) ?? "");
    const conflictingClose = (won ? row.stopped_out_at : row.target_hit_at) !== null;
    if (!verifiedEntry || !Number.isFinite(closed) || closed < entry || conflictingClose) {
      return "Needs review";
    }
    return won ? "Target hit" : "Stopped out";
  }

  switch (row.status) {
    case "ACTIVE":
      return verifiedEntry && !row.target_hit_at && !row.stopped_out_at ? "Open" : "Needs review";
    case "WAITING_FOR_ENTRY":
      return !row.entry_triggered_at && !row.target_hit_at && !row.stopped_out_at
        ? "Waiting for entry" : "Needs review";
    case "EXPIRED":
      return expiredIdeaLabel(row.entry_triggered_at, row.outcome_note, row.target_hit_at, row.stopped_out_at);
    default:
      return "Needs review";
  }
}

export function summarizeTradeIdeaHistory(
  rows: readonly StoredTradeIdeaOutcome[],
): TradeIdeaHistory {
  // The query supplies published rows, newest week first.
  const ideas = rows.slice(0, RECENT_TRADE_IDEA_LIMIT).map((row): TradeIdeaHistoryRow => {
    const status = historyStatus(row);
    return {
      weekKey: row.week_key,
      symbol: row.symbol,
      direction: row.direction,
      status,
      result: status === "Target hit" ? "Win" : status === "Stopped out" ? "Loss" : null,
    };
  });
  const wins = ideas.filter((idea) => idea.result === "Win").length;
  const completed = ideas.filter((idea) => idea.result !== null).length;
  return {
    ideas,
    wins,
    completed,
    open: ideas.filter((idea) => idea.status === "Open").length,
    winRate: completed ? wins / completed : null,
  };
}
