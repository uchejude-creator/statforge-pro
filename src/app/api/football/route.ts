import { NextRequest, NextResponse } from "next/server";
import {
  ApiBudgetExceededError,
  ApiFootballConfigError,
  fetchDailyFixtures,
  fetchDailyOddsPage,
  fetchFixtureOdds,
  fetchFixturePredictions,
  fetchFixtureScore,
  fetchHeadToHead,
  fetchLeagueStandings,
  fetchTeamLastFixtures,
  getApiBudgetStatus,
} from "@/lib/api-football";
import { getWatDateString } from "@/lib/time";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action") ?? "budget";
  const slateDate = searchParams.get("date") ?? getWatDateString();

  try {
    switch (action) {
      case "budget": {
        const budget = await getApiBudgetStatus(slateDate);
        return NextResponse.json({ ok: true, budget });
      }

      case "fixtures": {
        const result = await fetchDailyFixtures(slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "standings": {
        const leagueId = Number(searchParams.get("league"));
        const season = Number(searchParams.get("season"));
        if (!Number.isInteger(leagueId) || !Number.isInteger(season)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'league' and 'season' are required." },
            { status: 400 }
          );
        }
        const result = await fetchLeagueStandings(leagueId, season, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "form": {
        const teamId = Number(searchParams.get("team"));
        const last = Math.min(10, Math.max(1, Number(searchParams.get("last") ?? 10)));
        if (!Number.isInteger(teamId)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'team' is required." },
            { status: 400 }
          );
        }
        const result = await fetchTeamLastFixtures(teamId, last, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "h2h": {
        const homeId = Number(searchParams.get("home"));
        const awayId = Number(searchParams.get("away"));
        if (!Number.isInteger(homeId) || !Number.isInteger(awayId)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'home' and 'away' team IDs are required." },
            { status: 400 }
          );
        }
        const result = await fetchHeadToHead(homeId, awayId, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "predictions": {
        const fixtureId = Number(searchParams.get("fixture"));
        if (!Number.isInteger(fixtureId)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'fixture' ID is required." },
            { status: 400 }
          );
        }
        const result = await fetchFixturePredictions(fixtureId, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "daily_odds": {
        const page = Math.max(1, Number(searchParams.get("page") ?? 1));
        const bmParam = searchParams.get("bookmaker");
        const bookmakerId = bmParam ? Number(bmParam) : undefined;
        const result = await fetchDailyOddsPage(
          slateDate,
          page,
          Number.isInteger(bookmakerId) ? bookmakerId : undefined
        );
        return NextResponse.json({ ok: true, ...result });
      }

      case "odds": {
        const fixtureId = Number(searchParams.get("fixture"));
        if (!Number.isInteger(fixtureId)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'fixture' ID is required." },
            { status: 400 }
          );
        }
        const result = await fetchFixtureOdds(fixtureId, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      case "score": {
        const fixtureId = Number(searchParams.get("fixture"));
        if (!Number.isInteger(fixtureId)) {
          return NextResponse.json(
            { ok: false, error: "Valid integer 'fixture' ID is required." },
            { status: 400 }
          );
        }
        const result = await fetchFixtureScore(fixtureId, slateDate);
        return NextResponse.json({ ok: true, ...result });
      }

      default:
        return NextResponse.json(
          {
            ok: false,
            error: `Unsupported action '${action}'. Use budget, fixtures, standings, form, h2h, odds, or score.`,
          },
          { status: 400 }
        );
    }
  } catch (error) {
    if (error instanceof ApiBudgetExceededError) {
      return NextResponse.json(
        {
          ok: false,
          code: "BUDGET_EXCEEDED",
          error: error.message,
          requestsUsed: error.requestsUsed,
          dailyLimit: error.dailyLimit,
        },
        { status: 429 }
      );
    }

    if (error instanceof ApiFootballConfigError) {
      return NextResponse.json(
        {
          ok: false,
          code: "MISSING_CONFIG",
          error: error.message,
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error ? error.message : "Unexpected proxy error.",
      },
      { status: 500 }
    );
  }
}
