import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { getWatDateString, hoursFromNowIso } from "@/lib/time";
import type { ApiBudgetStatus } from "@/types/statforge";

const API_FOOTBALL_BASE_URL = "https://v3.football.api-sports.io";
export const DAILY_API_BUDGET_LIMIT = 100;

export class ApiFootballConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiFootballConfigError";
  }
}

export class ApiBudgetExceededError extends Error {
  public readonly requestsUsed: number;
  public readonly dailyLimit: number;

  constructor(requestsUsed: number, dailyLimit: number) {
    super(
      `Daily API-Football budget exhausted (${requestsUsed}/${dailyLimit} requests used).`
    );
    this.name = "ApiBudgetExceededError";
    this.requestsUsed = requestsUsed;
    this.dailyLimit = dailyLimit;
  }
}

export class ApiPlanRestrictedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiPlanRestrictedError";
  }
}

export class ApiRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiRateLimitError";
  }
}

export interface ApiFootballResponse<T> {
  data: T;
  paging?: { current: number; total: number };
  fromCache: boolean;
  fetchedAt: string;
  budget: ApiBudgetStatus;
}

// Local in-memory fallback cache/budget when Supabase is not configured (dev only)
const memoryCache = new Map<
  string,
  { payload: unknown; fetchedAt: string; expiresAt: number }
>();
const memoryBudget = new Map<string, number>();

function assertServerOnly() {
  if (typeof window !== "undefined") {
    throw new Error(
      "api-football.ts must only be used on the server. Never expose API_FOOTBALL_KEY to the browser."
    );
  }
}

function getApiKey(): string {
  const key = process.env.API_FOOTBALL_KEY;
  if (!key) {
    throw new ApiFootballConfigError(
      "Missing API_FOOTBALL_KEY server environment variable."
    );
  }
  return key;
}

async function readCache<T>(
  cacheKey: string
): Promise<{ payload: T; fetchedAt: string } | null> {
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("api_cache")
      .select("payload, fetched_at, expires_at")
      .eq("cache_key", cacheKey)
      .gt("expires_at", nowIso)
      .maybeSingle();

    if (!error && data) {
      return {
        payload: data.payload as T,
        fetchedAt: data.fetched_at as string,
      };
    }
    return null;
  }

  const entry = memoryCache.get(cacheKey);
  if (entry && entry.expiresAt > Date.now()) {
    return {
      payload: entry.payload as T,
      fetchedAt: entry.fetchedAt,
    };
  }
  return null;
}

async function writeCache(
  cacheKey: string,
  endpoint: string,
  slateDate: string,
  payload: unknown,
  ttlHours: number
): Promise<string> {
  const fetchedAt = new Date().toISOString();
  const expiresAt = hoursFromNowIso(ttlHours);

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    await supabase.from("api_cache").upsert(
      {
        cache_key: cacheKey,
        endpoint,
        slate_date: slateDate,
        payload,
        fetched_at: fetchedAt,
        expires_at: expiresAt,
      },
      { onConflict: "cache_key" }
    );
    return fetchedAt;
  }

  memoryCache.set(cacheKey, {
    payload,
    fetchedAt,
    expiresAt: Date.now() + ttlHours * 60 * 60 * 1000,
  });
  return fetchedAt;
}

export async function getApiBudgetStatus(
  slateDate: string = getWatDateString()
): Promise<ApiBudgetStatus> {
  assertServerOnly();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("api_budget_log")
      .select("budget_date, requests_used, daily_limit, updated_at")
      .eq("budget_date", slateDate)
      .maybeSingle();

    if (data) {
      const used = Number(data.requests_used ?? 0);
      const limit = Number(data.daily_limit ?? DAILY_API_BUDGET_LIMIT);
      return {
        budgetDate: data.budget_date as string,
        requestsUsed: used,
        dailyLimit: limit,
        remaining: Math.max(0, limit - used),
        updatedAt: data.updated_at as string,
      };
    }

    return {
      budgetDate: slateDate,
      requestsUsed: 0,
      dailyLimit: DAILY_API_BUDGET_LIMIT,
      remaining: DAILY_API_BUDGET_LIMIT,
      updatedAt: new Date().toISOString(),
    };
  }

  const used = memoryBudget.get(slateDate) ?? 0;
  return {
    budgetDate: slateDate,
    requestsUsed: used,
    dailyLimit: DAILY_API_BUDGET_LIMIT,
    remaining: Math.max(0, DAILY_API_BUDGET_LIMIT - used),
    updatedAt: new Date().toISOString(),
  };
}

async function consumeDailyBudget(slateDate: string): Promise<ApiBudgetStatus> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("consume_api_budget", {
      p_date: slateDate,
      p_limit: DAILY_API_BUDGET_LIMIT,
    });

    if (error || !Array.isArray(data) || data.length === 0) {
      throw new Error(
        `Failed to check API budget guard: ${error?.message ?? "empty RPC response"}`
      );
    }

    const row = data[0] as {
      allowed: boolean;
      requests_used: number;
      daily_limit: number;
    };

    if (!row.allowed) {
      throw new ApiBudgetExceededError(row.requests_used, row.daily_limit);
    }

    return {
      budgetDate: slateDate,
      requestsUsed: row.requests_used,
      dailyLimit: row.daily_limit,
      remaining: Math.max(0, row.daily_limit - row.requests_used),
      updatedAt: new Date().toISOString(),
    };
  }

  const current = memoryBudget.get(slateDate) ?? 0;
  if (current >= DAILY_API_BUDGET_LIMIT) {
    throw new ApiBudgetExceededError(current, DAILY_API_BUDGET_LIMIT);
  }
  const next = current + 1;
  memoryBudget.set(slateDate, next);

  return {
    budgetDate: slateDate,
    requestsUsed: next,
    dailyLimit: DAILY_API_BUDGET_LIMIT,
    remaining: Math.max(0, DAILY_API_BUDGET_LIMIT - next),
    updatedAt: new Date().toISOString(),
  };
}

async function fetchFromApiFootball<T>(options: {
  endpoint: string;
  params: Record<string, string | number>;
  cacheKey: string;
  slateDate: string;
  ttlHours: number;
  bypassCache?: boolean;
}): Promise<ApiFootballResponse<T>> {
  assertServerOnly();

  if (!options.bypassCache) {
    const cached = await readCache<T>(options.cacheKey);
    if (cached) {
      const budget = await getApiBudgetStatus(options.slateDate);
      return {
        data: cached.payload,
        fromCache: true,
        fetchedAt: cached.fetchedAt,
        budget,
      };
    }
  }

  const apiKey = getApiKey();
  const budget = await consumeDailyBudget(options.slateDate);

  const url = new URL(`${API_FOOTBALL_BASE_URL}${options.endpoint}`);
  for (const [key, value] of Object.entries(options.params)) {
    url.searchParams.set(key, String(value));
  }

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "x-apisports-key": apiKey,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(
      `API-Football request failed (${response.status} ${response.statusText}) for ${options.endpoint}`
    );
  }

  const json = (await response.json()) as {
    errors?: Record<string, string> | string[];
    paging?: { current: number; total: number };
    response?: T;
  };

  const hasErrors =
    (Array.isArray(json.errors) && json.errors.length > 0) ||
    (json.errors &&
      !Array.isArray(json.errors) &&
      Object.keys(json.errors).length > 0);

  if (hasErrors) {
    const serialized = JSON.stringify(json.errors);
    const lower = serialized.toLowerCase();
    if (lower.includes("free plans do not have access") || lower.includes("\"plan\"")) {
      throw new ApiPlanRestrictedError(
        `API-Football plan restriction on ${options.endpoint}: ${serialized}`
      );
    }
    if (lower.includes("ratelimit") || lower.includes("too many requests")) {
      throw new ApiRateLimitError(
        `API-Football rate limit hit on ${options.endpoint}: ${serialized}`
      );
    }
    throw new Error(`API-Football returned error: ${serialized}`);
  }

  const payload = (json.response ?? []) as T;
  const fetchedAt = await writeCache(
    options.cacheKey,
    options.endpoint,
    options.slateDate,
    payload,
    options.ttlHours
  );

  return {
    data: payload,
    paging: json.paging,
    fromCache: false,
    fetchedAt,
    budget,
  };
}

/**
 * Fetches all fixtures for a given WAT date (cached once per day: 24h TTL).
 */
export async function fetchDailyFixtures(
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/fixtures",
    params: { date: slateDate, timezone: "Africa/Lagos" },
    cacheKey: `fixtures:${slateDate}`,
    slateDate,
    ttlHours: 24,
  });
}

/**
 * Fetches league standings for a league/season (cached once per day: 24h TTL).
 */
export async function fetchLeagueStandings(
  leagueId: number,
  season: number,
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/standings",
    params: { league: leagueId, season },
    cacheKey: `standings:${leagueId}:${season}:${slateDate}`,
    slateDate,
    ttlHours: 24,
  });
}

/**
 * Fetches a team's last N finished fixtures for overall & home/away form (cached once per day).
 */
export async function fetchTeamLastFixtures(
  teamId: number,
  last: number = 10,
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/fixtures",
    params: { team: teamId, last, status: "FT" },
    cacheKey: `team_form:${teamId}:last_${last}:${slateDate}`,
    slateDate,
    ttlHours: 24,
  });
}

/**
 * Fetches Head-to-Head meetings for top candidate fixtures only (cached once per day).
 */
export async function fetchHeadToHead(
  homeTeamId: number,
  awayTeamId: number,
  slateDate: string = getWatDateString()
) {
  const pair = `${homeTeamId}-${awayTeamId}`;
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/fixtures/headtohead",
    params: { h2h: pair },
    cacheKey: `h2h:${pair}:${slateDate}`,
    slateDate,
    ttlHours: 24,
  });
}

/**
 * Fetches API-Football /predictions for a fixture (contains current-season home/away
 * goal averages, last-5 form, and H2H in 1 cached call — Free Plan friendly).
 */
export async function fetchFixturePredictions(
  fixtureId: number,
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/predictions",
    params: { fixture: fixtureId },
    cacheKey: `predictions:${fixtureId}:${slateDate}`,
    slateDate,
    ttlHours: 24,
  });
}

/**
 * Fetches pre-match odds across ALL fixtures globally for a given date (paginated, cached 6h).
 * Lets Stage 1 screen the ENTIRE world's slate purely by odds & probability in 2–4 API calls
 * with zero league bias.
 */
export async function fetchDailyOddsPage(
  slateDate: string = getWatDateString(),
  page: number = 1,
  bookmakerId?: number
) {
  const params: Record<string, string | number> = {
    date: slateDate,
    page,
  };
  if (typeof bookmakerId === "number") {
    params.bookmaker = bookmakerId;
  }
  const bmTag = typeof bookmakerId === "number" ? `bm_${bookmakerId}` : "all";
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/odds",
    params,
    cacheKey: `daily_odds:${slateDate}:${bmTag}:p${page}`,
    slateDate,
    ttlHours: 6,
  });
}

/**
 * Fetches pre-match odds for a specific league & date (cached 6h).
 * Guarantees top liquid leagues (e.g. Premier League, La Liga, Serie A, UCL)
 * are never missed due to global daily pagination cutoffs.
 */
export async function fetchLeagueDailyOdds(
  leagueId: number,
  season: number,
  slateDate: string = getWatDateString(),
  bookmakerId?: number
) {
  const params: Record<string, string | number> = {
    league: leagueId,
    season,
    date: slateDate,
  };
  if (typeof bookmakerId === "number") {
    params.bookmaker = bookmakerId;
  }
  const bmTag = typeof bookmakerId === "number" ? `bm_${bookmakerId}` : "all";
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/odds",
    params,
    cacheKey: `league_odds:${leagueId}:${season}:${slateDate}:${bmTag}`,
    slateDate,
    ttlHours: 6,
  });
}

/**
 * Fetches pre-match odds for top candidate fixtures only (cached 6h).
 */
export async function fetchFixtureOdds(
  fixtureId: number,
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/odds",
    params: { fixture: fixtureId },
    cacheKey: `odds:${fixtureId}:${slateDate}`,
    slateDate,
    ttlHours: 6,
  });
}

/**
 * Manual post-match score refresh for a single fixture (bypasses daily cache, still budget-guarded).
 */
export async function fetchFixtureScore(
  fixtureId: number,
  slateDate: string = getWatDateString()
) {
  return fetchFromApiFootball<unknown[]>({
    endpoint: "/fixtures",
    params: { id: fixtureId },
    cacheKey: `fixture_score:${fixtureId}`,
    slateDate,
    ttlHours: 0.05, // ~3 min short cache to prevent accidental double-clicks
    bypassCache: true,
  });
}
