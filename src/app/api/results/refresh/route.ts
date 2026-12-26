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
  computeAlternativeSinglesKPIs,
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

function isAuthorizedCron(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return true;
  }
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

/**
 * Shared score settlement & optional CLV handler used by both:
 * - POST /api/results/refresh (manual "Refresh Score" button on dashboard/results)
 * - GET  /api/results/refresh (nightly 23:00 WAT / 22:00 UTC Vercel Cron auto-settlement)
 * Protects the 100 req/day API-Football quota by only querying pending fixture IDs
 * (0 API calls if everything is already settled).
 */
async function handleRefreshScores(body: { pickId?: string; clvOdds?: number }) {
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
        alternativeKpis: computeAlternativeSinglesKPIs(picks),
        budget: await getApiBudgetStatus(slateDate),
      });
    }

    const picks = await loadPersistedPicksFromSupabase(30);
    const picksWithPendingWork = picks.filter((p) => {
      if (body.pickId && p.id !== body.pickId) return false;
      const hasPendingMain = p.status === "pending" && p.pickType !== "no_pick";
      const hasPendingAlts = (p.alternatives ?? []).some(
        (alt) => alt.legStatus === "pending"
      );
      return hasPendingMain || hasPendingAlts;
    });

    let checkedFixtures = 0;
    const scoreCacheThisRequest = new Map<number, RawFixtureScore | null>();

    const getFinishedScore = async (
      fixtureId: number
    ): Promise<{ homeGoals: number; awayGoals: number } | null> => {
      let raw: RawFixtureScore | null;
      if (scoreCacheThisRequest.has(fixtureId)) {
        raw = scoreCacheThisRequest.get(fixtureId) ?? null;
      } else {
        const scoreRes = await fetchFixtureScore(fixtureId, slateDate);
        checkedFixtures++;
        raw = (
          Array.isArray(scoreRes.data) ? scoreRes.data[0] : null
        ) as RawFixtureScore | null;
        scoreCacheThisRequest.set(fixtureId, raw);
      }

      const statusShort = raw?.fixture?.status?.short;
      const homeGoals = raw?.goals?.home;
      const awayGoals = raw?.goals?.away;
      if (
        (statusShort === "FT" || statusShort === "AET" || statusShort === "PEN") &&
        typeof homeGoals === "number" &&
        typeof awayGoals === "number"
      ) {
        return { homeGoals, awayGoals };
      }
      return null;
    };

    for (const pick of picksWithPendingWork) {
      // 1. Settle Main Pick legs
      if (pick.status === "pending" && pick.pickType !== "no_pick") {
        const updatedLegs = [];

        for (const leg of pick.legs) {
          if (leg.legStatus !== "pending") {
            updatedLegs.push(leg);
            continue;
          }

          const score = await getFinishedScore(leg.fixtureId);
          if (score) {
            const settledLegStatus = settlePickLeg(
              leg.marketCode,
              score.homeGoals,
              score.awayGoals
            );

            if (leg.id) {
              await supabase
                .from("pick_legs")
                .update({
                  leg_status: settledLegStatus,
                  final_home_goals: score.homeGoals,
                  final_away_goals: score.awayGoals,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", leg.id);
            }

            updatedLegs.push({
              ...leg,
              legStatus: settledLegStatus,
              finalHomeGoals: score.homeGoals,
              finalAwayGoals: score.awayGoals,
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

      // 2. Settle Alternative Singles independently & persist back to alternative_picks
      const existingAlts = pick.alternatives ?? [];
      if (existingAlts.some((alt) => alt.legStatus === "pending")) {
        let altChanged = false;
        const updatedAlts = [];

        for (const alt of existingAlts) {
          if (alt.legStatus !== "pending") {
            updatedAlts.push(alt);
            continue;
          }

          const score = await getFinishedScore(alt.fixtureId);
          if (score) {
            altChanged = true;
            const settledAltStatus = settlePickLeg(
              alt.marketCode,
              score.homeGoals,
              score.awayGoals
            );
            updatedAlts.push({
              ...alt,
              legStatus: settledAltStatus,
              finalHomeGoals: score.homeGoals,
              finalAwayGoals: score.awayGoals,
            });
          } else {
            updatedAlts.push(alt);
          }
        }

        if (altChanged && pick.id) {
          await supabase
            .from("daily_picks")
            .update({
              alternative_picks: updatedAlts,
              updated_at: new Date().toISOString(),
            })
            .eq("id", pick.id);
        }
      }
    }

    const refreshedPicks = await loadPersistedPicksFromSupabase(60);
    return NextResponse.json({
      ok: true,
      checkedFixtures,
      history: refreshedPicks,
      kpis: computeTrackerKPIs(refreshedPicks),
      alternativeKpis: computeAlternativeSinglesKPIs(refreshedPicks),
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

export async function POST(request: NextRequest) {
  let body: { pickId?: string; clvOdds?: number } = {};
  try {
    body = (await request.json()) as { pickId?: string; clvOdds?: number };
  } catch {
    body = {};
  }
  return handleRefreshScores(body);
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized cron trigger." },
      { status: 401 }
    );
  }
  return handleRefreshScores({});
}
