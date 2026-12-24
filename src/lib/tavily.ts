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
];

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
} {
  const lower = text.toLowerCase();

  const isTwoDayTurnaround =
    /\b(2[- ]day|48[- ]hour|two[- ]day)\s+(turnaround|rest|gap|break)\b/.test(
      lower
    ) || /\bplayed\s+(2|two)\s+days\s+ago\b/.test(lower);

  const isUnconfirmedCritical =
    /\b(late fitness test|awaiting scan|doubtful|touch and go|unconfirmed lineup|injury doubt|assessed late|major doubt|fitness concern|heavy rotation expected)\b/.test(
      lower
    );

  if (/\b(suspended|suspension|red card|ban|yellow card accumulation)\b/.test(lower)) {
    return {
      category: "suspension",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
    };
  }

  if (/\b(injur|ruled out|hamstring|knee|ankle|fitness|sidelined|absent|miss the match|unavailable)\b/.test(lower)) {
    return {
      category: "injury",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
    };
  }

  if (/\b(rotation|rotate|rested|resting key|second[- ]string|starting xi|predicted lineup|team news)\b/.test(lower)) {
    return {
      category: "rotation",
      isCritical: true,
      isTwoDayTurnaround,
      isUnconfirmedCritical,
    };
  }

  if (isTwoDayTurnaround || /\b(rest days|fixture congestion|fatigue|turnaround)\b/.test(lower)) {
    return {
      category: "rest_days",
      isCritical: isTwoDayTurnaround,
      isTwoDayTurnaround,
      isUnconfirmedCritical: false,
    };
  }

  if (/\b(storm|heavy rain|snow|pitch inspection|weather warning|high winds|waterlogged|postpon)\b/.test(lower)) {
    return {
      category: "weather",
      isCritical: false,
      isTwoDayTurnaround: false,
      isUnconfirmedCritical: false,
    };
  }

  if (/\b(referee|official|cards per game|strict official|var)\b/.test(lower)) {
    return {
      category: "referee",
      isCritical: false,
      isTwoDayTurnaround: false,
      isUnconfirmedCritical: false,
    };
  }

  return {
    category: "club_news",
    isCritical: false,
    isTwoDayTurnaround: false,
    isUnconfirmedCritical: false,
  };
}

function buildGroundedSnippet(content: string, maxLen: number = 190): string {
  const cleaned = content.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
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
  let hasUnconfirmedCriticalRisk = false;
  let hasTwoDayTurnaround = false;

  const homeLower = params.homeTeam.toLowerCase();
  const awayLower = params.awayTeam.toLowerCase();

  for (const item of params.results) {
    if (!isValidHttpUrl(item.url)) continue;
    if (seenUrls.has(item.url)) continue;

    const title = (item.title ?? "").trim();
    const content = (item.content ?? "").trim();
    if (!content && !title) continue;

    const combined = `${title} ${content}`;
    const combinedLower = combined.toLowerCase();

    // Require relevance to at least one of the two teams
    const mentionsTeam =
      combinedLower.includes(homeLower) || combinedLower.includes(awayLower);
    if (!mentionsTeam) continue;

    const classification = classifyNoteCategory(combined);
    if (classification.isTwoDayTurnaround) {
      hasTwoDayTurnaround = true;
    }

    if (CRITICAL_CATEGORIES.has(classification.category)) {
      if (classification.isUnconfirmedCritical) {
        hasUnconfirmedCriticalRisk = true;
      } else {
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

  // Rule 5: Only missing critical injury/suspension/rotation confirmation flags
  // "Unverified news — caution" and drops the match from the final pick card.
  if (!hasCriticalConfirmation || hasUnconfirmedCriticalRisk) {
    const cautionReason = hasUnconfirmedCriticalRisk
      ? "Unverified news — caution: Critical injury, suspension, or lineup rotation remains unconfirmed."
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
  const query = `"${params.homeTeam}" "${params.awayTeam}" ${params.leagueName} team news injuries suspensions predicted starting XI lineup rotation key players form referee weather ${params.slateDate}`;

  try {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        topic: "news",
        days: 3,
        max_results: 6,
        exclude_domains: EXCLUDED_DOMAINS,
        include_answer: false,
      }),
      cache: "no-store",
    });

    if (!response.ok) {
      return {
        status: "unavailable",
        notes: [],
        hasTwoDayTurnaround: false,
        cautionReason: "News check unavailable",
      };
    }

    const payload = (await response.json()) as {
      results?: RawTavilyResult[];
    };

    return evaluateTavilyResults({
      results: Array.isArray(payload.results) ? payload.results : [],
      homeTeam: params.homeTeam,
      awayTeam: params.awayTeam,
      fetchedAt,
    });
  } catch {
    return {
      status: "unavailable",
      notes: [],
      hasTwoDayTurnaround: false,
      cautionReason: "News check unavailable",
    };
  }
}
