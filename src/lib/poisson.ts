import type {
  DailyPickCard,
  H2HSummary,
  MarketCode,
  PickLeg,
} from "@/types/statforge";

export const MIN_TARGET_ODDS = 2.0;
export const MAX_TARGET_ODDS = 3.0;
export const MAIN_MIN_FAIR_IMPLIED_PROB = 0.48; // Blocks heavy contrarian bookmaker underdogs
export const MIN_EDGE_PERCENT = 2.0; // Minimum positive edge after vig removal
export const BTTS_DOWNGRADE_THRESHOLD = 60; // >= 60% H2H BTTS downgrades Under 2.5
export const LOW_SCORING_H2H_AVG_THRESHOLD = 1.5; // <= 1.5 avg H2H goals blocks Over 1.5 / Over 2.5

export function isDoubleChanceMarket(marketCode: MarketCode): boolean {
  return marketCode === "1X" || marketCode === "X2";
}

export function hasLowScoringH2H(h2h: H2HSummary): boolean {
  if (h2h.insufficient || !Array.isArray(h2h.recentScores) || h2h.recentScores.length < 2) {
    return false;
  }
  const totalGoals = h2h.recentScores.reduce(
    (sum, m) => sum + (Number(m.homeGoals) || 0) + (Number(m.awayGoals) || 0),
    0
  );
  const avgGoals = totalGoals / h2h.recentScores.length;
  return avgGoals <= LOW_SCORING_H2H_AVG_THRESHOLD;
}

export interface RecentScoringFormInput {
  homeLast5ScoredPerGame: number | null;
  awayLast5ScoredPerGame: number | null;
  homeSeasonScoredPerGame: number;
  awaySeasonScoredPerGame: number;
}

/**
 * Checks multi-match recent scoring form (blending last-5 form with full season venue form)
 * so Over 1.5, Over 2.5, and BTTS picks are blocked when teams are in a scoring drought.
 */
export function passesRecentScoringFormGuard(
  marketCode: MarketCode,
  form: RecentScoringFormInput | undefined
): boolean {
  if (!form) return true;

  const homeBlended =
    form.homeLast5ScoredPerGame !== null
      ? form.homeLast5ScoredPerGame * 0.6 + form.homeSeasonScoredPerGame * 0.4
      : form.homeSeasonScoredPerGame;
  const awayBlended =
    form.awayLast5ScoredPerGame !== null
      ? form.awayLast5ScoredPerGame * 0.6 + form.awaySeasonScoredPerGame * 0.4
      : form.awaySeasonScoredPerGame;

  const combinedBlended = homeBlended + awayBlended;
  const combinedLast5 =
    form.homeLast5ScoredPerGame !== null && form.awayLast5ScoredPerGame !== null
      ? form.homeLast5ScoredPerGame + form.awayLast5ScoredPerGame
      : null;

  if (marketCode === "BTTS_YES") {
    if (homeBlended < 1.0 || awayBlended < 1.0) return false;
    if (form.homeLast5ScoredPerGame !== null && form.homeLast5ScoredPerGame < 1.0) return false;
    if (form.awayLast5ScoredPerGame !== null && form.awayLast5ScoredPerGame < 1.0) return false;
    return true;
  }

  if (marketCode === "OVER_1_5") {
    if (combinedBlended < 2.2) return false;
    if (combinedLast5 !== null && combinedLast5 < 2.0) return false;
    return true;
  }

  if (marketCode === "OVER_2_5") {
    if (combinedBlended < 2.6) return false;
    if (combinedLast5 !== null && combinedLast5 < 2.4) return false;
    return true;
  }

  return true;
}

export const MARKET_LABELS: Record<MarketCode, string> = {
  "1X": "Double Chance — Home or Draw (1X)",
  X2: "Double Chance — Away or Draw (X2)",
  DNB_HOME: "Draw No Bet — Home",
  DNB_AWAY: "Draw No Bet — Away",
  OVER_1_5: "Over 1.5 Goals",
  UNDER_1_5: "Under 1.5 Goals",
  OVER_2_5: "Over 2.5 Goals",
  UNDER_2_5: "Under 2.5 Goals",
  BTTS_YES: "Both Teams to Score (GG)",
  AH_0_HOME: "Asian Handicap 0 — Home",
  AH_0_AWAY: "Asian Handicap 0 — Away",
  AH_MINUS_0_5_HOME: "Home Win / AH -0.5",
  AH_MINUS_0_5_AWAY: "Away Win / AH -0.5",
};

export interface TeamStatsInput {
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  homeSeasonScoredPerGame: number;
  homeSeasonConcededPerGame: number;
  awaySeasonScoredPerGame: number;
  awaySeasonConcededPerGame: number;
  // Last 10 overall form (optional if team has played < 5 games, falls back to season)
  homeLast10ScoredPerGame: number | null;
  homeLast10ConcededPerGame: number | null;
  awayLast10ScoredPerGame: number | null;
  awayLast10ConcededPerGame: number | null;
  // Last 5 venue-specific form (home team at home, away team away)
  homeLast5HomeScoredPerGame: number | null;
  homeLast5HomeConcededPerGame: number | null;
  awayLast5AwayScoredPerGame: number | null;
  awayLast5AwayConcededPerGame: number | null;
}

export interface ExpectedGoalsResult {
  lambdaHome: number;
  lambdaAway: number;
}

/**
 * Estimates Poisson expected goals (lambdaHome, lambdaAway) by blending:
 * - 45% season venue-adjusted attack/defense strength from league standings
 * - 30% last 10 overall form
 * - 25% last 5 home/away venue form
 */
export function estimateExpectedGoals(
  input: TeamStatsInput
): ExpectedGoalsResult {
  const avgHome = Math.max(0.6, input.leagueAvgHomeGoals);
  const avgAway = Math.max(0.5, input.leagueAvgAwayGoals);

  const blend = (
    seasonVal: number,
    last10Val: number | null,
    last5VenueVal: number | null
  ): number => {
    let weightedSum = seasonVal * 0.45;
    let totalWeight = 0.45;

    if (last10Val !== null && Number.isFinite(last10Val)) {
      weightedSum += last10Val * 0.3;
      totalWeight += 0.3;
    }
    if (last5VenueVal !== null && Number.isFinite(last5VenueVal)) {
      weightedSum += last5VenueVal * 0.25;
      totalWeight += 0.25;
    }
    return weightedSum / totalWeight;
  };

  const homeScored = blend(
    input.homeSeasonScoredPerGame,
    input.homeLast10ScoredPerGame,
    input.homeLast5HomeScoredPerGame
  );
  const homeConceded = blend(
    input.homeSeasonConcededPerGame,
    input.homeLast10ConcededPerGame,
    input.homeLast5HomeConcededPerGame
  );
  const awayScored = blend(
    input.awaySeasonScoredPerGame,
    input.awayLast10ScoredPerGame,
    input.awayLast5AwayScoredPerGame
  );
  const awayConceded = blend(
    input.awaySeasonConcededPerGame,
    input.awayLast10ConcededPerGame,
    input.awayLast5AwayConcededPerGame
  );

  // Blend shrunk multiplicative attack/defense strength (50%) with direct match-level
  // additive expectation (50%) so high-scoring lower leagues don't blow up xG or inflate Over 1.5 edges.
  const shrink = (rate: number, baseline: number) => rate * 0.75 + baseline * 0.25;

  const homeAttackStrength = shrink(homeScored, avgHome) / avgHome;
  const awayDefenseWeakness = shrink(awayConceded, avgHome) / avgHome;
  const awayAttackStrength = shrink(awayScored, avgAway) / avgAway;
  const homeDefenseWeakness = shrink(homeConceded, avgAway) / avgAway;

  const multLambdaHome = homeAttackStrength * awayDefenseWeakness * avgHome;
  const multLambdaAway = awayAttackStrength * homeDefenseWeakness * avgAway;
  const addLambdaHome = (shrink(homeScored, avgHome) + shrink(awayConceded, avgHome)) / 2;
  const addLambdaAway = (shrink(awayScored, avgAway) + shrink(homeConceded, avgAway)) / 2;

  const rawLambdaHome = multLambdaHome * 0.5 + addLambdaHome * 0.5;
  const rawLambdaAway = multLambdaAway * 0.5 + addLambdaAway * 0.5;

  // Guard against extreme division outliers while preserving real variance
  const clamp = (val: number, min: number, max: number) =>
    Math.min(max, Math.max(min, val));

  return {
    lambdaHome: Number(clamp(rawLambdaHome, 0.25, 4.2).toFixed(3)),
    lambdaAway: Number(clamp(rawLambdaAway, 0.2, 3.8).toFixed(3)),
  };
}

function factorial(n: number): number {
  let result = 1;
  for (let i = 2; i <= n; i++) {
    result *= i;
  }
  return result;
}

export function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

/**
 * Computes exact goal-score probability matrix P(H=i, A=j) for i,j in 0..10
 * with a mild Dixon-Coles low-score correlation adjustment (rho = -0.04).
 */
export function buildScoreMatrix(
  lambdaHome: number,
  lambdaAway: number,
  maxGoals: number = 10
): number[][] {
  const rho = -0.04;
  const matrix: number[][] = [];
  let sum = 0;

  for (let h = 0; h <= maxGoals; h++) {
    const row: number[] = [];
    const pH = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= maxGoals; a++) {
      let prob = pH * poissonPmf(a, lambdaAway);

      // Dixon-Coles low-score dependency adjustment
      if (h === 0 && a === 0) {
        prob *= Math.max(0.5, 1 - lambdaHome * lambdaAway * rho);
      } else if (h === 0 && a === 1) {
        prob *= Math.max(0.5, 1 + lambdaHome * rho);
      } else if (h === 1 && a === 0) {
        prob *= Math.max(0.5, 1 + lambdaAway * rho);
      } else if (h === 1 && a === 1) {
        prob *= Math.max(0.5, 1 - rho);
      }

      row.push(prob);
      sum += prob;
    }
    matrix.push(row);
  }

  // Normalize so matrix sums strictly to 1.0
  if (sum > 0) {
    for (let h = 0; h <= maxGoals; h++) {
      for (let a = 0; a <= maxGoals; a++) {
        matrix[h][a] /= sum;
      }
    }
  }

  return matrix;
}

/**
 * Derives model probabilities for all allowed high-predictability markets.
 */
export function calculateMarketProbabilities(
  lambdaHome: number,
  lambdaAway: number
): Record<MarketCode, number> {
  const matrix = buildScoreMatrix(lambdaHome, lambdaAway);
  let pHomeWin = 0;
  let pDraw = 0;
  let pAwayWin = 0;
  let pOver15 = 0;
  let pUnder15 = 0;
  let pOver25 = 0;
  let pUnder25 = 0;
  let pBttsYes = 0;

  for (let h = 0; h < matrix.length; h++) {
    for (let a = 0; a < matrix[h].length; a++) {
      const p = matrix[h][a];
      if (h > a) pHomeWin += p;
      else if (h === a) pDraw += p;
      else pAwayWin += p;

      const total = h + a;
      if (total >= 2) pOver15 += p;
      else pUnder15 += p;

      if (total >= 3) pOver25 += p;
      else pUnder25 += p;

      if (h >= 1 && a >= 1) pBttsYes += p;
    }
  }

  const nonDraw = Math.max(0.0001, pHomeWin + pAwayWin);
  const pDnbHome = pHomeWin / nonDraw;
  const pDnbAway = pAwayWin / nonDraw;

  return {
    "1X": pHomeWin + pDraw,
    X2: pAwayWin + pDraw,
    DNB_HOME: pDnbHome,
    DNB_AWAY: pDnbAway,
    OVER_1_5: pOver15,
    UNDER_1_5: pUnder15,
    OVER_2_5: pOver25,
    UNDER_2_5: pUnder25,
    BTTS_YES: pBttsYes,
    AH_0_HOME: pDnbHome,
    AH_0_AWAY: pDnbAway,
    AH_MINUS_0_5_HOME: pHomeWin,
    AH_MINUS_0_5_AWAY: pAwayWin,
  };
}

/**
 * Raw implied probability from decimal odds (1 / odds).
 */
export function rawImpliedProbability(decimalOdds: number): number {
  if (!Number.isFinite(decimalOdds) || decimalOdds <= 1.0) return 1;
  return 1 / decimalOdds;
}

/**
 * Removes bookmaker margin (vig) proportionally from mutually exclusive outcomes
 * (e.g., 2-way Over/Under, DNB, Asian Handicap, or 3-way 1X2).
 * Returns fair probabilities summing to 1.0.
 */
export function removeVigMutuallyExclusive(oddsList: number[]): number[] {
  const rawProbs = oddsList.map(rawImpliedProbability);
  const overround = rawProbs.reduce((acc, p) => acc + p, 0);
  if (overround <= 0) return rawProbs;
  return rawProbs.map((p) => p / overround);
}

/**
 * Removes vig from 3-way Double Chance odds [1X, 12, X2].
 * Because each underlying outcome (1, X, 2) appears in exactly two Double Chance selections,
 * fair probabilities satisfy P(1X) + P(12) + P(X2) = 2.0.
 */
export function removeVigDoubleChance(
  odds1X: number,
  odds12: number,
  oddsX2: number
): { fair1X: number; fair12: number; fairX2: number } {
  const r1X = rawImpliedProbability(odds1X);
  const r12 = rawImpliedProbability(odds12);
  const rX2 = rawImpliedProbability(oddsX2);
  const sum = r1X + r12 + rX2;

  if (sum <= 0) {
    return { fair1X: r1X, fair12: r12, fairX2: rX2 };
  }

  return {
    fair1X: Math.min(0.99, (2 * r1X) / sum),
    fair12: Math.min(0.99, (2 * r12) / sum),
    fairX2: Math.min(0.99, (2 * rX2) / sum),
  };
}

export interface EvaluatedMarketCandidate {
  marketCode: MarketCode;
  marketLabel: string;
  decimalOdds: number;
  rawImpliedProb: number;
  fairImpliedProb: number;
  modelProb: number;
  edgePercent: number;
  confidenceScore: number;
  bttsDowngraded: boolean;
}

/**
 * Evaluates a single market candidate, applying the automatic BTTS-heavy
 * downgrade rule on Under 2.5 picks and computing a 0-100 confidence score.
 */
export function evaluateMarketCandidate(params: {
  marketCode: MarketCode;
  decimalOdds: number;
  fairImpliedProb: number;
  rawModelProb: number;
  h2h: H2HSummary;
  sampleCompleteness: number; // 0..1 based on standings + form availability
}): EvaluatedMarketCandidate {
  const rawImpliedProb = rawImpliedProbability(params.decimalOdds);
  let modelProb = params.rawModelProb;
  let bttsDowngraded = false;

  // Rule 4: Automatically downgrade Under 2.5 when recent H2H frequently hits BTTS
  if (
    params.marketCode === "UNDER_2_5" &&
    !params.h2h.insufficient &&
    params.h2h.bttsRate !== null &&
    params.h2h.bttsRate >= BTTS_DOWNGRADE_THRESHOLD
  ) {
    bttsDowngraded = true;
    // Apply meaningful probability haircut proportional to BTTS frequency
    const penalty = params.h2h.bttsRate >= 75 ? 0.08 : 0.06;
    modelProb = Math.max(0.05, modelProb - penalty);
  }

  // Mirror Rule: Automatically downgrade Over 1.5 / Over 2.5 when recent H2H is low-scoring (<= 1.5 avg goals)
  const lowScoringOverTrap =
    (params.marketCode === "OVER_1_5" || params.marketCode === "OVER_2_5") &&
    hasLowScoringH2H(params.h2h);
  if (lowScoringOverTrap) {
    modelProb = Math.max(0.05, modelProb - 0.1);
  }

  const edgePercent = Number(
    ((modelProb - params.fairImpliedProb) * 100).toFixed(2)
  );

  // Confidence score (0..100): combines safety (modelProb), verified edge, and data completeness
  let score =
    modelProb * 55 + // safety weight
    Math.min(12, Math.max(0, edgePercent)) * 2.5 + // edge weight
    params.sampleCompleteness * 15; // data reliability weight

  if (params.h2h.insufficient) {
    score -= 8;
  }
  if (bttsDowngraded || lowScoringOverTrap) {
    score -= 25;
  }

  const confidenceScore = Math.round(Math.min(98, Math.max(10, score)));

  return {
    marketCode: params.marketCode,
    marketLabel: MARKET_LABELS[params.marketCode],
    decimalOdds: Number(params.decimalOdds.toFixed(2)),
    rawImpliedProb: Number(rawImpliedProb.toFixed(4)),
    fairImpliedProb: Number(params.fairImpliedProb.toFixed(4)),
    modelProb: Number(modelProb.toFixed(4)),
    edgePercent,
    confidenceScore,
    bttsDowngraded,
  };
}

/**
 * Checks whether two legs from different matches are safe to combine.
 * Enforces:
 * - Never same match
 * - Multiplied odds within [1.50, 2.20] (hard cap at 2.20)
 * - Never stack two Under 2.5 legs blindly (especially if either has BTTS history or insufficient H2H)
 * - Never pair a BTTS-downgraded Under 2.5 leg
 */
export function areLegsCombinable(legA: PickLeg, legB: PickLeg): boolean {
  if (legA.fixtureId === legB.fixtureId) return false;

  const combinedOdds = Number((legA.decimalOdds * legB.decimalOdds).toFixed(3));
  if (combinedOdds < MIN_TARGET_ODDS || combinedOdds > MAX_TARGET_ODDS) {
    return false;
  }

  // Never include a BTTS-downgraded Under 2.5 leg in a combo
  if (legA.bttsDowngraded || legB.bttsDowngraded) {
    return false;
  }

  // Never blindly stack identical low-scoring suppression scripts (Under 2.5 + Under 2.5 or Under 1.5 + Under 1.5).
  // Two Over 1.5 legs from different matches ARE allowed when they genuinely represent the safest 2.00–3.00 combo.
  if (
    (legA.marketCode === "UNDER_2_5" && legB.marketCode === "UNDER_2_5") ||
    (legA.marketCode === "UNDER_1_5" && legB.marketCode === "UNDER_1_5")
  ) {
    return false;
  }

  // Require both legs to have positive model edge
  if (legA.edgePercent < MIN_EDGE_PERCENT || legB.edgePercent < MIN_EDGE_PERCENT) {
    return false;
  }

  return true;
}

/**
 * Ranks all qualifying single selections and valid 2-leg combinations by true
 * safety and model value (not by chasing 2.20 odds), returning the optimal
 * DailyPickCard or "no_pick" if nothing qualifies.
 */
export function selectOptimalDailyPick(params: {
  slateDate: string;
  candidates: PickLeg[];
  isMock: boolean;
}): DailyPickCard {
  const generatedAt = new Date().toISOString();

  // Filter out Double Chance (1X/X2), low-scoring H2H Over traps, heavy bookmaker underdogs, or unverified news
  const qualified = params.candidates.filter(
    (leg) =>
      !isDoubleChanceMarket(leg.marketCode) &&
      !((leg.marketCode === "OVER_1_5" || leg.marketCode === "OVER_2_5") && hasLowScoringH2H(leg.h2h)) &&
      leg.edgePercent >= MIN_EDGE_PERCENT &&
      leg.modelProb >= 0.48 &&
      leg.fairImpliedProb >= MAIN_MIN_FAIR_IMPLIED_PROB &&
      !leg.bttsDowngraded &&
      leg.newsStatus !== "unverified_caution"
  );

  // 1. Best Single in [2.00, 3.00] (fallback only when no valid 2-leg combo exists)
  const qualifyingSingles = qualified
    .filter(
      (leg) =>
        leg.decimalOdds >= MIN_TARGET_ODDS && leg.decimalOdds <= MAX_TARGET_ODDS
    )
    .map((leg) => ({
      leg,
      rankScore:
        leg.modelProb * 55 +
        Math.min(14, leg.edgePercent) * 2.0 +
        leg.confidenceScore * 0.25,
    }))
    .sort((a, b) => b.rankScore - a.rankScore);

  const bestSingle = qualifyingSingles[0] ?? null;

  // 2. Best 2-Leg Combo from different matches with combined odds in [2.00, 3.00]
  const comboCandidates: Array<{
    legs: [PickLeg, PickLeg];
    combinedOdds: number;
    combinedProb: number;
    combinedEdge: number;
    rankScore: number;
  }> = [];

  for (let i = 0; i < qualified.length; i++) {
    for (let j = i + 1; j < qualified.length; j++) {
      const a = qualified[i];
      const b = qualified[j];
      if (!areLegsCombinable(a, b)) continue;

      const combinedOdds = Number((a.decimalOdds * b.decimalOdds).toFixed(2));
      const combinedProb = a.modelProb * b.modelProb;
      const combinedFairProb = a.fairImpliedProb * b.fairImpliedProb;
      const combinedEdge = (combinedProb - combinedFairProb) * 100;
      const avgConfidence = (a.confidenceScore + b.confidenceScore) / 2;

      if (combinedEdge < MIN_EDGE_PERCENT) continue;

      // Safety-first combo ranking (capped edge prevents contrarian outliers from overriding safer pairs)
      const rankScore =
        combinedProb * 55 +
        Math.min(18, combinedEdge) * 2.0 +
        avgConfidence * 0.25;

      comboCandidates.push({
        legs: [a, b],
        combinedOdds,
        combinedProb,
        combinedEdge,
        rankScore,
      });
    }
  }

  comboCandidates.sort((a, b) => b.rankScore - a.rankScore);
  const bestCombo = comboCandidates[0] ?? null;

  if (!bestSingle && !bestCombo) {
    return {
      slateDate: params.slateDate,
      pickType: "no_pick",
      legs: [],
      combinedOdds: null,
      settledOdds: null,
      status: "pending",
      clvOdds: null,
      clvPercent: null,
      summaryNote:
        "No pick today. No fixture or 2-leg combination met the positive model edge and safety criteria within 2.00–3.00 odds.",
      isMock: params.isMock,
      generatedAt,
    };
  }

  // Prefer a valid 2-leg combo of high-probability legs whenever one exists; fall back to single otherwise
  if (bestCombo) {
    return {
      slateDate: params.slateDate,
      pickType: "combo",
      legs: bestCombo.legs,
      combinedOdds: bestCombo.combinedOdds,
      settledOdds: null,
      status: "pending",
      clvOdds: null,
      clvPercent: null,
      summaryNote: `2-leg cross-match combo (${bestCombo.combinedOdds.toFixed(2)}x) with +${bestCombo.combinedEdge.toFixed(1)}% combined fair edge.`,
      isMock: params.isMock,
      generatedAt,
    };
  }

  // bestSingle is guaranteed non-null here
  const chosenSingle = bestSingle!;
  return {
    slateDate: params.slateDate,
    pickType: "single",
    legs: [chosenSingle.leg],
    combinedOdds: chosenSingle.leg.decimalOdds,
    settledOdds: null,
    status: "pending",
    clvOdds: null,
    clvPercent: null,
    summaryNote: `Single selection ranked #1 on safety & model edge (+${chosenSingle.leg.edgePercent.toFixed(1)}% vs fair line).`,
    isMock: params.isMock,
    generatedAt,
  };
}

export const ALT_MIN_CONFIDENCE = 70;
export const ALT_MIN_MODEL_PROB = 0.62;
export const ALT_MIN_FAIR_IMPLIED_PROB = 0.52;

/**
 * Selects up to `maxAlternatives` secondary verified picks from DIFFERENT matches
 * than the Main Pick so the user can view alternative games on the side without
 * polluting the primary tracked pick card or consuming extra API quota.
 *
 * Quality-over-quota gate:
 * - Confidence score >= 70
 * - Model probability >= 62%
 * - Fair market probability >= 52% (excludes bookmaker underdogs)
 * - Blocks BTTS (GG) when H2H history is insufficient (< 2 meetings) or low (< 50% BTTS)
 * - Always picks each match's safest, highest-probability market (no forced market variety)
 */
export function selectAlternativePicks(params: {
  candidates: PickLeg[];
  mainPickLegs: PickLeg[];
  maxAlternatives?: number;
}): PickLeg[] {
  const maxAlternatives = params.maxAlternatives ?? 4;
  const usedFixtureIds = new Set(params.mainPickLegs.map((l) => l.fixtureId));

  const eligible = params.candidates
    .filter((leg) => {
      if (usedFixtureIds.has(leg.fixtureId)) return false;
      if (isDoubleChanceMarket(leg.marketCode)) return false;
      if (
        (leg.marketCode === "OVER_1_5" || leg.marketCode === "OVER_2_5") &&
        hasLowScoringH2H(leg.h2h)
      ) {
        return false;
      }
      if (leg.edgePercent < MIN_EDGE_PERCENT) return false;
      if (leg.modelProb < ALT_MIN_MODEL_PROB) return false;
      if (leg.fairImpliedProb < ALT_MIN_FAIR_IMPLIED_PROB) return false;
      if (leg.confidenceScore < ALT_MIN_CONFIDENCE) return false;
      if (leg.bttsDowngraded) return false;
      if (leg.newsStatus === "unverified_caution") return false;

      if (leg.marketCode === "BTTS_YES") {
        if (leg.h2h.insufficient) return false;
        if (leg.h2h.bttsRate !== null && leg.h2h.bttsRate < 50) return false;
      }

      return true;
    })
    .sort(
      (a, b) =>
        b.modelProb * 65 +
        Math.min(12, b.edgePercent) * 1.5 +
        b.confidenceScore * 0.3 -
        (a.modelProb * 65 +
          Math.min(12, a.edgePercent) * 1.5 +
          a.confidenceScore * 0.3)
    );

  // Pick strictly the single safest, highest-scoring market per distinct fixture (quality over variety).
  const seenFixtures = new Set<number>();
  const alternatives: PickLeg[] = [];

  for (const leg of eligible) {
    if (seenFixtures.has(leg.fixtureId)) continue;
    seenFixtures.add(leg.fixtureId);
    alternatives.push(leg);
    if (alternatives.length >= maxAlternatives) break;
  }

  return alternatives;
}
