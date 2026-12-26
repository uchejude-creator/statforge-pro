import { NextRequest, NextResponse } from "next/server";
import { getApiBudgetStatus } from "@/lib/api-football";
import { loadPersistedPicksFromSupabase } from "@/lib/daily-pipeline";
import {
  computeAlternativeSinglesKPIs,
  computeTrackerKPIs,
} from "@/lib/settlement";
import { isSupabaseConfigured } from "@/lib/supabase";
import { getWatDateString } from "@/lib/time";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const slateDate = searchParams.get("date") ?? getWatDateString();

  try {
    const [picks, budget] = await Promise.all([
      loadPersistedPicksFromSupabase(60),
      getApiBudgetStatus(slateDate),
    ]);

    const todayPick =
      picks.find((p) => p.slateDate === slateDate) ?? null;
    const kpis = computeTrackerKPIs(picks);
    const alternativeKpis = computeAlternativeSinglesKPIs(picks);

    return NextResponse.json({
      ok: true,
      slateDate,
      supabaseConfigured: isSupabaseConfigured(),
      todayPick,
      history: picks,
      kpis,
      alternativeKpis,
      budget,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to load persisted picks.",
      },
      { status: 500 }
    );
  }
}
