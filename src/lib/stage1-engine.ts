import {
  ApiPlanRestrictedError,
  ApiRateLimitError,
  fetchDailyFixtures,
  fetchDailyOddsPage,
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
  hasLowScoringH2H,
  isDoubleChanceMarket,
  MIN_EDGE_PERCENT,
  passesRecentScoringFormGuard,
  type RecentScoringFormInput,
} from "@/lib/poisson";
import {
  parseFixtureOddsWithVigRemoval,
  parseLastTwoSeasonsH2H,
  parsePredictionStats,
  parseRecentForm,
  type ParsedMarketQuote,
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
  mode: "global_odds_predictions" | "standings";
}

interface RawDailyOddsItem {
  fixture?: { id?: number };
  bookmakers?: unknown[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFinalistFromEvaluation(params: {
  fixture: RawFixture;
  lambdaHome: number;
  lambdaAway: number;
  h2h: H2HSummary;
  quotes: ParsedMarketQuote[];
  sampleCompleteness: number;
  recentForm?: RecentScoringFormInput;
}): Stage1Finalist | null {
  const {
    fixture,
    lambdaHome,
    lambdaAway,
    h2h,
    quotes,
    sampleCompleteness,
    recentForm,
  } = params;
  const modelProbs = calculateMarketProbabilities(lambdaHome, lambdaAway);

  const evaluatedLegs: PickLeg[] = [];
  for (const q of quotes) {
    // Double Chance (1X/X2) disabled per user precision preference
    if (isDoubleChanceMarket(q.marketCode)) continue;

    // Block Over 1.5 / Over 2.5 when recent H2H averages <= 1.5 goals
    if (
      (q.marketCode === "OVER_1_5" || q.marketCode === "OVER_2_5") &&
      hasLowScoringH2H(h2h)
    ) {
      continue;
    }

    // Block Over 1.5 / Over 2.5 / BTTS when multi-match recent scoring form is cold
    if (!passesRecentScoringFormGuard(q.marketCode, recentForm)) {
      continue;
    }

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
      evaluated.decimalOdds >= 1.2 &&
      evaluated.decimalOdds <= 3.0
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

  // Cap edge weight at 14% so noisy lower-league edge spikes don't outrank cleaner fixtures
  const rankLeg = (leg: PickLeg) =>
    leg.modelProb * 55 +
    Math.min(14, leg.edgePercent) * 2.0 +
    leg.confidenceScore * 0.25;

  evaluatedLegs.sort((a, b) => rankLeg(b) - rankLeg(a));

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
    bestScore: rankLeg(topLeg),
  };
}

const OUTCOME_MARKETS = new Set([
  "DNB_HOME",
  "DNB_AWAY",
  "AH_0_HOME",
  "AH_0_AWAY",
  "AH_MINUS_0_5_HOME",
  "AH_MINUS_0_5_AWAY",
]);

/**
 * Scores a fixture separately for outcome markets (DNB, AH 0/-0.5)
 * and goals markets (Over/Under 1.5, Over/Under 2.5, BTTS) — 100% league-agnostic —
 * while ignoring disabled Double Chance (1X/X2) quotes.
 */
function scoreFixtureByMarketProbability(quotes: ParsedMarketQuote[]): {
  outcomeScore: number;
  goalsScore: number;
} {
  let outcomeScore = 0;
  let goalsScore = 0;

  for (const q of quotes) {
    if (isDoubleChanceMarket(q.marketCode)) continue;
    if (q.decimalOdds < 1.25 || q.decimalOdds > 3.0) continue;
    const sweetSpotBonus =
      q.decimalOdds >= 1.38 && q.decimalOdds <= 2.4 ? 0.05 : 0;
    const score = q.fairImpliedProb + sweetSpotBonus;

    if (OUTCOME_MARKETS.has(q.marketCode)) {
      if (score > outcomeScore) outcomeScore = score;
    } else {
      if (score > goalsScore) goalsScore = score;
    }
  }

  return { outcomeScore, goalsScore };
}

/**
 * Runs Stage 1 across the FULL global daily slate with ZERO league bias:
 * 1. Fetches all daily fixtures worldwide (1 cached request/day).
 * 2. Fetches paginated global Bet365 pre-match odds across ALL leagues worldwide
 *    (just 2–5 API calls total) and ranks EVERY upcoming match purely by
 *    high market probability & playable odds — regardless of league.
 * 3. Deep-evaluates the top 10 highest-probability matches worldwide using
 *    /predictions (1 call/match, returning 2026 home/away goal averages, last-5 form,
 *    and H2H) + calibrated Poisson xG + vig removal + H2H BTTS downgrade.
 * 4. Returns the top 5 finalists worldwide for Stage 2 Tavily news verification.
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
      mode: "global_odds_predictions",
    };
  }

  const fixtureById = new Map<number, RawFixture>();
  for (const f of upcomingFixtures) {
    fixtureById.set(f.fixture.id, f);
  }

  // ---- Step 1: Pull GLOBAL daily pre-match odds across ALL leagues (Bet365 = 8) ----
  // This evaluates every priced match in the world without favoring any league.
  const oddsByFixture = new Map<number, ParsedMarketQuote[]>();
  let uncachedCallsThisRun = fixturesResp.fromCache ? 0 : 1;
  let globalOddsAvailable = false;

  const MAX_ODDS_PAGES = 6;
  for (let page = 1; page <= MAX_ODDS_PAGES; page++) {
    const budget = await getApiBudgetStatus(slateDate);
    if (budget.remaining < 18) break;

    if (uncachedCallsThisRun >= 8) {
      await sleep(6500);
    }

    try {
      const pageResp = await fetchDailyOddsPage(slateDate, page, 8);
      if (!pageResp.fromCache) uncachedCallsThisRun++;

      const items = (
        Array.isArray(pageResp.data) ? pageResp.data : []
      ) as RawDailyOddsItem[];

      if (items.length > 0) {
        globalOddsAvailable = true;
      }

      for (const item of items) {
        const fid = item?.fixture?.id;
        if (typeof fid !== "number" || !fixtureById.has(fid)) continue;
        const parsed = parseFixtureOddsWithVigRemoval([item]);
        if (parsed.length > 0) {
          oddsByFixture.set(fid, parsed);
        }
      }

      if (items.length === 0) break;
      if (!pageResp.fromCache && page >= (pageResp.paging?.total ?? 1)) break;
    } catch (error) {
      if (error instanceof ApiPlanRestrictedError) {
        break;
      }
      if (error instanceof ApiRateLimitError) {
        await sleep(8000);
        break;
      }
      break;
    }
  }

  // ---- Step 2A: Global Odds -> Pure Probability Ranking Across ALL Markets (Zero League Bias!) ----
  if (globalOddsAvailable && oddsByFixture.size > 0) {
    const outcomeRanked: Array<{
      fixture: RawFixture;
      quotes: ParsedMarketQuote[];
      score: number;
    }> = [];
    const goalsRanked: Array<{
      fixture: RawFixture;
      quotes: ParsedMarketQuote[];
      score: number;
    }> = [];

    for (const [fid, quotes] of oddsByFixture.entries()) {
      const fixture = fixtureById.get(fid);
      if (!fixture) continue;
      const { outcomeScore, goalsScore } = scoreFixtureByMarketProbability(quotes);
      if (outcomeScore > 0) {
        outcomeRanked.push({ fixture, quotes, score: outcomeScore });
      }
      if (goalsScore > 0) {
        goalsRanked.push({ fixture, quotes, score: goalsScore });
      }
    }

    outcomeRanked.sort((a, b) => b.score - a.score);
    goalsRanked.sort((a, b) => b.score - a.score);

    // Interleave top global outcome-market candidates (1X/X2/DNB/AH) and top global
    // goals-market candidates (O1.5/U2.5) so every allowed market type gets evaluated fairly!
    const topGlobalCandidates: Array<{
      fixture: RawFixture;
      quotes: ParsedMarketQuote[];
    }> = [];
    const seenIds = new Set<number>();
    const maxCandidates = 12;

    for (let i = 0; i < Math.max(outcomeRanked.length, goalsRanked.length); i++) {
      const outItem = outcomeRanked[i];
      if (outItem && !seenIds.has(outItem.fixture.fixture.id)) {
        seenIds.add(outItem.fixture.fixture.id);
        topGlobalCandidates.push({ fixture: outItem.fixture, quotes: outItem.quotes });
        if (topGlobalCandidates.length >= maxCandidates) break;
      }
      const goalItem = goalsRanked[i];
      if (goalItem && !seenIds.has(goalItem.fixture.fixture.id)) {
        seenIds.add(goalItem.fixture.fixture.id);
        topGlobalCandidates.push({ fixture: goalItem.fixture, quotes: goalItem.quotes });
        if (topGlobalCandidates.length >= maxCandidates) break;
      }
    }

    const finalists: Stage1Finalist[] = [];

    for (const candidate of topGlobalCandidates) {
      const budget = await getApiBudgetStatus(slateDate);
      if (budget.remaining < 10) break;

      // Respect API-Football Free Plan 10 req/min limit
      if (uncachedCallsThisRun >= 8) {
        await sleep(6500);
      }

      const { fixture, quotes } = candidate;

      try {
        const predRes = await fetchFixturePredictions(fixture.fixture.id, slateDate);
        if (!predRes.fromCache) uncachedCallsThisRun++;

        const stats = parsePredictionStats(predRes.data);
        if (!stats) continue;

        let h2hRaw = stats.h2hRaw;
        if (h2hRaw.length === 0) {
          const bAfter = await getApiBudgetStatus(slateDate);
          if (bAfter.remaining >= 12) {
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
          recentForm: {
            homeLast5ScoredPerGame: stats.homeLast5ScoredPerGame,
            awayLast5ScoredPerGame: stats.awayLast5ScoredPerGame,
            homeSeasonScoredPerGame: stats.homeSeasonScoredPerGame,
            awaySeasonScoredPerGame: stats.awaySeasonScoredPerGame,
          },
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
      mode: "global_odds_predictions",
    };
  }

  // ---- Step 2B: Fallback to Standings-based screening (if /odds?date is unavailable) ----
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
      if (error instanceof ApiPlanRestrictedError || error instanceof ApiRateLimitError) {
        break;
      }
      continue;
    }
  }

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
        recentForm: {
          homeLast5ScoredPerGame: homeForm.last5VenueScored,
          awayLast5ScoredPerGame: awayForm.last5VenueScored,
          homeSeasonScoredPerGame:
            homeStanding.home.goals.for / homeStanding.home.played,
          awaySeasonScoredPerGame:
            awayStanding.away.goals.for / awayStanding.away.played,
        },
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
