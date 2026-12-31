import { NextRequest, NextResponse } from "next/server";
import {
  ApiBudgetExceededError,
  ApiFootballConfigError,
} from "@/lib/api-football";
import { runFullDailyPipeline } from "@/lib/daily-pipeline";
import { getWatDateString } from "@/lib/time";

export const maxDuration = 300;

function isAuthorizedCron(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return true;
  }
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${cronSecret}`;
}

async function handleDailySlateCron(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized cron trigger." },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const slateDate = searchParams.get("date") ?? getWatDateString();

  try {
    const output = await runFullDailyPipeline(slateDate);

    return NextResponse.json({
      ok: true,
      slateDate: output.slateDate,
      fixturesEvaluated: output.fixturesEvaluated,
      stage1FinalistsCount: output.stage1FinalistsCount,
      pickType: output.pickCard.pickType,
      combinedOdds: output.pickCard.combinedOdds,
      persistedToSupabase: output.persistedToSupabase,
      budget: output.budget,
    });
  } catch (error) {
    if (error instanceof ApiBudgetExceededError) {
      return NextResponse.json(
        { ok: false, code: "BUDGET_EXCEEDED", error: error.message },
        { status: 429 }
      );
    }
    if (error instanceof ApiFootballConfigError) {
      return NextResponse.json(
        { ok: false, code: "MISSING_CONFIG", error: error.message },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Daily slate pipeline execution failed.",
      },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleDailySlateCron(request);
}

export async function POST(request: NextRequest) {
  return handleDailySlateCron(request);
}
