"use client";

import { useEffect, useState } from "react";
import type { TradeIdeaHistory as History, TradeIdeaHistoryStatus } from "@/lib/trade-idea-history";

const weekFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const percentFormat = new Intl.NumberFormat("en-US", {
  style: "percent", maximumFractionDigits: 1,
});
const statusColors: Record<TradeIdeaHistoryStatus, string> = {
  "Waiting for entry": "text-sky-300",
  Open: "text-sky-300",
  "Target hit": "text-emerald-300",
  "Stopped out": "text-red-300",
  "Expired before entry": "text-slate-400",
  "Invalidated before entry": "text-slate-400",
  "Needs review": "text-amber-300",
};

type HistoryState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; history: History };

function formatWeek(weekKey: string) {
  const date = new Date(`${weekKey}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? weekKey : weekFormat.format(date);
}

export default function TradeIdeaHistory({ refreshedAt }: { refreshedAt?: string }) {
  const [state, setState] = useState<HistoryState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch("/api/trade-idea/history", {
          cache: "no-store", signal: controller.signal,
        });
        const result = await response.json() as History & { success: boolean };
        if (!response.ok || !result.success) throw new Error("History is unavailable");
        if (!controller.signal.aborted) setState({ kind: "ready", history: result });
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [refreshedAt]);

  const history = state.kind === "ready" ? state.history : null;

  return (
    <section aria-labelledby="trade-idea-history-heading" className="my-6 rounded-2xl border border-slate-800 bg-[#09131d]">
      <div className="px-4 pb-4 pt-5 sm:px-6">
        <h2 id="trade-idea-history-heading" className="text-xl font-bold tracking-tight text-white">
          Last 5 trade ideas
        </h2>
        <p className="mt-1 text-sm leading-6 text-slate-400">
          Published ideas, newest first. Win rate counts only confirmed target hits and stops. Setups that expire or are invalidated before entry do not count.
        </p>
        {state.kind === "loading" && <p role="status" className="mt-4 text-sm text-slate-400">Loading trade history…</p>}
        {state.kind === "error" && <p role="status" className="mt-4 text-sm text-amber-300">Trade history is temporarily unavailable.</p>}
        {history?.ideas.length === 0 && <p className="mt-4 text-sm text-slate-400">No published trade ideas yet.</p>}
        {history && history.ideas.length > 0 && (
          <dl className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:p-4">
              <dt className="text-xs text-slate-400">Win rate</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-white">
                {history.winRate === null ? "—" : percentFormat.format(history.winRate)}
              </dd>
              <dd className="mt-1 text-xs text-slate-400">
                {history.completed ? `${history.wins} / ${history.completed} completed` : "No completed trades"}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:p-4">
              <dt className="text-xs text-slate-400">Completed</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{history.completed}</dd>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:p-4">
              <dt className="text-xs text-slate-400">Open</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{history.open}</dd>
            </div>
          </dl>
        )}
      </div>

      {history && history.ideas.length > 0 && (
        <table className="w-full border-t border-slate-800 text-left text-xs sm:text-sm">
          <thead className="bg-slate-950/30 text-slate-400">
            <tr>
              <th scope="col" className="py-3 pl-4 pr-2 font-medium sm:pl-6">Idea</th>
              <th scope="col" className="px-2 py-3 font-medium">Week of</th>
              <th scope="col" className="px-2 py-3 font-medium">Status</th>
              <th scope="col" className="py-3 pl-2 pr-4 font-medium sm:pr-6">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {history.ideas.map((idea) => (
              <tr key={idea.weekKey}>
                <th scope="row" className="py-3.5 pl-4 pr-2 text-sm font-semibold text-white sm:pl-6">
                  {idea.symbol}
                  <span className="mt-0.5 block text-xs font-normal text-slate-400">
                    {idea.direction === "LONG" ? "Long" : "Short"}
                  </span>
                </th>
                <td className="px-2 py-3.5 text-slate-300">
                  <time dateTime={idea.weekKey}>{formatWeek(idea.weekKey)}</time>
                </td>
                <td className={`px-2 py-3.5 font-medium ${statusColors[idea.status]}`}>{idea.status}</td>
                <td className={`py-3.5 pl-2 pr-4 font-medium sm:pr-6 ${idea.result === "Win" ? "text-emerald-300" : idea.result === "Loss" ? "text-red-300" : "text-slate-500"}`}>
                  {idea.result ?? (
                    idea.status === "Expired before entry" || idea.status === "Invalidated before entry"
                      ? <span>Not entered</span>
                      : <span aria-label="No confirmed result">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
