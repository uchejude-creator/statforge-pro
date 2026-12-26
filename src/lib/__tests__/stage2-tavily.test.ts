import assert from "node:assert/strict";
import test from "node:test";
import { selectOptimalDailyPick } from "../poisson.ts";
import { evaluateTavilyResults, searchFixtureTeamNews } from "../tavily.ts";
import type { PickLeg } from "../../types/statforge.ts";

test("Tavily verifier preserves clickable sourceUrl + fetchedAt and classifies categories", () => {
  const fetchedAt = "2026-12-24T05:05:00.000Z";
  const result = evaluateTavilyResults({
    homeTeam: "Arsenal",
    awayTeam: "Brentford",
    fetchedAt,
    results: [
      {
        title: "Arsenal team news: Saka fit, no new injuries",
        url: "https://www.bbc.com/sport/football/articles/arsenal-team-news",
        content:
          "Arsenal manager confirmed Bukayo Saka is available with no fresh injuries ahead of Brentford clash.",
      },
      {
        title: "Brentford face 2-day turnaround after cup tie",
        url: "https://www.skysports.com/football/news/brentford-rest-days",
        content:
          "Brentford face a demanding 2-day turnaround after playing midweek, while referee Michael Oliver takes charge.",
      },
      {
        title: "Invalid result without URL should be ignored",
        url: "",
        content: "Arsenal injury update without URL",
      },
    ],
  });

  assert.equal(result.status, "verified");
  assert.equal(result.hasTwoDayTurnaround, true);
  assert.equal(result.notes.length, 2);
  for (const note of result.notes) {
    assert.ok(note.sourceUrl.startsWith("https://"));
    assert.equal(note.fetchedAt, fetchedAt);
  }
});

test("Missing critical injury/suspension/rotation confirmation flags unverified_caution and drops pick", () => {
  const fetchedAt = "2026-12-24T05:06:00.000Z";

  // Case A: Only generic club news, zero injury/suspension/rotation confirmation
  const missingCritical = evaluateTavilyResults({
    homeTeam: "Porto",
    awayTeam: "Braga",
    fetchedAt,
    results: [
      {
        title: "Porto stadium hosts holiday fan event",
        url: "https://www.reuters.com/sports/soccer/porto-event",
        content: "Porto unveiled a new stadium lighting display ahead of Braga visit.",
      },
    ],
  });
  assert.equal(missingCritical.status, "unverified_caution");

  // Case B: Unconfirmed late fitness test for key injury
  const lateDoubt = evaluateTavilyResults({
    homeTeam: "Porto",
    awayTeam: "Braga",
    fetchedAt,
    results: [
      {
        title: "Porto striker faces late fitness test",
        url: "https://www.espn.com/soccer/porto-injury-doubt",
        content:
          "Porto top scorer faces a late fitness test with an injury doubt before Braga.",
      },
    ],
  });
  assert.equal(lateDoubt.status, "unverified_caution");

  // Verify selectOptimalDailyPick drops legs flagged as unverified_caution
  const leg: PickLeg = {
    fixtureId: 999,
    leagueId: 94,
    leagueName: "Primeira Liga",
    leagueCountry: "Portugal",
    kickoffUtc: "2026-12-24T19:00:00Z",
    homeTeam: "Porto",
    awayTeam: "Braga",
    marketCode: "DNB_HOME",
    marketLabel: "Draw No Bet — Home",
    decimalOdds: 1.65,
    rawImpliedProb: 0.6061,
    fairImpliedProb: 0.58,
    modelProb: 0.68,
    edgePercent: 10.0,
    confidenceScore: 84,
    expectedHomeGoals: 1.9,
    expectedAwayGoals: 0.9,
    h2h: { meetingsCount: 3, bttsCount: 1, bttsRate: 33.3, insufficient: false, recentScores: [] },
    bttsDowngraded: false,
    newsStatus: lateDoubt.status,
    newsNotes: lateDoubt.notes,
    legStatus: "pending",
    finalHomeGoals: null,
    finalAwayGoals: null,
  };

  const card = selectOptimalDailyPick({
    slateDate: "2026-12-24",
    candidates: [leg],
    isMock: false,
  });
  assert.equal(card.pickType, "no_pick");
});

test("Tavily failure without API key returns unavailable with zero fallback notes", async () => {
  const prev = process.env.TAVILY_API_KEY;
  delete process.env.TAVILY_API_KEY;

  const res = await searchFixtureTeamNews({
    homeTeam: "Inter",
    awayTeam: "Lazio",
    leagueName: "Serie A",
    slateDate: "2026-12-24",
  });

  if (prev !== undefined) process.env.TAVILY_API_KEY = prev;

  assert.equal(res.status, "unavailable");
  assert.equal(res.notes.length, 0);
  assert.equal(res.cautionReason, "News check unavailable");
});

test("Tavily verifier rejects non-football company profiles and tavily.com knowledge pages", () => {
  const fetchedAt = "2026-12-26T10:35:00.000Z";
  const result = evaluateTavilyResults({
    homeTeam: "Spartans",
    awayTeam: "Edinburgh City",
    fetchedAt,
    results: [
      {
        title: "Spartans Gym",
        url: "https://tavily.com/knowledge/company/HrVkOkORoQBN",
        content:
          "Spartans Gym and Fitness. Industry: Wellness and Fitness Services.",
      },
      {
        title: "EDINBURGH CITY LTD.",
        url: "https://example.com/companies/edinburgh-city-ltd",
        content: "Medical Practices Headquarters: Edinburgh, United Kingdom.",
      },
    ],
  });

  assert.equal(result.status, "unverified_caution");
  assert.equal(result.notes.length, 0);
});
