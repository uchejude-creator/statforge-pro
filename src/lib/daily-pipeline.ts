import { selectAlternativePicks, selectOptimalDailyPick } from "@/lib/poisson";
import { runStage1SlateEvaluation, type Stage1Finalist } from "@/lib/stage1-engine";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { searchFixtureTeamNews } from "@/lib/tavily";
import { getWatDateString } from "@/lib/time";
import type {
  ApiBudgetStatus,
  DailyPickCard,
  PickLeg,
  VerifiedNewsNote,
} from "@/types/statforge";

export interface DailyPipelineOutput {
  slateDate: string;
  fixturesEvaluated: number;
  stage1FinalistsCount: number;
  pickCard: DailyPickCard;
  persistedToSupabase: boolean;
  budget: ApiBudgetStatus;
}

/**
 * Persists a DailyPickCard and its PickLegs into Supabase (idempotent per slate_date).
 */
export async function saveDailyPickToSupabase(
  card: DailyPickCard
): Promise<string | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const supabase = getSupabaseAdmin();

  const { data: pickRow, error: pickError } = await supabase
    .from("daily_picks")
    .upsert(
      {
        slate_date: card.slateDate,
        pick_type: card.pickType,
        combined_odds: card.combinedOdds,
        settled_odds: card.settledOdds,
        status: card.status,
        clv_odds: card.clvOdds,
        clv_percent: card.clvPercent,
        summary_note: card.summaryNote,
        alternative_picks: card.alternatives ?? [],
        is_mock: card.isMock,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "slate_date" }
    )
    .select("id")
    .single();

  if (pickError || !pickRow?.id) {
    throw new Error(
      `Failed to persist daily pick: ${pickError?.message ?? "no id returned"}`
    );
  }

  const pickId = pickRow.id as string;

  // Replace legs for this slate date cleanly
  await supabase.from("pick_legs").delete().eq("pick_id", pickId);

  if (card.legs.length > 0) {
    const legRows = card.legs.map((leg) => ({
      pick_id: pickId,
      fixture_id: leg.fixtureId,
      league_id: leg.leagueId,
      league_name: leg.leagueName,
      league_country: leg.leagueCountry,
      kickoff_utc: leg.kickoffUtc,
      home_team: leg.homeTeam,
      away_team: leg.awayTeam,
      market_code: leg.marketCode,
      market_label: leg.marketLabel,
      decimal_odds: leg.decimalOdds,
      raw_implied_prob: leg.rawImpliedProb,
      fair_implied_prob: leg.fairImpliedProb,
      model_prob: leg.modelProb,
      edge_percent: leg.edgePercent,
      confidence_score: leg.confidenceScore,
      expected_home_goals: leg.expectedHomeGoals,
      expected_away_goals: leg.expectedAwayGoals,
      h2h_meetings_count: leg.h2h.meetingsCount,
      h2h_btts_rate: leg.h2h.bttsRate,
      h2h_insufficient: leg.h2h.insufficient,
      h2h_recent_scores: leg.h2h.recentScores,
      btts_downgraded: leg.bttsDowngraded,
      news_status: leg.newsStatus,
      news_notes: leg.newsNotes,
      leg_status: leg.legStatus,
      final_home_goals: leg.finalHomeGoals,
      final_away_goals: leg.finalAwayGoals,
    }));

    const { error: legsError } = await supabase
      .from("pick_legs")
      .insert(legRows);

    if (legsError) {
      throw new Error(`Failed to persist pick legs: ${legsError.message}`);
    }
  }

  return pickId;
}

/**
 * Loads persisted live daily picks + legs from Supabase (newest first).
 */
export async function loadPersistedPicksFromSupabase(
  limit: number = 60
): Promise<DailyPickCard[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const supabase = getSupabaseAdmin();
  const { data: picks, error } = await supabase
    .from("daily_picks")
    .select("*, pick_legs(*)")
    .eq("is_mock", false)
    .order("slate_date", { ascending: false })
    .limit(limit);

  if (error || !Array.isArray(picks)) {
    return [];
  }

  return picks.map((row) => {
    const rawLegs = Array.isArray(row.pick_legs) ? row.pick_legs : [];
    const legs: PickLeg[] = rawLegs.map((l: Record<string, unknown>) => ({
      id: String(l.id),
      fixtureId: Number(l.fixture_id),
      leagueId: Number(l.league_id),
      leagueName: String(l.league_name),
      leagueCountry: String(l.league_country),
      kickoffUtc: String(l.kickoff_utc),
      homeTeam: String(l.home_team),
      awayTeam: String(l.away_team),
      marketCode: l.market_code as PickLeg["marketCode"],
      marketLabel: String(l.market_label),
      decimalOdds: Number(l.decimal_odds),
      rawImpliedProb: Number(l.raw_implied_prob),
      fairImpliedProb: Number(l.fair_implied_prob),
      modelProb: Number(l.model_prob),
      edgePercent: Number(l.edge_percent),
      confidenceScore: Number(l.confidence_score),
      expectedHomeGoals: Number(l.expected_home_goals),
      expectedAwayGoals: Number(l.expected_away_goals),
      h2h: {
        meetingsCount: Number(l.h2h_meetings_count ?? 0),
        bttsCount: 0,
        bttsRate:
          l.h2h_btts_rate !== null && l.h2h_btts_rate !== undefined
            ? Number(l.h2h_btts_rate)
            : null,
        insufficient: Boolean(l.h2h_insufficient),
        recentScores: Array.isArray(l.h2h_recent_scores)
          ? (l.h2h_recent_scores as PickLeg["h2h"]["recentScores"])
          : [],
      },
      bttsDowngraded: Boolean(l.btts_downgraded),
      newsStatus: l.news_status as PickLeg["newsStatus"],
      newsNotes: Array.isArray(l.news_notes)
        ? (l.news_notes as VerifiedNewsNote[])
        : [],
      legStatus: l.leg_status as PickLeg["legStatus"],
      finalHomeGoals:
        l.final_home_goals !== null && l.final_home_goals !== undefined
          ? Number(l.final_home_goals)
          : null,
      finalAwayGoals:
        l.final_away_goals !== null && l.final_away_goals !== undefined
          ? Number(l.final_away_goals)
          : null,
    }));

    return {
      id: String(row.id),
      slateDate: String(row.slate_date),
      pickType: row.pick_type as DailyPickCard["pickType"],
      legs,
      combinedOdds:
        row.combined_odds !== null && row.combined_odds !== undefined
          ? Number(row.combined_odds)
          : null,
      settledOdds:
        row.settled_odds !== null && row.settled_odds !== undefined
          ? Number(row.settled_odds)
          : null,
      status: row.status as DailyPickCard["status"],
      clvOdds:
        row.clv_odds !== null && row.clv_odds !== undefined
          ? Number(row.clv_odds)
          : null,
      clvPercent:
        row.clv_percent !== null && row.clv_percent !== undefined
          ? Number(row.clv_percent)
          : null,
      summaryNote: row.summary_note ? String(row.summary_note) : null,
      alternatives: Array.isArray(row.alternative_picks)
        ? (row.alternative_picks as PickLeg[])
        : [],
      isMock: Boolean(row.is_mock),
      generatedAt: String(row.updated_at ?? row.created_at),
    };
  });
}

/**
 * Full Two-Stage Daily Pipeline:
 * Stage 1 -> Narrow slate to top 3–5 finalists using cached API-Football + Poisson math.
 * Stage 2 -> Run Tavily news verification ONLY on those 3–5 finalists.
 * Final Selection -> Choose safest 1 single or 2-leg combo in [1.50, 2.20] (or "No pick today.")
 * Persistence -> Save to Supabase.
 */
export async function runFullDailyPipeline(
  slateDate: string = getWatDateString()
): Promise<DailyPipelineOutput> {
  // Stage 1: Pull top 7 finalists (0 extra API-Football quota).
  // Top 5 feed the Main Daily Pick unchanged; finalists 6–7 expand the pool for Alternative Singles.
  const MAIN_PICK_FINALIST_LIMIT = 5;
  const stage1 = await runStage1SlateEvaluation(slateDate, 7);

  // Stage 2: Run Tavily research on Stage 1 finalists
  const enrichedMainCandidates: PickLeg[] = [];
  const enrichedAllCandidates: PickLeg[] = [];

  const enrichedGroups = await Promise.all(
    stage1.finalists.map(async (finalist: Stage1Finalist, idx: number) => {
      const news = await searchFixtureTeamNews({
        homeTeam: finalist.homeTeam,
        awayTeam: finalist.awayTeam,
        leagueName: finalist.leagueName,
        slateDate,
      });

      const legs: PickLeg[] = finalist.legs.map((leg) => {
        // Apply confidence penalty for flagged 2-day turnarounds
        const adjustedConfidence = news.hasTwoDayTurnaround
          ? Math.max(10, leg.confidenceScore - 10)
          : leg.confidenceScore;

        return {
          ...leg,
          confidenceScore: adjustedConfidence,
          newsStatus: news.status,
          newsNotes: news.notes,
        };
      });

      return { idx, legs };
    })
  );

  for (const group of enrichedGroups) {
    enrichedAllCandidates.push(...group.legs);
    if (group.idx < MAIN_PICK_FINALIST_LIMIT) {
      enrichedMainCandidates.push(...group.legs);
    }
  }

  // Final Main Daily Pick selection (strictly uses top 5 finalists — untouched logic)
  const pickCard = selectOptimalDailyPick({
    slateDate,
    candidates: enrichedMainCandidates,
    isMock: false,
  });

  // Secondary alternative verified picks from other fixtures across all 7 finalists (strict quality gate)
  pickCard.alternatives = selectAlternativePicks({
    candidates: enrichedAllCandidates,
    mainPickLegs: pickCard.legs,
    maxAlternatives: 4,
  });

  let persistedToSupabase = false;
  if (isSupabaseConfigured()) {
    const id = await saveDailyPickToSupabase(pickCard);
    if (id) {
      pickCard.id = id;
      persistedToSupabase = true;
    }
  }

  return {
    slateDate,
    fixturesEvaluated: stage1.fixturesEvaluated,
    stage1FinalistsCount: stage1.finalists.length,
    pickCard,
    persistedToSupabase,
    budget: stage1.budget,
  };
}
