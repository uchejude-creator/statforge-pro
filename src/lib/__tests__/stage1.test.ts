import assert from "node:assert/strict";
import test from "node:test";
import {
  areLegsCombinable,
  buildScoreMatrix,
  calculateMarketProbabilities,
  estimateExpectedGoals,
  evaluateMarketCandidate,
  passesRecentScoringFormGuard,
  removeVigDoubleChance,
  removeVigMutuallyExclusive,
  selectAlternativePicks,
  selectOptimalDailyPick,
} from "../poisson.ts";
import {
  computeAlternativeSinglesKPIs,
  settleDailyPick,
  settlePickLeg,
} from "../settlement.ts";
import {
  parseFixtureOddsWithVigRemoval,
  parseLastTwoSeasonsH2H,
  parsePredictionStats,
} from "../stage1-parsers.ts";
import type { H2HSummary, PickLeg } from "../../types/statforge.ts";

test("Poisson score matrix sums to 1.0 and derives valid market probabilities", () => {
  const xg = estimateExpectedGoals({
    leagueAvgHomeGoals: 1.5,
    leagueAvgAwayGoals: 1.15,
    homeSeasonScoredPerGame: 2.0,
    homeSeasonConcededPerGame: 0.9,
    awaySeasonScoredPerGame: 1.1,
    awaySeasonConcededPerGame: 1.5,
    homeLast10ScoredPerGame: 2.1,
    homeLast10ConcededPerGame: 0.8,
    awayLast10ScoredPerGame: 1.0,
    awayLast10ConcededPerGame: 1.6,
    homeLast5HomeScoredPerGame: 2.2,
    homeLast5HomeConcededPerGame: 0.8,
    awayLast5AwayScoredPerGame: 0.9,
    awayLast5AwayConcededPerGame: 1.7,
  });

  assert.ok(xg.lambdaHome > xg.lambdaAway, "Stronger home team should have higher xG");

  const matrix = buildScoreMatrix(xg.lambdaHome, xg.lambdaAway);
  const totalProb = matrix.flat().reduce((acc, p) => acc + p, 0);
  assert.ok(Math.abs(totalProb - 1) < 1e-9, `Matrix sum was ${totalProb}`);

  const probs = calculateMarketProbabilities(xg.lambdaHome, xg.lambdaAway);
  assert.ok(Math.abs(probs.OVER_1_5 + probs.UNDER_1_5 - 1) < 1e-9);
  assert.ok(Math.abs(probs.DNB_HOME + probs.DNB_AWAY - 1) < 1e-9);
  assert.ok(probs["1X"] > probs.X2);
});

test("Vig removal normalizes 2-way and overlapping 3-way Double Chance correctly", () => {
  const [fairOver, fairUnder] = removeVigMutuallyExclusive([1.9, 1.9]);
  assert.ok(Math.abs(fairOver - 0.5) < 1e-9);
  assert.ok(Math.abs(fairUnder - 0.5) < 1e-9);

  const dc = removeVigDoubleChance(1.3, 1.28, 2.25);
  const dcSum = dc.fair1X + dc.fair12 + dc.fairX2;
  assert.ok(Math.abs(dcSum - 2.0) < 1e-9, `Double Chance fair sum should be 2.0, got ${dcSum}`);
});

test("H2H parser excludes friendlies and older seasons and flags < 2 meetings", () => {
  const raw = [
    {
      fixture: { id: 1, date: "2026-03-10T15:00:00Z", status: { short: "FT" } },
      league: { id: 39, name: "Premier League", country: "England", season: 2025 },
      teams: { home: { id: 1, name: "A" }, away: { id: 2, name: "B" } },
      goals: { home: 2, away: 1 },
    },
    {
      fixture: { id: 2, date: "2025-08-01T15:00:00Z", status: { short: "FT" } },
      league: { id: 667, name: "Club Friendlies", country: "World", season: 2025 },
      teams: { home: { id: 1, name: "A" }, away: { id: 2, name: "B" } },
      goals: { home: 0, away: 0 },
    },
    {
      fixture: { id: 3, date: "2022-04-10T15:00:00Z", status: { short: "FT" } },
      league: { id: 39, name: "Premier League", country: "England", season: 2021 },
      teams: { home: { id: 1, name: "A" }, away: { id: 2, name: "B" } },
      goals: { home: 1, away: 1 },
    },
  ];

  const h2h = parseLastTwoSeasonsH2H(raw, 2026);
  assert.equal(h2h.meetingsCount, 1);
  assert.equal(h2h.insufficient, true);
  assert.equal(h2h.bttsRate, null);
});

test("BTTS-heavy H2H automatically downgrades Under 2.5 picks", () => {
  const heavyBttsH2H: H2HSummary = {
    meetingsCount: 4,
    bttsCount: 3,
    bttsRate: 75,
    insufficient: false,
    recentScores: [],
  };

  const evaluated = evaluateMarketCandidate({
    marketCode: "UNDER_2_5",
    decimalOdds: 1.85,
    fairImpliedProb: 0.51,
    rawModelProb: 0.58,
    h2h: heavyBttsH2H,
    sampleCompleteness: 1,
  });

  assert.equal(evaluated.bttsDowngraded, true);
  assert.ok(evaluated.modelProb <= 0.501, "Model prob should receive haircut");
  assert.ok(evaluated.edgePercent < 0, "Haircut should erase marginal edge");
});

test("Combo selector enforces 2.00–3.00 odds band, prefers safe 2-leg combos, blocks Double Chance (1X/X2), low-scoring H2H Over traps, and heavy underdogs", () => {
  const makeLeg = (overrides: Partial<PickLeg>): PickLeg => ({
    fixtureId: 100,
    leagueId: 39,
    leagueName: "Premier League",
    leagueCountry: "England",
    kickoffUtc: "2026-12-24T17:00:00Z",
    homeTeam: "Home A",
    awayTeam: "Away A",
    marketCode: "DNB_HOME",
    marketLabel: "Draw No Bet — Home",
    decimalOdds: 1.45,
    rawImpliedProb: 0.6897,
    fairImpliedProb: 0.65,
    modelProb: 0.75,
    edgePercent: 10.0,
    confidenceScore: 84,
    expectedHomeGoals: 1.8,
    expectedAwayGoals: 0.8,
    h2h: {
      meetingsCount: 2,
      bttsCount: 1,
      bttsRate: 50,
      insufficient: false,
      recentScores: [
        { date: "2026-03-01", season: 2025, homeTeam: "Home A", awayTeam: "Away A", homeGoals: 2, awayGoals: 1 },
        { date: "2025-10-01", season: 2025, homeTeam: "Away A", awayTeam: "Home A", homeGoals: 1, awayGoals: 1 },
      ],
    },
    bttsDowngraded: false,
    newsStatus: "verified",
    newsNotes: [],
    legStatus: "pending",
    finalHomeGoals: null,
    finalAwayGoals: null,
    ...overrides,
  });

  const legA = makeLeg({ fixtureId: 101, decimalOdds: 1.45, marketCode: "OVER_1_5" });
  const legASame = makeLeg({ fixtureId: 101, decimalOdds: 1.5, marketCode: "DNB_HOME" });
  const legB = makeLeg({ fixtureId: 102, decimalOdds: 1.52, marketCode: "DNB_AWAY" });
  const legTooLow = makeLeg({ fixtureId: 103, decimalOdds: 1.3, marketCode: "OVER_1_5" });
  const legTooHigh = makeLeg({ fixtureId: 104, decimalOdds: 2.2, fairImpliedProb: 0.49, modelProb: 0.58, marketCode: "DNB_HOME" });

  assert.equal(areLegsCombinable(legA, legASame), false, "Cannot pair same match");
  assert.equal(areLegsCombinable(legTooLow, legB), false, "1.30 * 1.52 = 1.976 < 2.00");
  assert.equal(areLegsCombinable(legA, legTooHigh), false, "1.45 * 2.20 = 3.19 > 3.00");
  assert.equal(areLegsCombinable(legA, legB), true, "1.45 * 1.52 = 2.204 is inside 2.00–3.00");

  const u25A = makeLeg({ fixtureId: 201, decimalOdds: 1.5, marketCode: "UNDER_2_5" });
  const u25B = makeLeg({ fixtureId: 202, decimalOdds: 1.5, marketCode: "UNDER_2_5" });
  assert.equal(areLegsCombinable(u25A, u25B), false, "Must not stack two Under 2.5 legs");

  const o15A = makeLeg({ fixtureId: 203, decimalOdds: 1.45, marketCode: "OVER_1_5" });
  const o15B = makeLeg({ fixtureId: 204, decimalOdds: 1.45, marketCode: "OVER_1_5" });
  assert.equal(areLegsCombinable(o15A, o15B), true, "Allows Over 1.5 pair inside 2.00–3.00 (2.10x)");

  // Double Chance (1X/X2) must be excluded completely
  const dcLeg1X = makeLeg({ fixtureId: 801, decimalOdds: 1.45, marketCode: "1X" });
  const dcLegX2 = makeLeg({ fixtureId: 802, decimalOdds: 1.5, marketCode: "X2" });
  assert.equal(
    selectOptimalDailyPick({ slateDate: "2026-12-29", candidates: [dcLeg1X, dcLegX2], isMock: true }).pickType,
    "no_pick",
    "Double Chance (1X/X2) must be blocked"
  );

  // Low-scoring H2H Over 1.5 trap (like Newport-Shrewsbury 1-0, 1-0) must be blocked
  const lowScoringOverTrap = makeLeg({
    fixtureId: 901,
    decimalOdds: 1.3,
    marketCode: "OVER_1_5",
    h2h: {
      meetingsCount: 2,
      bttsCount: 0,
      bttsRate: 0,
      insufficient: false,
      recentScores: [
        { date: "2026-03-28", season: 2025, homeTeam: "Newport", awayTeam: "Shrewsbury", homeGoals: 1, awayGoals: 0 },
        { date: "2025-11-15", season: 2025, homeTeam: "Shrewsbury", awayTeam: "Newport", homeGoals: 1, awayGoals: 0 },
      ],
    },
  });
  const strongLeg2 = makeLeg({ fixtureId: 902, decimalOdds: 1.78, marketCode: "AH_0_AWAY" });
  assert.equal(
    selectOptimalDailyPick({ slateDate: "2026-12-29", candidates: [lowScoringOverTrap, strongLeg2], isMock: true }).pickType,
    "no_pick",
    "Low-scoring H2H (1-0, 1-0) Over 1.5 trap must be rejected"
  );

  // Contrarian heavy underdog single (< 48% fair prob) must be blocked
  const contrarianUnderdog = makeLeg({
    fixtureId: 999,
    decimalOdds: 2.38,
    marketCode: "DNB_AWAY",
    fairImpliedProb: 0.3969,
    modelProb: 0.6516,
    edgePercent: 25.47,
    confidenceScore: 81,
  });

  const pick = selectOptimalDailyPick({
    slateDate: "2026-12-29",
    candidates: [contrarianUnderdog, legA, legB],
    isMock: true,
  });
  assert.equal(pick.pickType, "combo", "Must prefer safe 2-leg combo over contrarian underdog single");
  assert.equal(pick.legs.length, 2);
  assert.ok(pick.combinedOdds !== null && pick.combinedOdds >= 2.0 && pick.combinedOdds <= 3.0);

  const noPick = selectOptimalDailyPick({
    slateDate: "2026-12-29",
    candidates: [contrarianUnderdog],
    isMock: true,
  });
  assert.equal(noPick.pickType, "no_pick", "Single contrarian underdog < 48% fair prob must be rejected");
});

test("passesRecentScoringFormGuard blocks cold-scoring Over and BTTS picks while passing in-form attacks", () => {
  const coldForm = {
    homeLast5ScoredPerGame: 0.8,
    awayLast5ScoredPerGame: 0.6,
    homeSeasonScoredPerGame: 1.0,
    awaySeasonScoredPerGame: 0.8,
  };
  assert.equal(passesRecentScoringFormGuard("OVER_1_5", coldForm), false, "Cold combined form must block Over 1.5");
  assert.equal(passesRecentScoringFormGuard("OVER_2_5", coldForm), false, "Cold combined form must block Over 2.5");
  assert.equal(passesRecentScoringFormGuard("BTTS_YES", coldForm), false, "Cold attack must block BTTS");
  assert.equal(passesRecentScoringFormGuard("DNB_HOME", coldForm), true, "Non-goal markets are unaffected");

  const activeForm = {
    homeLast5ScoredPerGame: 2.0,
    awayLast5ScoredPerGame: 1.4,
    homeSeasonScoredPerGame: 1.8,
    awaySeasonScoredPerGame: 1.3,
  };
  assert.equal(passesRecentScoringFormGuard("OVER_1_5", activeForm), true);
  assert.equal(passesRecentScoringFormGuard("OVER_2_5", activeForm), true);
  assert.equal(passesRecentScoringFormGuard("BTTS_YES", activeForm), true);
});

test("DNB / AH 0 draw settles as push_void and counts as 1.00 odds in a 2-leg combo", () => {
  assert.equal(settlePickLeg("DNB_HOME", 1, 1), "push_void");
  assert.equal(settlePickLeg("AH_0_AWAY", 2, 2), "push_void");
  assert.equal(settlePickLeg("AH_MINUS_0_5_HOME", 1, 1), "lost");
  assert.equal(settlePickLeg("1X", 1, 1), "won");

  const comboSettlement = settleDailyPick([
    {
      fixtureId: 1,
      leagueId: 1,
      leagueName: "L1",
      leagueCountry: "C1",
      kickoffUtc: "",
      homeTeam: "H1",
      awayTeam: "A1",
      marketCode: "DNB_HOME",
      marketLabel: "DNB Home",
      decimalOdds: 1.4,
      rawImpliedProb: 0.71,
      fairImpliedProb: 0.68,
      modelProb: 0.75,
      edgePercent: 7,
      confidenceScore: 80,
      expectedHomeGoals: 1.7,
      expectedAwayGoals: 0.9,
      h2h: { meetingsCount: 2, bttsCount: 0, bttsRate: 0, insufficient: false, recentScores: [] },
      bttsDowngraded: false,
      newsStatus: "verified",
      newsNotes: [],
      legStatus: "push_void",
      finalHomeGoals: 1,
      finalAwayGoals: 1,
    },
    {
      fixtureId: 2,
      leagueId: 1,
      leagueName: "L1",
      leagueCountry: "C1",
      kickoffUtc: "",
      homeTeam: "H2",
      awayTeam: "A2",
      marketCode: "OVER_1_5",
      marketLabel: "Over 1.5",
      decimalOdds: 1.32,
      rawImpliedProb: 0.75,
      fairImpliedProb: 0.72,
      modelProb: 0.79,
      edgePercent: 7,
      confidenceScore: 82,
      expectedHomeGoals: 1.9,
      expectedAwayGoals: 1.1,
      h2h: { meetingsCount: 3, bttsCount: 2, bttsRate: 66.7, insufficient: false, recentScores: [] },
      bttsDowngraded: false,
      newsStatus: "verified",
      newsNotes: [],
      legStatus: "won",
      finalHomeGoals: 2,
      finalAwayGoals: 1,
    },
  ]);

  assert.equal(comboSettlement.status, "won");
  assert.equal(comboSettlement.settledOdds, 1.32);
});

test("selectAlternativePicks enforces strict quality gates and picks safest market per match without forced diversity", () => {
  const baseLeg = (fixtureId: number, decimalOdds: number, overrides: Partial<PickLeg> = {}): PickLeg => ({
    fixtureId,
    leagueId: 39,
    leagueName: "League",
    leagueCountry: "Country",
    kickoffUtc: "2026-12-24T18:00:00Z",
    homeTeam: `Home ${fixtureId}`,
    awayTeam: `Away ${fixtureId}`,
    marketCode: "OVER_1_5",
    marketLabel: "Over 1.5 Goals",
    decimalOdds,
    rawImpliedProb: 1 / decimalOdds,
    fairImpliedProb: 0.65,
    modelProb: 0.74,
    edgePercent: 9.0,
    confidenceScore: 80,
    expectedHomeGoals: 1.8,
    expectedAwayGoals: 0.9,
    h2h: { meetingsCount: 3, bttsCount: 2, bttsRate: 66.7, insufficient: false, recentScores: [] },
    bttsDowngraded: false,
    newsStatus: "verified",
    newsNotes: [],
    legStatus: "pending",
    finalHomeGoals: null,
    finalAwayGoals: null,
    ...overrides,
  });

  const mainLeg = baseLeg(100, 1.6);
  // Two distinct matches where OVER_1_5 is clearly safest — both should keep OVER_1_5 (no forced variety)
  const alt1Safe = baseLeg(200, 1.32, { marketCode: "OVER_1_5", modelProb: 0.82, fairImpliedProb: 0.72, edgePercent: 10.0, confidenceScore: 84 });
  const alt1RiskierSameFixture = baseLeg(200, 1.85, { marketCode: "BTTS_YES", modelProb: 0.64, fairImpliedProb: 0.54, edgePercent: 10.0, confidenceScore: 74 });
  const alt2Safe = baseLeg(300, 1.35, { marketCode: "OVER_1_5", modelProb: 0.8, fairImpliedProb: 0.7, edgePercent: 10.0, confidenceScore: 82 });
  // Strong BTTS with solid H2H (like Palace vs Arsenal) should pass
  const alt3GoodBtts = baseLeg(350, 1.8, { marketCode: "BTTS_YES", modelProb: 0.66, fairImpliedProb: 0.52, edgePercent: 14.0, confidenceScore: 81 });
  // Should be REJECTED:
  const droppedCaution = baseLeg(400, 1.75, { newsStatus: "unverified_caution" });
  const droppedLowConf = baseLeg(401, 1.62, { marketCode: "DNB_HOME", confidenceScore: 53 });
  const droppedUnderdog = baseLeg(402, 2.0, { marketCode: "X2", fairImpliedProb: 0.4688, modelProb: 0.6303, confidenceScore: 74 });
  const droppedLowModelProb = baseLeg(403, 1.83, { marketCode: "DNB_HOME", modelProb: 0.58, fairImpliedProb: 0.52, confidenceScore: 72 });
  const droppedBttsNoH2h = baseLeg(404, 1.62, {
    marketCode: "BTTS_YES",
    modelProb: 0.64,
    fairImpliedProb: 0.57,
    confidenceScore: 75,
    h2h: { meetingsCount: 0, bttsCount: 0, bttsRate: null, insufficient: true, recentScores: [] },
  });
  const droppedBttsLowH2h = baseLeg(405, 1.8, {
    marketCode: "BTTS_YES",
    modelProb: 0.65,
    fairImpliedProb: 0.54,
    confidenceScore: 76,
    h2h: { meetingsCount: 3, bttsCount: 0, bttsRate: 0, insufficient: false, recentScores: [] },
  });

  const alternatives = selectAlternativePicks({
    candidates: [
      mainLeg,
      alt1Safe,
      alt1RiskierSameFixture,
      alt2Safe,
      alt3GoodBtts,
      droppedCaution,
      droppedLowConf,
      droppedUnderdog,
      droppedLowModelProb,
      droppedBttsNoH2h,
      droppedBttsLowH2h,
    ],
    mainPickLegs: [mainLeg],
    maxAlternatives: 4,
  });

  assert.equal(alternatives.length, 3);
  assert.deepEqual(
    alternatives.map((a) => a.fixtureId),
    [200, 300, 350]
  );
  assert.deepEqual(
    alternatives.map((a) => a.marketCode),
    ["OVER_1_5", "OVER_1_5", "BTTS_YES"],
    "Should keep safest market per fixture without forcing artificial variety"
  );
});

test("parsePredictionStats extracts venue averages and last-5 form from /predictions", () => {
  const parsed = parsePredictionStats([
    {
      teams: {
        home: {
          last_5: { goals: { for: { average: "2.2" }, against: { average: "0.8" } } },
          league: {
            fixtures: { played: { home: 8, away: 8, total: 16 } },
            goals: {
              for: { average: { home: "2.1", total: "1.9" } },
              against: { average: { home: "0.9", total: "1.0" } },
            },
          },
        },
        away: {
          last_5: { goals: { for: { average: "1.0" }, against: { average: "1.6" } } },
          league: {
            fixtures: { played: { home: 8, away: 8, total: 16 } },
            goals: {
              for: { average: { away: "0.9", total: "1.1" } },
              against: { average: { away: "1.7", total: "1.5" } },
            },
          },
        },
      },
      h2h: [{ fixture: { id: 1 } }],
    },
  ]);

  assert.ok(parsed);
  assert.equal(parsed.homeSeasonScoredPerGame, 2.1);
  assert.equal(parsed.awaySeasonConcededPerGame, 1.7);
  assert.equal(parsed.homeLast5ScoredPerGame, 2.2);
  assert.equal(parsed.h2hRaw.length, 1);
});

test("Odds parser maps bet.id=2 Home/Away to DNB and ignores bet.id=13 First Half Winner", () => {
  const quotes = parseFixtureOddsWithVigRemoval([
    {
      bookmakers: [
        {
          id: 8,
          name: "Bet365",
          bets: [
            {
              id: 2,
              name: "Home/Away",
              values: [
                { value: "Home", odd: "1.53" },
                { value: "Away", odd: "2.38" },
              ],
            },
            {
              id: 13,
              name: "First Half Winner",
              values: [
                { value: "Home", odd: "2.75" },
                { value: "Draw", odd: "2.25" },
                { value: "Away", odd: "3.75" },
              ],
            },
          ],
        },
      ],
    },
  ]);

  const dnbHome = quotes.find((q) => q.marketCode === "DNB_HOME");
  assert.ok(dnbHome);
  assert.equal(dnbHome.decimalOdds, 1.53);
});

test("BTTS (GG), Over 2.5 settlement and separate Alternative Singles KPI tracking work cleanly", () => {
  assert.equal(settlePickLeg("BTTS_YES", 2, 1), "won");
  assert.equal(settlePickLeg("BTTS_YES", 2, 0), "lost");
  assert.equal(settlePickLeg("OVER_2_5", 2, 1), "won");
  assert.equal(settlePickLeg("OVER_2_5", 1, 1), "lost");

  const altKpis = computeAlternativeSinglesKPIs([
    {
      slateDate: "2026-12-26",
      pickType: "combo",
      legs: [],
      combinedOdds: 2.25,
      settledOdds: null,
      status: "pending",
      clvOdds: null,
      clvPercent: null,
      summaryNote: null,
      isMock: false,
      generatedAt: "2026-12-26T06:00:00Z",
      alternatives: [
        {
          fixtureId: 10,
          leagueId: 39,
          leagueName: "PL",
          leagueCountry: "England",
          kickoffUtc: "",
          homeTeam: "A",
          awayTeam: "B",
          marketCode: "BTTS_YES",
          marketLabel: "Both Teams to Score (GG)",
          decimalOdds: 1.8,
          rawImpliedProb: 0.55,
          fairImpliedProb: 0.52,
          modelProb: 0.6,
          edgePercent: 8,
          confidenceScore: 78,
          expectedHomeGoals: 1.5,
          expectedAwayGoals: 1.3,
          h2h: { meetingsCount: 2, bttsCount: 2, bttsRate: 100, insufficient: false, recentScores: [] },
          bttsDowngraded: false,
          newsStatus: "verified",
          newsNotes: [],
          legStatus: "won",
          finalHomeGoals: 2,
          finalAwayGoals: 1,
        },
        {
          fixtureId: 11,
          leagueId: 39,
          leagueName: "PL",
          leagueCountry: "England",
          kickoffUtc: "",
          homeTeam: "C",
          awayTeam: "D",
          marketCode: "OVER_2_5",
          marketLabel: "Over 2.5 Goals",
          decimalOdds: 2.0,
          rawImpliedProb: 0.5,
          fairImpliedProb: 0.48,
          modelProb: 0.55,
          edgePercent: 7,
          confidenceScore: 74,
          expectedHomeGoals: 1.7,
          expectedAwayGoals: 1.4,
          h2h: { meetingsCount: 2, bttsCount: 1, bttsRate: 50, insufficient: false, recentScores: [] },
          bttsDowngraded: false,
          newsStatus: "verified",
          newsNotes: [],
          legStatus: "lost",
          finalHomeGoals: 1,
          finalAwayGoals: 0,
        },
      ],
    },
  ]);

  assert.equal(altKpis.won, 1);
  assert.equal(altKpis.lost, 1);
  assert.equal(altKpis.hitRatePercent, 50);
  assert.equal(altKpis.averageOdds, 1.9);
});
