export type MarketCode =
  | "1X"
  | "X2"
  | "DNB_HOME"
  | "DNB_AWAY"
  | "OVER_1_5"
  | "UNDER_1_5"
  | "OVER_2_5"
  | "UNDER_2_5"
  | "BTTS_YES"
  | "AH_0_HOME"
  | "AH_0_AWAY"
  | "AH_MINUS_0_5_HOME"
  | "AH_MINUS_0_5_AWAY";

export type PickType = "single" | "combo" | "no_pick";

export type SettlementStatus = "pending" | "won" | "lost" | "push_void";

export type NewsVerificationStatus =
  | "verified"
  | "unverified_caution"
  | "unavailable";

export interface VerifiedNewsNote {
  category:
    | "injury"
    | "suspension"
    | "rotation"
    | "rest_days"
    | "weather"
    | "referee"
    | "club_news";
  summary: string;
  sourceUrl: string;
  sourceTitle: string;
  fetchedAt: string; // ISO-8601 UTC timestamp
  isCritical?: boolean;
}

export interface H2HSummary {
  meetingsCount: number;
  bttsCount: number;
  bttsRate: number | null; // 0-100 percentage, null if insufficient
  insufficient: boolean; // true if < 2 meetings in last 2 seasons
  recentScores: Array<{
    date: string;
    homeTeam: string;
    awayTeam: string;
    homeGoals: number;
    awayGoals: number;
    season: number;
  }>;
}

export interface PickLeg {
  id?: string;
  fixtureId: number;
  leagueId: number;
  leagueName: string;
  leagueCountry: string;
  kickoffUtc: string; // ISO-8601 UTC timestamp (rendered in Africa/Lagos WAT in UI)
  homeTeam: string;
  awayTeam: string;
  marketCode: MarketCode;
  marketLabel: string;
  decimalOdds: number;
  rawImpliedProb: number; // 0..1 (1 / decimalOdds)
  fairImpliedProb: number; // 0..1 (vig-removed)
  modelProb: number; // 0..1 (Poisson-derived)
  edgePercent: number; // (modelProb - fairImpliedProb) * 100
  confidenceScore: number; // 0..100
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  h2h: H2HSummary;
  bttsDowngraded: boolean;
  newsStatus: NewsVerificationStatus;
  newsNotes: VerifiedNewsNote[];
  legStatus: SettlementStatus;
  finalHomeGoals: number | null;
  finalAwayGoals: number | null;
}

export interface DailyPickCard {
  id?: string;
  slateDate: string; // YYYY-MM-DD in Africa/Lagos
  pickType: PickType;
  legs: PickLeg[];
  combinedOdds: number | null;
  settledOdds: number | null;
  status: SettlementStatus;
  clvOdds: number | null;
  clvPercent: number | null;
  summaryNote: string | null;
  alternatives?: PickLeg[];
  isMock: boolean;
  generatedAt: string; // ISO-8601 UTC timestamp
}

export interface ApiBudgetStatus {
  budgetDate: string; // YYYY-MM-DD
  requestsUsed: number;
  dailyLimit: number;
  remaining: number;
  updatedAt: string;
}

export interface TrackerKPIs {
  totalSettled: number;
  won: number;
  lost: number;
  pushVoid: number;
  pending: number;
  hitRatePercent: number | null; // won / (won + lost) * 100
  averageOdds: number | null;
  averageClvPercent: number | null;
}
