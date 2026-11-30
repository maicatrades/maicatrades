import { supabaseAdmin } from "@/lib/supabase";

type Signal = {
  id: string;
  symbol: string;
  signalDate: string;
  support: number;
  stop: number;
};

type Journal = {
  lastSession?: string;
  observations?: { date: string; loggedCount: number; status: string }[];
  signals?: Signal[];
  pairs?: { signalId: string; "MTR-1"?: { status: string } }[];
};

type ScanStatus = {
  state?: "success" | "failed";
  attemptedAt?: string;
  lastSuccessAt?: string;
};

export async function readMtrResearch() {
  const { data, error } = await supabaseAdmin
    .from("mtr_research_log")
    .select("id, payload")
    .in("id", ["MTR-1", "MTR-1-status"]);

  if (error) return null;

  const journal = data.find(row => row.id === "MTR-1")?.payload as Journal | undefined;
  const status = data.find(row => row.id === "MTR-1-status")?.payload as ScanStatus | undefined;
  const lastSession = journal?.lastSession ?? null;
  const latest = journal?.observations?.find(observation => observation.date === lastSession);
  const outcomes = new Map(journal?.pairs?.map(pair => [pair.signalId, pair["MTR-1"]?.status]));

  return {
    lastSession,
    attemptedAt: status?.attemptedAt ?? null,
    lastSuccessAt: status?.lastSuccessAt ?? null,
    scanState: status?.state ?? null,
    loggedCount: latest?.loggedCount ?? null,
    missedEntryWindow: latest?.status === "missed_entry_window",
    signals: (journal?.signals ?? []).map(signal => ({
      id: signal.id,
      symbol: signal.symbol,
      signalDate: signal.signalDate,
      support: signal.support,
      stop: signal.stop,
      status: outcomes.get(signal.id) ?? "pending",
    })).sort((a, b) => b.signalDate.localeCompare(a.signalDate) || a.symbol.localeCompare(b.symbol)),
  };
}
