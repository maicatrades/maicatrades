import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import {
  RECENT_TRADE_IDEA_LIMIT,
  summarizeTradeIdeaHistory,
  type StoredTradeIdeaOutcome,
} from "@/lib/trade-idea-history";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET() {
  try {
    const { data, error } = await supabaseAdmin
      .from("trade_ideas_weekly")
      .select("week_key, symbol, direction, status, locked_at, entry_triggered_at, target_hit_at, stopped_out_at, outcome_note")
      .lte("locked_at", new Date().toISOString())
      .order("week_key", { ascending: false })
      .limit(RECENT_TRADE_IDEA_LIMIT);

    if (error) throw error;

    return NextResponse.json({
      success: true,
      ...summarizeTradeIdeaHistory((data ?? []) as StoredTradeIdeaOutcome[]),
    }, { headers });
  } catch (error) {
    console.error("Unable to load recent Trade Ideas:", error);
    return NextResponse.json({
      success: false,
      error: "Trade idea history is temporarily unavailable.",
    }, { status: 503, headers });
  }
}
