export type TradeIdeaResult = {
  symbol: string;
  direction: "LONG" | "SHORT";
  status: "TARGET_HIT" | "STOPPED_OUT";
  closedAt: string;
};

export default function LastTradeIdeaResult({ result }: { result?: TradeIdeaResult | null }) {
  if (!result) return null;

  const date = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  }).format(new Date(result.closedAt));

  return (
    <div className="border-t border-slate-800 px-5 py-4 text-sm text-slate-300">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
        Last completed Trade Idea
      </p>
      <p>
        {result.symbol} {result.direction === "LONG" ? "Long" : "Short"} ·{" "}
        <span className={result.status === "TARGET_HIT" ? "text-emerald-300" : "text-red-300"}>
          {result.status === "TARGET_HIT" ? "Target hit" : "Stopped out"}
        </span>
        {" · "}<time dateTime={result.closedAt}>{date}</time>
      </p>
    </div>
  );
}
