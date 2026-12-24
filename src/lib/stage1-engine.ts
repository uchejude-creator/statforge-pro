import {
  fetchDailyFixtures,
  fetchFixtureOdds,
  fetchHeadToHead,
  fetchLeagueStandings,
  fetchTeamLastFixtures,
  getApiBudgetStatus,
} from "@/lib/api-football";
import {
  calculateMarketProbabilities,
  estimateExpectedGoals,
  evaluateMarketCandidate,
  MIN_EDGE_PERCENT,
} from "@/lib/poisson";
import {
  parseFixtureOddsWithVigRemoval,
  parseLastTwoSeasonsH2H,
  parseRecentForm,
  type RawFixture,
  type RawStandingsWrapper,
  type RawStandingTeam,
} from "@/lib/stage1-parsers";
import { getWatDateString } from "@/lib/time";
import type { ApiBudgetStatus, H2HSummary, PickLeg } from "@/types/statforge";

export interface Stage1Finalist {
  fixtureId: number;
  leagueId: number;
  leagueName: string;
  leagueCountry: string;
  kickoffUtc: string;
  homeTeam: string;
  awayTeam: string;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  h2h: H2HSummary;
  legs: PickLeg[];
  bestScore: number;
}

export interface Stage1Result {
  slateDate: string;
  fixturesEvaluated: number;
  finalists: Stage1Finalist[];
  budget: ApiBudgetStatus;
  fetchedAt: string;
}

/**
 * Runs Stage 1 across the full daily slate while strictly honoring the 100 req/day budget:
 * 1. Fetches daily fixtures (1 cached request/day).
 * 2. Fetches cached standings per active league (budget-guarded) to compute baseline xG.
 * 3. Pre-ranks fixtures to the top candidates before spending requests on form, H2H, and odds.
 * 4. Returns the top 3 to 5 Stage 1 finalists for Stage 2 Tavily news verification.
 */
export async function runStage1SlateEvaluation(
  slateDate: string = getWatDateString(),
  maxFinalists: number = 5
): Promise<Stage1Result> {
  const fixturesResp = await fetchDailyFixtures(slateDate);
  const allFixtures = (
    Array.isArray(fixturesResp.data) ? fixturesResp.data : []
  ) as RawFixture[];

  // Keep only upcoming matches (Not Started) and skip friendlies
  const upcomingFixtures = allFixtures.filter((f) => {
    if (f?.fixture?.status?.short !== "NS") return false;
    const leagueName = (f?.league?.name ?? "").toLowerCase();
    if (leagueName.includes("friendly") || leagueName.includes("friendlies")) {
      return false;
    }
    return Boolean(f?.league?.id && f?.teams?.home?.id && f?.teams?.away?.id);
  });

  // Group leagues by fixture volume so standings calls cover the maximum matches per API call
  const leagueCounts = new Map<
    string,
    { leagueId: number; season: number; count: number }
  >();
  for (const f of upcomingFixtures) {
    const key = `${f.league.id}:${f.league.season}`;
    const existing = leagueCounts.get(key);
    if (existing) existing.count++;
    else
      leagueCounts.set(key, {
        leagueId: f.league.id,
        season: f.league.season,
        count: 1,
      });
  }

  const sortedLeagues = [...leagueCounts.values()].sort(
    (a, b) => b.count - a.count
  );

  // Reserve at least 30 daily requests for form + H2H + odds + manual score refreshes
  const standingsMap = new Map<
    string,
    {
      avgHomeGoals: number;
      avgAwayGoals: number;
      teams: Map<number, RawStandingTeam>;
    }
  >();

  for (const lg of sortedLeagues.slice(0, 15)) {
    const budget = await getApiBudgetStatus(slateDate);
    if (budget.remaining <= 30) break;

    try {
      const resp = await fetchLeagueStandings(lg.leagueId, lg.season, slateDate);
      const wrappers = (
        Array.isArray(resp.data) ? resp.data : []
      ) as RawStandingsWrapper[];
      const table = wrappers[0]?.league?.standings?.[0];
      if (!Array.isArray(table) || table.length < 4) continue;

      let totalHomePlayed = 0;
      let totalHomeGoals = 0;
      let totalAwayPlayed = 0;
      let totalAwayGoals = 0;
      const teams = new Map<number, RawStandingTeam>();

      for (const row of table) {
        teams.set(row.team.id, row);
        totalHomePlayed += row.home?.played ?? 0;
        totalHomeGoals += row.home?.goals?.for ?? 0;
        totalAwayPlayed += row.away?.played ?? 0;
        totalAwayGoals += row.away?.goals?.for ?? 0;
      }

      if (totalHomePlayed < 10 || totalAwayPlayed < 10) continue;

      standingsMap.set(`${lg.leagueId}:${lg.season}`, {
        avgHomeGoals: totalHomeGoals / totalHomePlayed,
        avgAwayGoals: totalAwayGoals / totalAwayPlayed,
        teams,
      });
    } catch {
      continue;
    }
  }

  // Coarse Stage 1 screening using league standings (0 extra API calls)
  const screened: Array<{
    fixture: RawFixture;
    leagueAvgHomeGoals: number;
    leagueAvgAwayGoals: number;
    homeStanding: RawStandingTeam;
    awayStanding: RawStandingTeam;
    baselineScore: number;
  }> = [];

  for (const fixture of upcomingFixtures) {
    const leagueData = standingsMap.get(
      `${fixture.league.id}:${fixture.league.season}`
    );
    if (!leagueData) continue;

    const homeStanding = leagueData.teams.get(fixture.teams.home.id);
    const awayStanding = leagueData.teams.get(fixture.teams.away.id);
    if (!homeStanding || !awayStanding) continue;
    if (
      (homeStanding.home?.played ?? 0) < 3 ||
      (awayStanding.away?.played ?? 0) < 3
    ) {
      continue;
    }

    const xg = estimateExpectedGoals({
      leagueAvgHomeGoals: leagueData.avgHomeGoals,
      leagueAvgAwayGoals: leagueData.avgAwayGoals,
      homeSeasonScoredPerGame:
        homeStanding.home.goals.for / homeStanding.home.played,
      homeSeasonConcededPerGame:
        homeStanding.home.goals.against / homeStanding.home.played,
      awaySeasonScoredPerGame:
        awayStanding.away.goals.for / awayStanding.away.played,
      awaySeasonConcededPerGame:
        awayStanding.away.goals.against / awayStanding.away.played,
      homeLast10ScoredPerGame: null,
      homeLast10ConcededPerGame: null,
      awayLast10ScoredPerGame: null,
      awayLast10ConcededPerGame: null,
      homeLast5HomeScoredPerGame: null,
      homeLast5HomeConcededPerGame: null,
      awayLast5AwayScoredPerGame: null,
      awayLast5AwayConcededPerGame: null,
    });

    const probs = calculateMarketProbabilities(xg.lambdaHome, xg.lambdaAway);
    const peakSafety = Math.max(
      probs["1X"],
      probs.X2,
      probs.OVER_1_5,
      probs.UNDER_2_5,
      probs.DNB_HOME,
      probs.DNB_AWAY
    );

    screened.push({
      fixture,
      leagueAvgHomeGoals: leagueData.avgHomeGoals,
      leagueAvgAwayGoals: leagueData.avgAwayGoals,
      homeStanding,
      awayStanding,
      baselineScore: peakSafety,
    });
  }

  screened.sort((a, b) => b.baselineScore - a.baselineScore);
  const topCandidates = screened.slice(0, Math.min(8, screened.length));

  // Deep evaluation (Form + H2H + Odds) ONLY for top candidates to protect 100 req/day quota
  const finalists: Stage1Finalist[] = [];

  for (const item of topCandidates) {
    const budget = await getApiBudgetStatus(slateDate);
    if (budget.remaining < 4) break;

    const { fixture, homeStanding, awayStanding } = item;

    try {
      const [homeFormRes, awayFormRes, h2hRes, oddsRes] = await Promise.all([
        fetchTeamLastFixtures(fixture.teams.home.id, 10, slateDate),
        fetchTeamLastFixtures(fixture.teams.away.id, 10, slateDate),
        fetchHeadToHead(fixture.teams.home.id, fixture.teams.away.id, slateDate),
        fetchFixtureOdds(fixture.fixture.id, slateDate),
      ]);

      const homeForm = parseRecentForm(
        homeFormRes.data,
        fixture.teams.home.id,
        "home"
      );
      const awayForm = parseRecentForm(
        awayFormRes.data,
        fixture.teams.away.id,
        "away"
      );
      const h2h = parseLastTwoSeasonsH2H(h2hRes.data, fixture.league.season);
      const quotes = parseFixtureOddsWithVigRemoval(oddsRes.data);

      if (quotes.length === 0) continue;

      const xg = estimateExpectedGoals({
        leagueAvgHomeGoals: item.leagueAvgHomeGoals,
        leagueAvgAwayGoals: item.leagueAvgAwayGoals,
        homeSeasonScoredPerGame:
          homeStanding.home.goals.for / homeStanding.home.played,
        homeSeasonConcededPerGame:
          homeStanding.home.goals.against / homeStanding.home.played,
        awaySeasonScoredPerGame:
          awayStanding.away.goals.for / awayStanding.away.played,
        awaySeasonConcededPerGame:
          awayStanding.away.goals.against / awayStanding.away.played,
        homeLast10ScoredPerGame: homeForm.last10Scored,
        homeLast10ConcededPerGame: homeForm.last10Conceded,
        awayLast10ScoredPerGame: awayForm.last10Scored,
        awayLast10ConcededPerGame: awayForm.last10Conceded,
        homeLast5HomeScoredPerGame: homeForm.last5VenueScored,
        homeLast5HomeConcededPerGame: homeForm.last5VenueConceded,
        awayLast5AwayScoredPerGame: awayForm.last5VenueScored,
        awayLast5AwayConcededPerGame: awayForm.last5VenueConceded,
      });

      const modelProbs = calculateMarketProbabilities(
        xg.lambdaHome,
        xg.lambdaAway
      );

      const sampleCompleteness =
        [
          homeForm.last10Scored !== null,
          awayForm.last10Scored !== null,
          homeForm.last5VenueScored !== null,
          awayForm.last5VenueScored !== null,
          !h2h.insufficient,
        ].filter(Boolean).length / 5;

      const evaluatedLegs: PickLeg[] = [];
      for (const q of quotes) {
        const evaluated = evaluateMarketCandidate({
          marketCode: q.marketCode,
          decimalOdds: q.decimalOdds,
          fairImpliedProb: q.fairImpliedProb,
          rawModelProb: modelProbs[q.marketCode],
          h2h,
          sampleCompleteness,
        });

        if (
          evaluated.edgePercent >= MIN_EDGE_PERCENT &&
          evaluated.decimalOdds >= 1.15 &&
          evaluated.decimalOdds <= 2.2
        ) {
          evaluatedLegs.push({
            fixtureId: fixture.fixture.id,
            leagueId: fixture.league.id,
            leagueName: fixture.league.name,
            leagueCountry: fixture.league.country,
            kickoffUtc: fixture.fixture.date,
            homeTeam: fixture.teams.home.name,
            awayTeam: fixture.teams.away.name,
            marketCode: evaluated.marketCode,
            marketLabel: evaluated.marketLabel,
            decimalOdds: evaluated.decimalOdds,
            rawImpliedProb: evaluated.rawImpliedProb,
            fairImpliedProb: evaluated.fairImpliedProb,
            modelProb: evaluated.modelProb,
            edgePercent: evaluated.edgePercent,
            confidenceScore: evaluated.confidenceScore,
            expectedHomeGoals: xg.lambdaHome,
            expectedAwayGoals: xg.lambdaAway,
            h2h,
            bttsDowngraded: evaluated.bttsDowngraded,
            newsStatus: "unavailable",
            newsNotes: [],
            legStatus: "pending",
            finalHomeGoals: null,
            finalAwayGoals: null,
          });
        }
      }

      if (evaluatedLegs.length === 0) continue;

      evaluatedLegs.sort(
        (a, b) =>
          b.modelProb * 60 +
          b.edgePercent * 2 -
          (a.modelProb * 60 + a.edgePercent * 2)
      );

      const topLeg = evaluatedLegs[0];
      finalists.push({
        fixtureId: fixture.fixture.id,
        leagueId: fixture.league.id,
        leagueName: fixture.league.name,
        leagueCountry: fixture.league.country,
        kickoffUtc: fixture.fixture.date,
        homeTeam: fixture.teams.home.name,
        awayTeam: fixture.teams.away.name,
        expectedHomeGoals: xg.lambdaHome,
        expectedAwayGoals: xg.lambdaAway,
        h2h,
        legs: evaluatedLegs,
        bestScore: topLeg.modelProb * 60 + topLeg.edgePercent * 2,
      });
    } catch {
      continue;
    }
  }

  finalists.sort((a, b) => b.bestScore - a.bestScore);
  const narrowedFinalists = finalists.slice(0, maxFinalists);
  const finalBudget = await getApiBudgetStatus(slateDate);

  return {
    slateDate,
    fixturesEvaluated: upcomingFixtures.length,
    finalists: narrowedFinalists,
    budget: finalBudget,
    fetchedAt: new Date().toISOString(),
  };
}
