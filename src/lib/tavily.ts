import type {
  NewsVerificationStatus,
  VerifiedNewsNote,
} from "../types/statforge.ts";

export interface RawTavilyResult {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
}

export interface FixtureNewsVerification {
  status: NewsVerificationStatus;
  notes: VerifiedNewsNote[];
  hasTwoDayTurnaround: boolean;
  cautionReason: string | null;
}

const EXCLUDED_DOMAINS = [
  "reddit.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "pinterest.com",
  "tavily.com",
  "linkedin.com",
  "crunchbase.com",
  "zoominfo.com",
  "bloomberg.com",
];

const FOOTBALL_CONTEXT_PATTERN =
  /\b(football|soccer|match|fixture|lineup|starting xi|predicted xi|squad|manager|coach|striker|midfielder|defender|goalkeeper|keeper|goal|goals|league|premiership|championship|cup|derby|stadium|suspended|suspension|red card|yellow card|hamstring|ankle|knee|calf|groin|injury news|team news|preview|h2h|head[- ]to[- ]head|kickoff|kick-off)\b/i;

const CRITICAL_CATEGORIES = new Set<VerifiedNewsNote["category"]>([
  "injury",
  "suspension",
  "rotation",
]);

function isValidHttpUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function classifyNoteCategory(text: string): {
  category: VerifiedNewsNote["category"];
  isCritical: boolean;
  isTwoDayTurnaround: boolean;
  isUnconfirmedCritical: boolean;
  isSevereMatchRisk: boolean;
} {
  const lower = text.toLowerCase();

  const isTwoDayTurnaround =
    /\b(2[- ]day|48[- ]hour|two[- ]day)\s+(turnaround|rest|gap|break)\b/.test(
      lower
    ) || /\bplayed\s+(2|two)\s+days\s+ago\b/.test(lower);

  const isUnconfirmedCritical =
    /\b(late fitness test|awaiting scan|touch and go|unconfirmed lineup|injury doubt|assessed late|major doubt|heavy rotation expected|mass rotation|injury crisis)\b/.test(
      lower
    );

  const isSevereMatchRisk =
    /\b(unconfirmed lineup|heavy rotation expected|mass rotation|match postponed|pitch inspection)\b/.test(
      lower
    );

  if (/\b(suspended|suspension|red card|ban|yellow card accumulation)\b/.test(lower)) {
    return {
      category: "suspension",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
      isSevereMatchRisk,
    };
  }

  if (/\b(injur|ruled out|hamstring|knee|ankle|fitness|sidelined|absent|miss the match|unavailable|fit to play|available)\b/.test(lower)) {
    return {
      category: "injury",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
      isSevereMatchRisk,
    };
  }

  if (/\b(rotation|rotate|rested|resting key|second[- ]string|starting xi|predicted lineup|predicted xi|lineup|team news|squad)\b/.test(lower)) {
    return {
      category: "rotation",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
      isSevereMatchRisk,
    };
  }

  if (isTwoDayTurnaround || /\b(rest days|fixture congestion|fatigue|turnaround)\b/.test(lower)) {
    return {
      category: "rest_days",
      isCritical: isTwoDayTurnaround,
      isTwoDayTurnaround,
      isUnconfirmedCritical: false,
      isSevereMatchRisk: false,
    };
  }

  if (/\b(storm|heavy rain|snow|pitch inspection|weather warning|high winds|waterlogged|postpon)\b/.test(lower)) {
    return {
      category: "weather",
      isCritical: false,
      isTwoDayTurnaround: false,
      isUnconfirmedCritical: false,
      isSevereMatchRisk,
    };
  }

  if (/\b(referee|official|cards per game|strict official|var)\b/.test(lower)) {
    return {
      category: "referee",
      isCritical: false,
      isTwoDayTurnaround: false,
      isUnconfirmedCritical: false,
      isSevereMatchRisk: false,
    };
  }

  return {
    category: "club_news",
    isCritical: false,
    isTwoDayTurnaround: false,
    isUnconfirmedCritical: false,
    isSevereMatchRisk: false,
  };
}

function buildGroundedSnippet(content: string, maxLen: number = 190): string {
  const cleaned = content.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

const TEAM_STOP_WORDS = new Set([
  "fc",
  "cf",
  "sc",
  "ac",
  "as",
  "sv",
  "kv",
  "bk",
  "sk",
  "fk",
  "cd",
  "ud",
  "sd",
  "rc",
  "utd",
  "united",
  "city",
  "town",
  "athletic",
  "club",
  "real",
  "st",
  "de",
  "la",
  "el",
  "al",
  "vfl",
  "vfb",
  "rb",
  "tsg",
]);

function matchesTeamName(textLower: string, teamName: string): boolean {
  const full = teamName.trim().toLowerCase();
  if (!full) return false;
  if (textLower.includes(full)) return true;

  const tokens = full
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !TEAM_STOP_WORDS.has(t));

  return tokens.some((token) => textLower.includes(token));
}

/**
 * Pure parser & verifier for Tavily results.
 * Strictly preserves clickable sourceUrl + fetchedAt timestamp on every note.
 * Enforces the rule: only missing critical injury/suspension/rotation confirmation
 * flags "unverified_caution" (which drops the match from the final pick card).
 */
export function evaluateTavilyResults(params: {
  results: RawTavilyResult[];
  homeTeam: string;
  awayTeam: string;
  fetchedAt: string;
}): FixtureNewsVerification {
  const seenUrls = new Set<string>();
  const notes: VerifiedNewsNote[] = [];
  let hasCriticalConfirmation = false;
  let hasSevereMatchRisk = false;
  let hasTwoDayTurnaround = false;

  for (const item of params.results) {
    if (!isValidHttpUrl(item.url)) continue;
    if (seenUrls.has(item.url)) continue;

    const hostname = new URL(item.url).hostname.toLowerCase();
    if (
      EXCLUDED_DOMAINS.some(
        (d) => hostname === d || hostname.endsWith(`.${d}`)
      )
    ) {
      continue;
    }

    const title = (item.title ?? "").trim();
    const content = (item.content ?? "").trim();
    if (!content && !title) continue;

    const combined = `${title} ${content}`;
    const combinedLower = combined.toLowerCase();

    // Require genuine football/match context so company profiles (e.g., "Spartans Gym")
    // or non-sport pages can never pass as verified team news.
    if (!FOOTBALL_CONTEXT_PATTERN.test(combinedLower)) continue;

    // Require relevance to at least one of the two teams (handles suffixes like "KV", "Utd", "FC")
    const mentionsTeam =
      matchesTeamName(combinedLower, params.homeTeam) ||
      matchesTeamName(combinedLower, params.awayTeam);
    if (!mentionsTeam) continue;

    const classification = classifyNoteCategory(combined);
    if (classification.isTwoDayTurnaround) {
      hasTwoDayTurnaround = true;
    }
    if (classification.isSevereMatchRisk) {
      hasSevereMatchRisk = true;
    }

    if (CRITICAL_CATEGORIES.has(classification.category)) {
      if (!classification.isUnconfirmedCritical) {
        hasCriticalConfirmation = true;
      }
    }

    seenUrls.add(item.url);
    notes.push({
      category: classification.category,
      summary: buildGroundedSnippet(content || title),
      sourceUrl: item.url,
      sourceTitle: title || new URL(item.url).hostname,
      fetchedAt: params.fetchedAt,
      isCritical: classification.isCritical || classification.isUnconfirmedCritical,
    });

    if (notes.length >= 5) break;
  }

  // Rule 5: Only missing critical injury/suspension/rotation confirmation (or severe
  // match-level lineup/postponement uncertainty) flags "Unverified news — caution".
  if (!hasCriticalConfirmation || hasSevereMatchRisk) {
    const cautionReason = hasSevereMatchRisk
      ? "Unverified news — caution: Critical lineup rotation or match condition remains unconfirmed."
      : "Unverified news — caution: Missing confirmed injury, suspension, or lineup news from reliable sources.";

    return {
      status: "unverified_caution",
      notes,
      hasTwoDayTurnaround,
      cautionReason,
    };
  }

  return {
    status: "verified",
    notes,
    hasTwoDayTurnaround,
    cautionReason: null,
  };
}

/**
 * Executes a single server-side Tavily search for a Stage 1 finalist fixture.
 * Never invents fallback text — returns status='unavailable' on any API/config failure.
 */
export async function searchFixtureTeamNews(params: {
  homeTeam: string;
  awayTeam: string;
  leagueName: string;
  slateDate: string;
}): Promise<FixtureNewsVerification> {
  if (typeof window !== "undefined") {
    throw new Error("searchFixtureTeamNews() must only run on the server.");
  }

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    return {
      status: "unavailable",
      notes: [],
      hasTwoDayTurnaround: false,
      cautionReason: "News check unavailable",
    };
  }

  const fetchedAt = new Date().toISOString();
  // Keep query natural (no rigid quotes or ISO date strings that miss preview articles)
  const query = `${params.homeTeam} vs ${params.awayTeam} ${params.leagueName} team news injuries predicted lineup`;

  const runSearch = async (topic: "news" | "general") => {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        topic,
        days: 4,
        max_results: 6,
        exclude_domains: EXCLUDED_DOMAINS,
        include_answer: false,
      }),
      cache: "no-store",
    });

    if (!response.ok) return null;
    const payload = (await response.json()) as { results?: RawTavilyResult[] };
    return Array.isArray(payload.results) ? payload.results : [];
  };

  try {
    const newsResults = await runSearch("news");
    if (newsResults === null) {
      return {
        status: "unavailable",
        notes: [],
        hasTwoDayTurnaround: false,
        cautionReason: "News check unavailable",
      };
    }

    const newsEval = evaluateTavilyResults({
      results: newsResults,
      homeTeam: params.homeTeam,
      awayTeam: params.awayTeam,
      fetchedAt,
    });

    if (newsEval.status === "verified") {
      return newsEval;
    }

    // Fallback to general web index (catches BBC/Sky/SportsMole match previews not in news feed)
    const generalResults = await runSearch("general");
    if (generalResults && generalResults.length > 0) {
      const merged = [...newsResults, ...generalResults];
      return evaluateTavilyResults({
        results: merged,
        homeTeam: params.homeTeam,
        awayTeam: params.awayTeam,
        fetchedAt,
      });
    }

    return newsEval;
  } catch {
    return {
      status: "unavailable",
      notes: [],
      hasTwoDayTurnaround: false,
      cautionReason: "News check unavailable",
    };
  }
}
