export type WatchlistSetupStatus = "Bullish" | "Pullback" | "Breakout Watch" | "Base Building" | "Extended" | "Neutral" | "Weak";
export type WatchlistDisplayStatus = WatchlistSetupStatus | "Unavailable";

export function normalizeWatchlistStatus(status: unknown): WatchlistDisplayStatus {
  switch (status) {
    case "Bullish": case "Pullback": case "Breakout Watch": case "Base Building":
    case "Extended": case "Neutral": case "Weak": return status;
    default: return "Unavailable";
  }
}

export const watchlistStatusStyles: Record<WatchlistDisplayStatus, string> = {
  Bullish: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  Pullback: "border-blue-500/30 bg-blue-500/10 text-blue-400",
  "Breakout Watch": "border-blue-500/30 bg-blue-500/10 text-blue-400",
  "Base Building": "border-sky-500/30 bg-sky-500/10 text-sky-400",
  Extended: "border-orange-500/30 bg-orange-500/10 text-orange-400",
  Neutral: "border-slate-600 bg-slate-800/70 text-slate-300",
  Weak: "border-red-500/30 bg-red-500/10 text-red-400",
  Unavailable: "border-slate-600 bg-slate-800/70 text-slate-400",
};
