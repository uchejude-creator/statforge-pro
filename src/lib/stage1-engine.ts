import {
  ApiPlanRestrictedError,
  ApiRateLimitError,
  fetchDailyFixtures,
  fetchFixtureOdds,
  fetchFixturePredictions,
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
  parsePredictionStats,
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
  mode: "standings" | "predictions";
}

// Tier 1: Top 5 European leagues, UEFA club competitions & major international tournaments
const TIER_1_LEAGUE_IDS = new Set<number>([
  1, // World Cup
  2, // UEFA Champions League
  3, // UEFA Europa League
  4, // Euro Championship
  5, // UEFA Nations League
  6, // Africa Cup of Nations
  9, // Copa America
  39, // Premier League (England)
  61, // Ligue 1 (France)
  78, // Bundesliga (Germany)
  135, // Serie A (Italy)
  140, // La Liga (Spain)
  848, // UEFA Conference League
]);

// Tier 2: High-liquidity domestic & international leagues with reliable odds + team news
const TIER_2_LEAGUE_IDS = new Set<number>([
  40, // Championship (England)
  41, // League One (England)
  42, // League Two (England)
  45, // FA Cup
  48, // EFL Cup
  62, // Ligue 2
  71, // Serie A (Brazil)
  79, // 2. Bundesliga
  88, // Eredivisie (Netherlands)
  94, // Primeira Liga (Portugal)
  103, // Eliteserien (Norway)
  106, // Ekstraklasa (Poland)
  113, // Allsvenskan (Sweden)
  119, // Superliga (Denmark)
  128, // Liga Profesional Argentina
  136, // Serie B (Italy)
  141, // Segunda Division (Spain)
  144, // Jupiler Pro League (Belgium)
  179, // Premiership (Scotland)
  197, // Super League (Greece)
  203, // Super Lig (Turkey)
  207, // Super League (Switzerland)
  218, // Bundesliga (Austria)
  253, // MLS (USA)
  262, // Liga MX (Mexico)
  307, // Pro League (Saudi Arabia)
  345, // Czech First League
]);

const LOW_DATA_LEAGUE_PATTERN =
  /\b(u17|u18|u19|u20|u21|u23|youth|reserve|reserves|amateur|non league|regional|oberliga|tercera|women|femin|ladies|friendly|friendlies)\b/i;

export function getLeaguePriority(
  leagueId: number,
  leagueName: string
): number {
  if (TIER_1_LEAGUE_IDS.has(leagueId)) return 100;
  if (TIER_2_LEAGUE_IDS.has(leagueId)) return 70;
  if (LOW_DATA_LEAGUE_PATTERN.test(leagueName)) return 5;
  return 30;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFinalistFromEvaluation(params: {
  fixture: RawFixture;
  lambdaHome: number;
  lambdaAway: number;
  h2h: H2HSummary;
  quotes: ReturnType<typeof parseFixtureOddsWithVigRemoval>;
  sampleCompleteness: number;
}): Stage1Finalist | null {
  const { fixture, lambdaHome, lambdaAway, h2h, quotes, sampleCompleteness } =
    params;
  const modelProbs = calculateMarketProbabilities(lambdaHome, lambdaAway);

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
      evaluated.decimalOdds <= 2.6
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
        expectedHomeGoals: lambdaHome,
        expectedAwayGoals: lambdaAway,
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

  if (evaluatedLegs.length === 0) return null;

  evaluatedLegs.sort(
    (a, b) =>
      b.modelProb * 60 +
      b.edgePercent * 2 -
      (a.modelProb * 60 + a.edgePercent * 2)
  );

  const topLeg = evaluatedLegs[0];
  return {
    fixtureId: fixture.fixture.id,
    leagueId: fixture.league.id,
    leagueName: fixture.league.name,
    leagueCountry: fixture.league.country,
    kickoffUtc: fixture.fixture.date,
    homeTeam: fixture.teams.home.name,
    awayTeam: fixture.teams.away.name,
    expectedHomeGoals: lambdaHome,
    expectedAwayGoals: lambdaAway,
    h2h,
    legs: evaluatedLegs,
    bestScore: topLeg.modelProb * 60 + topLeg.edgePercent * 2,
  };
}

/**
 * Selects a balanced slate of top upcoming fixtures spread across the highest-priority
 * leagues playing today so top leagues (Premier League, Championship, Premiership,
 * Jupiler Pro League, etc.) are always evaluated ahead of low-coverage non-league fixtures.
 */
function selectBalancedPriorityFixtures(
  upcomingFixtures: RawFixture[],
  maxFixtures: number
): RawFixture[] {
  const byLeague = new Map<
    string,
    { priority: number; fixtures: RawFixture[] }
  >();

  for (const f of upcomingFixtures) {
    const key = `${f.league.id}:${f.league.season}`;
    const existing = byLeague.get(key);
    if (existing) {
      existing.fixtures.push(f);
    } else {
      byLeague.set(key, {
        priority: getLeaguePriority(f.league.id, f.league.name),
        fixtures: [f],
      });
    }
  }

  // Sort leagues by priority desc, then fixture volume desc
  const rankedLeagues = [...byLeague.values()].sort(
    (a, b) => b.priority - a.priority || b.fixtures.length - a.fixtures.length
  );

  // Round-robin across top leagues (favoring Tier 1 with up to 4 per league, Tier 2 with up to 2)
  const selected: RawFixture[] = [];
  const seenFixtures = new Set<number>();

  for (const lg of rankedLeagues) {
    // Sort fixtures chronologically within each league
    lg.fixtures.sort(
      (a, b) =>
        new Date(a.fixture.date).getTime() - new Date(b.fixture.date).getTime()
    );
  }

  // Pass 1: Tier 1 leagues (up to 5 matches)
  for (const lg of rankedLeagues.filter((l) => l.priority >= 100)) {
    for (const f of lg.fixtures.slice(0, 5)) {
      if (selected.length >= maxFixtures) return selected;
      if (!seenFixtures.has(f.fixture.id)) {
        seenFixtures.add(f.fixture.id);
        selected.push(f);
      }
    }
  }

  // Pass 2: Tier 2 leagues (round-robin 2 per league so we cover diverse top leagues)
  const tier2 = rankedLeagues.filter((l) => l.priority >= 70 && l.priority < 100);
  for (let round = 0; round < 2; round++) {
    for (const lg of tier2) {
      const f = lg.fixtures[round];
      if (!f || seenFixtures.has(f.fixture.id)) continue;
      seenFixtures.add(f.fixture.id);
      selected.push(f);
      if (selected.length >= maxFixtures) return selected;
    }
  }

  // Pass 3: Remaining official leagues if slots remain
  const rest = rankedLeagues.filter((l) => l.priority < 70);
  for (let round = 0; round < 2; round++) {
    for (const lg of rest) {
      const f = lg.fixtures[round];
      if (!f || seenFixtures.has(f.fixture.id)) continue;
      seenFixtures.add(f.fixture.id);
      selected.push(f);
      if (selected.length >= maxFixtures) return selected;
    }
  }

  return selected;
}

/**
 * Runs Stage 1 across the full daily slate while strictly honoring the 100 req/day budget:
 * - Fetches daily fixtures (1 cached request/day).
 * - Prioritizes high-coverage top leagues, lower professional leagues, and internationals.
 * - Uses full /standings + /form screening when available (paid plans), and automatically
 *   switches to Free-Plan /predictions + /odds mode (2 calls/fixture, zero wasted quota)
 *   if /standings is season-restricted on the API-Football Free Plan.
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

  if (upcomingFixtures.length === 0) {
    return {
      slateDate,
      fixturesEvaluated: 0,
      finalists: [],
      budget: await getApiBudgetStatus(slateDate),
      fetchedAt: new Date().toISOString(),
      mode: "predictions",
    };
  }

  // Group leagues by priority + fixture volume so top leagues are never cut off
  const leagueCounts = new Map<
    string,
    { leagueId: number; leagueName: string; season: number; count: number; priority: number }
  >();
  for (const f of upcomingFixtures) {
    const key = `${f.league.id}:${f.league.season}`;
    const existing = leagueCounts.get(key);
    if (existing) existing.count++;
    else
      leagueCounts.set(key, {
        leagueId: f.league.id,
        leagueName: f.league.name,
        season: f.league.season,
        count: 1,
        priority: getLeaguePriority(f.league.id, f.league.name),
      });
  }

  const sortedLeagues = [...leagueCounts.values()].sort(
    (a, b) => b.priority - a.priority || b.count - a.count
  );

  // Probe standings on the highest-priority league first.
  // If API-Football Free Plan restricts the current season, immediately switch to
  // Free-Plan /predictions + /odds mode without burning additional requests on /standings.
  let standingsPlanRestricted = false;
  const standingsMap = new Map<
    string,
    {
      avgHomeGoals: number;
      avgAwayGoals: number;
      teams: Map<number, RawStandingTeam>;
    }
  >();

  for (const lg of sortedLeagues.slice(0, 10)) {
    const budget = await getApiBudgetStatus(slateDate);
    if (budget.remaining <= 35) break;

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
    } catch (error) {
      if (error instanceof ApiPlanRestrictedError) {
        standingsPlanRestricted = true;
        break;
      }
      if (error instanceof ApiRateLimitError) {
        break;
      }
      continue;
    }
  }

  // ---- MODE A: Free-Plan /predictions + /odds Mode (2 API calls per fixture) ----
  if (standingsPlanRestricted || standingsMap.size === 0) {
    const priorityFixtures = selectBalancedPriorityFixtures(upcomingFixtures, 10);
    const finalists: Stage1Finalist[] = [];
    let uncachedCallsThisRun = 0;

    for (const fixture of priorityFixtures) {
      const budget = await getApiBudgetStatus(slateDate);
      if (budget.remaining < 10) break;

      // Respect API-Football Free Plan 10 requests/minute rate limit
      if (uncachedCallsThisRun >= 8) {
        await sleep(6500);
      }

      try {
        const predRes = await fetchFixturePredictions(fixture.fixture.id, slateDate);
        if (!predRes.fromCache) uncachedCallsThisRun++;

        const stats = parsePredictionStats(predRes.data);
        if (!stats) continue;

        if (uncachedCallsThisRun >= 8) {
          await sleep(6500);
        }

        const oddsRes = await fetchFixtureOdds(fixture.fixture.id, slateDate);
        if (!oddsRes.fromCache) uncachedCallsThisRun++;

        const quotes = parseFixtureOddsWithVigRemoval(oddsRes.data);
        if (quotes.length === 0) continue;

        let h2hRaw = stats.h2hRaw;
        if (h2hRaw.length === 0) {
          const bAfter = await getApiBudgetStatus(slateDate);
          if (bAfter.remaining >= 10) {
            if (uncachedCallsThisRun >= 8) {
              await sleep(6500);
            }
            const h2hRes = await fetchHeadToHead(
              fixture.teams.home.id,
              fixture.teams.away.id,
              slateDate
            );
            if (!h2hRes.fromCache) uncachedCallsThisRun++;
            h2hRaw = h2hRes.data;
          }
        }

        const h2h = parseLastTwoSeasonsH2H(h2hRaw, fixture.league.season);

        // Standard football home/away scoring normalization constants (1.46 home / 1.16 away)
        const xg = estimateExpectedGoals({
          leagueAvgHomeGoals: 1.46,
          leagueAvgAwayGoals: 1.16,
          homeSeasonScoredPerGame: stats.homeSeasonScoredPerGame,
          homeSeasonConcededPerGame: stats.homeSeasonConcededPerGame,
          awaySeasonScoredPerGame: stats.awaySeasonScoredPerGame,
          awaySeasonConcededPerGame: stats.awaySeasonConcededPerGame,
          homeLast10ScoredPerGame: null,
          homeLast10ConcededPerGame: null,
          awayLast10ScoredPerGame: null,
          awayLast10ConcededPerGame: null,
          homeLast5HomeScoredPerGame: stats.homeLast5ScoredPerGame,
          homeLast5HomeConcededPerGame: stats.homeLast5ConcededPerGame,
          awayLast5AwayScoredPerGame: stats.awayLast5ScoredPerGame,
          awayLast5AwayConcededPerGame: stats.awayLast5ConcededPerGame,
        });

        const sampleCompleteness =
          [
            stats.homePlayed >= 5,
            stats.awayPlayed >= 5,
            stats.homeLast5ScoredPerGame !== null,
            stats.awayLast5ScoredPerGame !== null,
            !h2h.insufficient,
          ].filter(Boolean).length / 5;

        const finalist = buildFinalistFromEvaluation({
          fixture,
          lambdaHome: xg.lambdaHome,
          lambdaAway: xg.lambdaAway,
          h2h,
          quotes,
          sampleCompleteness,
        });

        if (finalist) {
          finalists.push(finalist);
        }
      } catch (error) {
        if (error instanceof ApiRateLimitError) {
          await sleep(12000);
          continue;
        }
        continue;
      }
    }

    finalists.sort((a, b) => b.bestScore - a.bestScore);
    return {
      slateDate,
      fixturesEvaluated: upcomingFixtures.length,
      finalists: finalists.slice(0, maxFinalists),
      budget: await getApiBudgetStatus(slateDate),
      fetchedAt: new Date().toISOString(),
      mode: "predictions",
    };
  }

  // ---- MODE B: Full Standings + Form + H2H + Odds Mode (when /standings is accessible) ----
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
  const finalists: Stage1Finalist[] = [];

  for (const item of topCandidates) {
    const budget = await getApiBudgetStatus(slateDate);
    if (budget.remaining < 4) break;

    const { fixture, homeStanding, awayStanding } = item;

    try {
      const [homeFormRes, awayFormRes, h2hRes, oddsRes] = await Promise.all([
        fetchTeamLastFixtures(fixture.teams.home.id, 10, slateDate).catch(
          () => ({ data: [] as unknown[] })
        ),
        fetchTeamLastFixtures(fixture.teams.away.id, 10, slateDate).catch(
          () => ({ data: [] as unknown[] })
        ),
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

      const sampleCompleteness =
        [
          homeForm.last10Scored !== null,
          awayForm.last10Scored !== null,
          homeForm.last5VenueScored !== null,
          awayForm.last5VenueScored !== null,
          !h2h.insufficient,
        ].filter(Boolean).length / 5;

      const finalist = buildFinalistFromEvaluation({
        fixture,
        lambdaHome: xg.lambdaHome,
        lambdaAway: xg.lambdaAway,
        h2h,
        quotes,
        sampleCompleteness,
      });

      if (finalist) {
        finalists.push(finalist);
      }
    } catch {
      continue;
    }
  }

  finalists.sort((a, b) => b.bestScore - a.bestScore);
  return {
    slateDate,
    fixturesEvaluated: upcomingFixtures.length,
    finalists: finalists.slice(0, maxFinalists),
    budget: await getApiBudgetStatus(slateDate),
    fetchedAt: new Date().toISOString(),
    mode: "standings",
  };
}
