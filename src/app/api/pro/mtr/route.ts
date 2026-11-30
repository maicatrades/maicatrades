import { NextResponse } from "next/server";
import { readMtrResearch } from "@/lib/mtr-research";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  const headers = { "Cache-Control": "private, no-store" };

  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers });
  }

  const research = await readMtrResearch();
  if (!research) {
    return NextResponse.json({ error: "MTR research is unavailable." }, { status: 503, headers });
  }

  return NextResponse.json(research, { headers });
}
