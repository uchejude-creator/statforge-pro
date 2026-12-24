import { NextRequest, NextResponse } from "next/server";
import {
  ApiBudgetExceededError,
  ApiFootballConfigError,
  fetchFixtureScore,
  getApiBudgetStatus,
} from "@/lib/api-football";
import { loadPersistedPicksFromSupabase } from "@/lib/daily-pipeline";
import {
  calculateClvPercent,
  computeTrackerKPIs,
  settleDailyPick,
  settlePickLeg,
} from "@/lib/settlement";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { getWatDateString } from "@/lib/time";

interface RawFixtureScore {
  fixture?: {
    id: number;
    status?: { short?: string };
  };
  goals?: {
    home: number | null;
    away: number | null;
  };
}

/**
 * Manual "Refresh Score" & optional CLV recorder.
 * Protects the 100 req/day API-Football quota by only querying pending fixture IDs on demand.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        code: "SUPABASE_UNCONFIGURED",
        error: "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
      },
      { status: 503 }
    );
  }

  let body: { pickId?: string; clvOdds?: number } = {};
  try {
    body = (await request.json()) as { pickId?: string; clvOdds?: number };
  } catch {
    body = {};
  }

  const slateDate = getWatDateString();
  const supabase = getSupabaseAdmin();

  try {
    // Optional: Record closing odds for CLV tracking without consuming API-Football quota
    if (body.pickId && typeof body.clvOdds === "number" && body.clvOdds > 1.01) {
      const { data: targetPick } = await supabase
        .from("daily_picks")
        .select("id, combined_odds")
        .eq("id", body.pickId)
        .maybeSingle();

      if (targetPick?.combined_odds) {
        const clvPercent = calculateClvPercent(
          Number(targetPick.combined_odds),
          body.clvOdds
        );
        await supabase
          .from("daily_picks")
          .update({
            clv_odds: body.clvOdds,
            clv_percent: clvPercent,
            updated_at: new Date().toISOString(),
          })
          .eq("id", body.pickId);
      }

      const picks = await loadPersistedPicksFromSupabase(60);
      return NextResponse.json({
        ok: true,
        checkedFixtures: 0,
        history: picks,
        kpis: computeTrackerKPIs(picks),
        budget: await getApiBudgetStatus(slateDate),
      });
    }

    const picks = await loadPersistedPicksFromSupabase(30);
    const pendingPicks = picks.filter(
      (p) =>
        p.status === "pending" &&
        p.pickType !== "no_pick" &&
        (!body.pickId || p.id === body.pickId)
    );

    let checkedFixtures = 0;

    for (const pick of pendingPicks) {
      const updatedLegs = [];

      for (const leg of pick.legs) {
        if (leg.legStatus !== "pending") {
          updatedLegs.push(leg);
          continue;
        }

        const scoreRes = await fetchFixtureScore(leg.fixtureId, slateDate);
        checkedFixtures++;
        const raw = (
          Array.isArray(scoreRes.data) ? scoreRes.data[0] : null
        ) as RawFixtureScore | null;

        const statusShort = raw?.fixture?.status?.short;
        const homeGoals = raw?.goals?.home;
        const awayGoals = raw?.goals?.away;

        if (
          (statusShort === "FT" || statusShort === "AET" || statusShort === "PEN") &&
          typeof homeGoals === "number" &&
          typeof awayGoals === "number"
        ) {
          const settledLegStatus = settlePickLeg(
            leg.marketCode,
            homeGoals,
            awayGoals
          );

          if (leg.id) {
            await supabase
              .from("pick_legs")
              .update({
                leg_status: settledLegStatus,
                final_home_goals: homeGoals,
                final_away_goals: awayGoals,
                updated_at: new Date().toISOString(),
              })
              .eq("id", leg.id);
          }

          updatedLegs.push({
            ...leg,
            legStatus: settledLegStatus,
            finalHomeGoals: homeGoals,
            finalAwayGoals: awayGoals,
          });
        } else {
          updatedLegs.push(leg);
        }
      }

      const settledPick = settleDailyPick(updatedLegs);
      if (pick.id) {
        await supabase
          .from("daily_picks")
          .update({
            status: settledPick.status,
            settled_odds: settledPick.settledOdds,
            updated_at: new Date().toISOString(),
          })
          .eq("id", pick.id);
      }
    }

    const refreshedPicks = await loadPersistedPicksFromSupabase(60);
    return NextResponse.json({
      ok: true,
      checkedFixtures,
      history: refreshedPicks,
      kpis: computeTrackerKPIs(refreshedPicks),
      budget: await getApiBudgetStatus(slateDate),
    });
  } catch (error) {
    if (error instanceof ApiBudgetExceededError) {
      return NextResponse.json(
        { ok: false, code: "BUDGET_EXCEEDED", error: error.message },
        { status: 429 }
      );
    }
    if (error instanceof ApiFootballConfigError) {
      return NextResponse.json(
        { ok: false, code: "MISSING_CONFIG", error: error.message },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to refresh match scores.",
      },
      { status: 500 }
    );
  }
}
