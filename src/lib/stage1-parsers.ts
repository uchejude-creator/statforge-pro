import {
  isDoubleChanceMarket,
  isTopLiquidLeague,
  removeVigDoubleChance,
  removeVigMutuallyExclusive,
} from "./poisson.ts";
import type { H2HSummary, MarketCode } from "../types/statforge";

export interface RawFixture {
  fixture: {
    id: number;
    date: string;
    status: { short: string };
  };
  league: {
    id: number;
    name: string;
    country: string;
    season: number;
    type?: string;
  };
  teams: {
    home: { id: number; name: string };
    away: { id: number; name: string };
  };
  goals: {
    home: number | null;
    away: number | null;
  };
}

export interface RawStandingTeam {
  team: { id: number; name: string };
  all: { played: number; goals: { for: number; against: number } };
  home: { played: number; goals: { for: number; against: number } };
  away: { played: number; goals: { for: number; against: number } };
}

export interface RawStandingsWrapper {
  league?: {
    id: number;
    season: number;
    standings?: RawStandingTeam[][];
  };
}

interface RawOddValue {
  value: string | number;
  odd: string;
}

interface RawBet {
  id: number;
  name: string;
  values: RawOddValue[];
}

interface RawOddsWrapper {
  bookmakers?: Array<{
    id: number;
    name: string;
    bets: RawBet[];
  }>;
}

export interface ParsedMarketQuote {
  marketCode: MarketCode;
  decimalOdds: number;
  fairImpliedProb: number;
}

export interface ParsedPredictionTeamStats {
  homePlayed: number;
  awayPlayed: number;
  homeSeasonScoredPerGame: number;
  homeSeasonConcededPerGame: number;
  awaySeasonScoredPerGame: number;
  awaySeasonConcededPerGame: number;
  homeLast5ScoredPerGame: number | null;
  homeLast5ConcededPerGame: number | null;
  awayLast5ScoredPerGame: number | null;
  awayLast5ConcededPerGame: number | null;
  h2hRaw: unknown[];
}

interface RawPredictionTeam {
  last_5?: {
    goals?: {
      for?: { average?: string | number };
      against?: { average?: string | number };
    };
  };
  league?: {
    fixtures?: {
      played?: { home?: number; away?: number; total?: number };
    };
    goals?: {
      for?: { average?: { home?: string | number; away?: string | number; total?: string | number } };
      against?: { average?: { home?: string | number; away?: string | number; total?: string | number } };
    };
  };
}

interface RawPredictionWrapper {
  teams?: {
    home?: RawPredictionTeam;
    away?: RawPredictionTeam;
  };
  h2h?: unknown[];
}

function parsePositiveFloat(val: string | number | undefined): number | null {
  if (val === undefined || val === null) return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Extracts verified current-season home/away goal averages, last-5 form, and H2H
 * from an API-Football /predictions response (1 single call per fixture).
 */
export function parsePredictionStats(
  rawPredictions: unknown[]
): ParsedPredictionTeamStats | null {
  const list = Array.isArray(rawPredictions)
    ? (rawPredictions as RawPredictionWrapper[])
    : [];
  const item = list[0];
  const home = item?.teams?.home;
  const away = item?.teams?.away;
  if (!home || !away) return null;

  const homeVenuePlayed = Number(home.league?.fixtures?.played?.home ?? 0);
  const homeTotalPlayed = Number(home.league?.fixtures?.played?.total ?? 0);
  const awayVenuePlayed = Number(away.league?.fixtures?.played?.away ?? 0);
  const awayTotalPlayed = Number(away.league?.fixtures?.played?.total ?? 0);

  if (homeTotalPlayed < 3 || awayTotalPlayed < 3) {
    return null;
  }

  const homeSeasonScored =
    (homeVenuePlayed >= 3
      ? parsePositiveFloat(home.league?.goals?.for?.average?.home)
      : null) ?? parsePositiveFloat(home.league?.goals?.for?.average?.total);
  const homeSeasonConceded =
    (homeVenuePlayed >= 3
      ? parsePositiveFloat(home.league?.goals?.against?.average?.home)
      : null) ?? parsePositiveFloat(home.league?.goals?.against?.average?.total);

  const awaySeasonScored =
    (awayVenuePlayed >= 3
      ? parsePositiveFloat(away.league?.goals?.for?.average?.away)
      : null) ?? parsePositiveFloat(away.league?.goals?.for?.average?.total);
  const awaySeasonConceded =
    (awayVenuePlayed >= 3
      ? parsePositiveFloat(away.league?.goals?.against?.average?.away)
      : null) ?? parsePositiveFloat(away.league?.goals?.against?.average?.total);

  if (
    homeSeasonScored === null ||
    homeSeasonConceded === null ||
    awaySeasonScored === null ||
    awaySeasonConceded === null
  ) {
    return null;
  }

  return {
    homePlayed: homeVenuePlayed || homeTotalPlayed,
    awayPlayed: awayVenuePlayed || awayTotalPlayed,
    homeSeasonScoredPerGame: homeSeasonScored,
    homeSeasonConcededPerGame: homeSeasonConceded,
    awaySeasonScoredPerGame: awaySeasonScored,
    awaySeasonConcededPerGame: awaySeasonConceded,
    homeLast5ScoredPerGame: parsePositiveFloat(home.last_5?.goals?.for?.average),
    homeLast5ConcededPerGame: parsePositiveFloat(
      home.last_5?.goals?.against?.average
    ),
    awayLast5ScoredPerGame: parsePositiveFloat(away.last_5?.goals?.for?.average),
    awayLast5ConcededPerGame: parsePositiveFloat(
      away.last_5?.goals?.against?.average
    ),
    h2hRaw: Array.isArray(item?.h2h) ? item.h2h : [],
  };
}

/**
 * Parses H2H strictly from the last 2 seasons (excluding friendlies).
 * Sets insufficient=true if fewer than 2 qualifying meetings exist.
 * Never pads with older seasons or friendlies.
 */
export function parseLastTwoSeasonsH2H(
  rawH2H: unknown[],
  currentSeason: number
): H2HSummary {
  const allowedSeasons = new Set([currentSeason, currentSeason - 1]);
  const fixtures = (Array.isArray(rawH2H) ? rawH2H : []) as RawFixture[];

  const validMeetings = fixtures.filter((item) => {
    const status = item?.fixture?.status?.short;
    if (status !== "FT" && status !== "AET" && status !== "PEN") return false;

    const leagueName = (item?.league?.name ?? "").toLowerCase();
    if (leagueName.includes("friendly") || leagueName.includes("friendlies")) {
      return false;
    }

    const season = item?.league?.season;
    if (!allowedSeasons.has(season)) return false;

    return (
      typeof item?.goals?.home === "number" &&
      typeof item?.goals?.away === "number"
    );
  });

  validMeetings.sort(
    (a, b) =>
      new Date(b.fixture.date).getTime() - new Date(a.fixture.date).getTime()
  );

  const meetingsCount = validMeetings.length;
  const insufficient = meetingsCount < 2;

  const recentScores = validMeetings.slice(0, 6).map((m) => ({
    date: m.fixture.date.slice(0, 10),
    homeTeam: m.teams.home.name,
    awayTeam: m.teams.away.name,
    homeGoals: m.goals.home as number,
    awayGoals: m.goals.away as number,
    season: m.league.season,
  }));

  if (insufficient) {
    return {
      meetingsCount,
      bttsCount: 0,
      bttsRate: null,
      insufficient: true,
      recentScores,
    };
  }

  const bttsCount = validMeetings.filter(
    (m) => (m.goals.home as number) > 0 && (m.goals.away as number) > 0
  ).length;

  return {
    meetingsCount,
    bttsCount,
    bttsRate: Number(((bttsCount / meetingsCount) * 100).toFixed(1)),
    insufficient: false,
    recentScores,
  };
}

/**
 * Extracts per-game goal rates from a team's last 10 overall & last 5 home/away matches.
 */
export function parseRecentForm(
  rawFixtures: unknown[],
  teamId: number,
  venue: "home" | "away"
): {
  last10Scored: number | null;
  last10Conceded: number | null;
  last5VenueScored: number | null;
  last5VenueConceded: number | null;
} {
  const fixtures = ((Array.isArray(rawFixtures) ? rawFixtures : []) as RawFixture[])
    .filter(
      (f) =>
        typeof f?.goals?.home === "number" && typeof f?.goals?.away === "number"
    )
    .sort(
      (a, b) =>
        new Date(b.fixture.date).getTime() - new Date(a.fixture.date).getTime()
    );

  const last10 = fixtures.slice(0, 10);
  let last10Scored: number | null = null;
  let last10Conceded: number | null = null;

  if (last10.length >= 3) {
    let gf = 0;
    let ga = 0;
    for (const f of last10) {
      const isHome = f.teams.home.id === teamId;
      gf += isHome ? (f.goals.home as number) : (f.goals.away as number);
      ga += isHome ? (f.goals.away as number) : (f.goals.home as number);
    }
    last10Scored = gf / last10.length;
    last10Conceded = ga / last10.length;
  }

  const venueMatches = fixtures
    .filter((f) =>
      venue === "home"
        ? f.teams.home.id === teamId
        : f.teams.away.id === teamId
    )
    .slice(0, 5);

  let last5VenueScored: number | null = null;
  let last5VenueConceded: number | null = null;

  if (venueMatches.length >= 2) {
    let gf = 0;
    let ga = 0;
    for (const f of venueMatches) {
      gf += venue === "home" ? (f.goals.home as number) : (f.goals.away as number);
      ga += venue === "home" ? (f.goals.away as number) : (f.goals.home as number);
    }
    last5VenueScored = gf / venueMatches.length;
    last5VenueConceded = ga / venueMatches.length;
  }

  return {
    last10Scored,
    last10Conceded,
    last5VenueScored,
    last5VenueConceded,
  };
}

/**
 * Extracts quotes + vig-removed fair probabilities for all allowed markets
 * from an API-Football /odds payload (median odds & average fair prob across bookmakers).
 */
export function parseFixtureOddsWithVigRemoval(
  rawOdds: unknown[]
): ParsedMarketQuote[] {
  const wrappers = (Array.isArray(rawOdds) ? rawOdds : []) as RawOddsWrapper[];
  const bookmakers = wrappers.flatMap((w) => w?.bookmakers ?? []);
  if (bookmakers.length === 0) return [];

  const bucket = new Map<
    MarketCode,
    Array<{ odd: number; fairProb: number }>
  >();

  const pushQuote = (code: MarketCode, odd: number, fairProb: number) => {
    if (!Number.isFinite(odd) || odd <= 1.05 || odd > 10) return;
    if (!Number.isFinite(fairProb) || fairProb <= 0 || fairProb >= 1) return;
    const list = bucket.get(code) ?? [];
    list.push({ odd, fairProb });
    bucket.set(code, list);
  };

  for (const bm of bookmakers) {
    for (const bet of bm.bets ?? []) {
      const name = (bet.name ?? "").toLowerCase();
      const valMap = new Map<string, number>();
      for (const v of bet.values ?? []) {
        const parsed = Number(v.odd);
        if (Number.isFinite(parsed) && parsed > 1.01) {
          valMap.set(String(v.value).trim().toLowerCase(), parsed);
        }
      }

      // Match Winner (1X2): Straight Home Win / Away Win (equivalent to AH -0.5)
      if (bet.id === 1 || name === "match winner") {
        const oHome = valMap.get("home");
        const oDraw = valMap.get("draw");
        const oAway = valMap.get("away");
        if (oHome && oDraw && oAway) {
          const [fH, , fA] = removeVigMutuallyExclusive([oHome, oDraw, oAway]);
          pushQuote("AH_MINUS_0_5_HOME", oHome, fH);
          pushQuote("AH_MINUS_0_5_AWAY", oAway, fA);
        }
      }

      if (bet.id === 12 || name === "double chance") {
        const o1X = valMap.get("home/draw");
        const o12 = valMap.get("home/away");
        const oX2 = valMap.get("draw/away");
        if (o1X && o12 && oX2) {
          const { fair1X, fairX2 } = removeVigDoubleChance(o1X, o12, oX2);
          pushQuote("1X", o1X, fair1X);
          pushQuote("X2", oX2, fairX2);
        }
      }

      // In API-Football v3, Draw No Bet is bet.id === 2 ("Home/Away", 2-way without Draw)
      // or explicitly named "Draw No Bet". Never use bet.id === 13 (that is First Half Winner).
      if (
        (bet.id === 2 || name === "home/away" || name === "draw no bet") &&
        !valMap.has("draw")
      ) {
        const oHome = valMap.get("home");
        const oAway = valMap.get("away");
        if (oHome && oAway) {
          const [fH, fA] = removeVigMutuallyExclusive([oHome, oAway]);
          pushQuote("DNB_HOME", oHome, fH);
          pushQuote("DNB_AWAY", oAway, fA);
        }
      }

      if (bet.id === 5 || name === "goals over/under") {
        const oOver15 = valMap.get("over 1.5");
        const oUnder15 = valMap.get("under 1.5");
        if (oOver15 && oUnder15) {
          const [fO, fU] = removeVigMutuallyExclusive([oOver15, oUnder15]);
          pushQuote("OVER_1_5", oOver15, fO);
          pushQuote("UNDER_1_5", oUnder15, fU);
        }

        const oOver25 = valMap.get("over 2.5");
        const oUnder25 = valMap.get("under 2.5");
        if (oOver25 && oUnder25) {
          const [fO25, fU25] = removeVigMutuallyExclusive([oOver25, oUnder25]);
          pushQuote("OVER_2_5", oOver25, fO25);
          pushQuote("UNDER_2_5", oUnder25, fU25);
        }
      }

      // Both Teams to Score (GG)
      if (bet.id === 8 || name === "both teams score") {
        const oYes = valMap.get("yes");
        const oNo = valMap.get("no");
        if (oYes && oNo) {
          const [fYes] = removeVigMutuallyExclusive([oYes, oNo]);
          pushQuote("BTTS_YES", oYes, fYes);
        }
      }

      if (bet.id === 4 || name === "asian handicap") {
        const oAh0Home = valMap.get("home 0") ?? valMap.get("home +0");
        const oAh0Away = valMap.get("away 0") ?? valMap.get("away +0");
        if (oAh0Home && oAh0Away) {
          const [fH, fA] = removeVigMutuallyExclusive([oAh0Home, oAh0Away]);
          pushQuote("AH_0_HOME", oAh0Home, fH);
          pushQuote("AH_0_AWAY", oAh0Away, fA);
        }

        const oHomeMinus05 = valMap.get("home -0.5");
        const oAwayPlus05 = valMap.get("away +0.5");
        if (oHomeMinus05 && oAwayPlus05) {
          const [fH] = removeVigMutuallyExclusive([oHomeMinus05, oAwayPlus05]);
          pushQuote("AH_MINUS_0_5_HOME", oHomeMinus05, fH);
        }

        const oAwayMinus05 = valMap.get("away -0.5");
        const oHomePlus05 = valMap.get("home +0.5");
        if (oAwayMinus05 && oHomePlus05) {
          const [fA] = removeVigMutuallyExclusive([oAwayMinus05, oHomePlus05]);
          pushQuote("AH_MINUS_0_5_AWAY", oAwayMinus05, fA);
        }
      }
    }
  }

  const results: ParsedMarketQuote[] = [];
  for (const [marketCode, entries] of bucket.entries()) {
    if (entries.length === 0) continue;
    entries.sort((a, b) => a.odd - b.odd);
    const mid = Math.floor(entries.length / 2);
    const medianOdd = entries[mid].odd;
    const avgFairProb =
      entries.reduce((acc, e) => acc + e.fairProb, 0) / entries.length;

    results.push({
      marketCode,
      decimalOdds: medianOdd,
      fairImpliedProb: avgFairProb,
    });
  }

  return results;
}

const OUTCOME_MARKETS = new Set<MarketCode>([
  "DNB_HOME",
  "DNB_AWAY",
  "AH_0_HOME",
  "AH_0_AWAY",
  "AH_MINUS_0_5_HOME",
  "AH_MINUS_0_5_AWAY",
]);

/**
 * Scores a fixture separately for outcome markets (DNB, AH 0/-0.5)
 * and goals markets (Over/Under 1.5, Over/Under 2.5, BTTS), favoring playable
 * sweet-spot odds and high-floor markets while ignoring disabled Double Chance (1X/X2).
 */
export function scoreFixtureByMarketProbability(quotes: ParsedMarketQuote[]): {
  outcomeScore: number;
  goalsScore: number;
} {
  let outcomeScore = 0;
  let goalsScore = 0;

  for (const q of quotes) {
    if (isDoubleChanceMarket(q.marketCode)) continue;
    if (q.decimalOdds < 1.25 || q.decimalOdds > 3.0) continue;
    const sweetSpotBonus =
      q.decimalOdds >= 1.32 && q.decimalOdds <= 2.3 ? 0.05 : 0;
    const marketFloorBonus =
      q.marketCode === "OVER_1_5" ||
      q.marketCode === "DNB_HOME" ||
      q.marketCode === "DNB_AWAY" ||
      q.marketCode === "AH_0_HOME" ||
      q.marketCode === "AH_0_AWAY"
        ? 0.03
        : q.marketCode === "OVER_2_5"
          ? -0.04
          : 0;
    const score = q.fairImpliedProb + sweetSpotBonus + marketFloorBonus;

    if (OUTCOME_MARKETS.has(q.marketCode)) {
      if (score > outcomeScore) outcomeScore = score;
    } else {
      if (score > goalsScore) goalsScore = score;
    }
  }

  return { outcomeScore, goalsScore };
}

export interface ScreenedCandidate {
  fixture: RawFixture;
  quotes: ParsedMarketQuote[];
}

/**
 * Selects balanced Stage 1 candidates for deep /predictions evaluation:
 * - Reserves up to half the slots for active Top Liquid Leagues (e.g. Premier League,
 *   La Liga, Serie A, Bundesliga, Ligue 1, UCL) so major fixtures are never crowded out
 *   by short-odds small-league matches.
 * - Fills remaining slots across ALL leagues globally (interleaving outcome + goals markets)
 *   so strong smaller-league matchups still compete head-to-head.
 */
export function selectStage1Candidates(
  entries: Array<{ fixture: RawFixture; quotes: ParsedMarketQuote[] }>,
  maxCandidates: number = 18
): ScreenedCandidate[] {
  const topLiquidOutcome: Array<ScreenedCandidate & { score: number }> = [];
  const topLiquidGoals: Array<ScreenedCandidate & { score: number }> = [];
  const globalOutcome: Array<ScreenedCandidate & { score: number }> = [];
  const globalGoals: Array<ScreenedCandidate & { score: number }> = [];

  for (const entry of entries) {
    const { outcomeScore, goalsScore } = scoreFixtureByMarketProbability(
      entry.quotes
    );
    const topLiquid = isTopLiquidLeague(entry.fixture.league.id);

    if (outcomeScore > 0) {
      globalOutcome.push({ ...entry, score: outcomeScore });
      if (topLiquid) {
        topLiquidOutcome.push({ ...entry, score: outcomeScore });
      }
    }
    if (goalsScore > 0) {
      globalGoals.push({ ...entry, score: goalsScore });
      if (topLiquid) {
        topLiquidGoals.push({ ...entry, score: goalsScore });
      }
    }
  }

  topLiquidOutcome.sort((a, b) => b.score - a.score);
  topLiquidGoals.sort((a, b) => b.score - a.score);
  globalOutcome.sort((a, b) => b.score - a.score);
  globalGoals.sort((a, b) => b.score - a.score);

  const selected: ScreenedCandidate[] = [];
  const seenIds = new Set<number>();

  const pushUnique = (item: ScreenedCandidate | undefined, limit: number) => {
    if (!item || selected.length >= limit) return;
    if (seenIds.has(item.fixture.fixture.id)) return;
    seenIds.add(item.fixture.fixture.id);
    selected.push({ fixture: item.fixture, quotes: item.quotes });
  };

  // Phase 1: Reserve balanced coverage for active Top Liquid Leagues (up to 50% of slots)
  const topLiquidQuota = Math.min(10, Math.ceil(maxCandidates * 0.5));
  const maxTopLen = Math.max(topLiquidOutcome.length, topLiquidGoals.length);
  for (let i = 0; i < maxTopLen && selected.length < topLiquidQuota; i++) {
    pushUnique(topLiquidOutcome[i], topLiquidQuota);
    pushUnique(topLiquidGoals[i], topLiquidQuota);
  }

  // Phase 2: Fill remaining slots across ALL leagues globally (outcome + goals interleaved)
  const maxGlobalLen = Math.max(globalOutcome.length, globalGoals.length);
  for (let i = 0; i < maxGlobalLen && selected.length < maxCandidates; i++) {
    pushUnique(globalOutcome[i], maxCandidates);
    pushUnique(globalGoals[i], maxCandidates);
  }

  return selected;
}
