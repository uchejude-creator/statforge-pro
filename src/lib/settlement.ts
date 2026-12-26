import type {
  DailyPickCard,
  MarketCode,
  PickLeg,
  SettlementStatus,
  TrackerKPIs,
} from "@/types/statforge";

/**
 * Deterministically settles a single pick leg from final full-time score.
 * Properly returns 'push_void' for DNB and Asian Handicap 0 draws.
 */
export function settlePickLeg(
  marketCode: MarketCode,
  homeGoals: number,
  awayGoals: number
): SettlementStatus {
  const totalGoals = homeGoals + awayGoals;

  switch (marketCode) {
    case "1X":
      return homeGoals >= awayGoals ? "won" : "lost";
    case "X2":
      return awayGoals >= homeGoals ? "won" : "lost";
    case "DNB_HOME":
    case "AH_0_HOME":
      if (homeGoals > awayGoals) return "won";
      if (homeGoals === awayGoals) return "push_void";
      return "lost";
    case "DNB_AWAY":
    case "AH_0_AWAY":
      if (awayGoals > homeGoals) return "won";
      if (homeGoals === awayGoals) return "push_void";
      return "lost";
    case "AH_MINUS_0_5_HOME":
      return homeGoals > awayGoals ? "won" : "lost";
    case "AH_MINUS_0_5_AWAY":
      return awayGoals > homeGoals ? "won" : "lost";
    case "OVER_1_5":
      return totalGoals >= 2 ? "won" : "lost";
    case "UNDER_1_5":
      return totalGoals <= 1 ? "won" : "lost";
    case "OVER_2_5":
      return totalGoals >= 3 ? "won" : "lost";
    case "UNDER_2_5":
      return totalGoals <= 2 ? "won" : "lost";
    case "BTTS_YES":
      return homeGoals >= 1 && awayGoals >= 1 ? "won" : "lost";
  }
}

/**
 * Settles an entire DailyPickCard (single or 2-leg combo).
 * Rule: In a 2-leg combo, a push_void leg (DNB / AH 0 draw) settles at 1.00 odds,
 * so if the other leg wins, the combo wins at the remaining leg's decimal odds.
 */
export function settleDailyPick(legs: PickLeg[]): {
  status: SettlementStatus;
  settledOdds: number | null;
} {
  if (legs.length === 0) {
    return { status: "push_void", settledOdds: null };
  }

  if (legs.some((l) => l.legStatus === "lost")) {
    return { status: "lost", settledOdds: 0 };
  }

  if (legs.some((l) => l.legStatus === "pending")) {
    return { status: "pending", settledOdds: null };
  }

  if (legs.every((l) => l.legStatus === "push_void")) {
    return { status: "push_void", settledOdds: 1.0 };
  }

  // All legs are either won or push_void (with at least one won)
  const effectiveOdds = legs.reduce((acc, leg) => {
    const legMultiplier = leg.legStatus === "push_void" ? 1.0 : leg.decimalOdds;
    return acc * legMultiplier;
  }, 1.0);

  return {
    status: "won",
    settledOdds: Number(effectiveOdds.toFixed(2)),
  };
}

/**
 * Computes Closing Line Value (CLV %) comparing pick odds taken vs closing odds.
 */
export function calculateClvPercent(
  takenOdds: number,
  closingOdds: number
): number {
  if (takenOdds <= 1 || closingOdds <= 1) return 0;
  const takenProb = 1 / takenOdds;
  const closingProb = 1 / closingOdds;
  return Number((((closingProb - takenProb) / takenProb) * 100).toFixed(2));
}

/**
 * Aggregates tracker KPIs from persisted daily picks (excluding 'no_pick' and mock records).
 */
export function computeTrackerKPIs(picks: DailyPickCard[]): TrackerKPIs {
  const realPicks = picks.filter(
    (p) => !p.isMock && p.pickType !== "no_pick"
  );

  let won = 0;
  let lost = 0;
  let pushVoid = 0;
  let pending = 0;
  const oddsValues: number[] = [];
  const clvValues: number[] = [];

  for (const pick of realPicks) {
    if (pick.status === "won") won++;
    else if (pick.status === "lost") lost++;
    else if (pick.status === "push_void") pushVoid++;
    else pending++;

    const effectiveOdds =
      pick.status === "won" && pick.settledOdds
        ? pick.settledOdds
        : pick.combinedOdds;
    if (effectiveOdds && effectiveOdds > 0) {
      oddsValues.push(effectiveOdds);
    }

    if (pick.clvPercent !== null && Number.isFinite(pick.clvPercent)) {
      clvValues.push(pick.clvPercent);
    }
  }

  const decided = won + lost;
  const hitRatePercent =
    decided > 0 ? Number(((won / decided) * 100).toFixed(1)) : null;

  const averageOdds =
    oddsValues.length > 0
      ? Number(
          (
            oddsValues.reduce((sum, v) => sum + v, 0) / oddsValues.length
          ).toFixed(2)
        )
      : null;

  const averageClvPercent =
    clvValues.length > 0
      ? Number(
          (
            clvValues.reduce((sum, v) => sum + v, 0) / clvValues.length
          ).toFixed(2)
        )
      : null;

  return {
    totalSettled: won + lost + pushVoid,
    won,
    lost,
    pushVoid,
    pending,
    hitRatePercent,
    averageOdds,
    averageClvPercent,
  };
}

/**
 * Aggregates separate tracker KPIs strictly for Alternative Singles (kept distinct from Main Picks).
 */
export function computeAlternativeSinglesKPIs(
  picks: DailyPickCard[]
): TrackerKPIs {
  const realPicks = picks.filter((p) => !p.isMock);

  let won = 0;
  let lost = 0;
  let pushVoid = 0;
  let pending = 0;
  const oddsValues: number[] = [];

  for (const pick of realPicks) {
    for (const alt of pick.alternatives ?? []) {
      if (alt.legStatus === "won") won++;
      else if (alt.legStatus === "lost") lost++;
      else if (alt.legStatus === "push_void") pushVoid++;
      else pending++;

      if (Number.isFinite(alt.decimalOdds) && alt.decimalOdds > 0) {
        oddsValues.push(alt.legStatus === "push_void" ? 1.0 : alt.decimalOdds);
      }
    }
  }

  const decided = won + lost;
  const hitRatePercent =
    decided > 0 ? Number(((won / decided) * 100).toFixed(1)) : null;

  const averageOdds =
    oddsValues.length > 0
      ? Number(
          (
            oddsValues.reduce((sum, v) => sum + v, 0) / oddsValues.length
          ).toFixed(2)
        )
      : null;

  return {
    totalSettled: won + lost + pushVoid,
    won,
    lost,
    pushVoid,
    pending,
    hitRatePercent,
    averageOdds,
    averageClvPercent: null,
  };
}
