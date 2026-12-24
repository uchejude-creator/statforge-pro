"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  Calendar,
  Database,
  Gauge,
  RefreshCw,
} from "lucide-react";
import { AlternativePicksPanel } from "@/components/AlternativePicksPanel";
import { useMockMode } from "@/components/MockModeProvider";
import { OddsCalculator } from "@/components/OddsCalculator";
import { PickCard } from "@/components/PickCard";
import { MOCK_BUDGET_STATUS, MOCK_TODAY_PICK } from "@/lib/mock-data";
import type { ApiBudgetStatus, DailyPickCard } from "@/types/statforge";

interface LivePicksPayload {
  ok: boolean;
  slateDate: string;
  supabaseConfigured: boolean;
  todayPick: DailyPickCard | null;
  budget: ApiBudgetStatus;
  error?: string;
}

export function DashboardClient() {
  const { mockMode, setMockMode } = useMockMode();
  const [liveData, setLiveData] = useState<LivePicksPayload | null>(null);
  const [hasLoadedLive, setHasLoadedLive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [calcOverrideOdds, setCalcOverrideOdds] = useState<number | null>(null);

  const fetchLiveData = useCallback(async () => {
    try {
      const res = await fetch("/api/picks", { cache: "no-store" });
      const json = (await res.json()) as LivePicksPayload;
      setLiveData(json);
    } catch {
      setLiveData(null);
    } finally {
      setHasLoadedLive(true);
    }
  }, []);

  useEffect(() => {
    if (mockMode) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/picks", { cache: "no-store" });
        const json = (await res.json()) as LivePicksPayload;
        if (!cancelled) setLiveData(json);
      } catch {
        if (!cancelled) setLiveData(null);
      } finally {
        if (!cancelled) setHasLoadedLive(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mockMode]);

  const loading = !mockMode && !hasLoadedLive;

  const handleRefreshScores = async () => {
    if (mockMode) return;
    setRefreshing(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/results/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        ok: boolean;
        checkedFixtures?: number;
        error?: string;
      };
      if (!json.ok) {
        setFeedback(json.error ?? "Unable to refresh scores.");
      } else {
        setFeedback(
          `Checked ${json.checkedFixtures ?? 0} pending fixture(s) via API-Football.`
        );
        await fetchLiveData();
      }
    } catch {
      setFeedback("Network error while refreshing scores.");
    } finally {
      setRefreshing(false);
    }
  };

  const slateDate = mockMode
    ? MOCK_TODAY_PICK.slateDate
    : (liveData?.slateDate ?? "Data unavailable");

  const activePick: DailyPickCard | null = mockMode
    ? MOCK_TODAY_PICK
    : (liveData?.todayPick ?? null);

  const budget: ApiBudgetStatus | null = mockMode
    ? MOCK_BUDGET_STATUS
    : (liveData?.budget ?? null);

  const budgetPct = budget
    ? Math.min(100, Math.round((budget.requestsUsed / budget.dailyLimit) * 100))
    : 0;

  const leg1Odds = calcOverrideOdds ?? activePick?.legs[0]?.decimalOdds ?? 1.36;
  const leg2Odds = activePick?.legs[1]?.decimalOdds ?? 1.38;
  const alternatives = activePick?.alternatives ?? [];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6 sm:py-8">
      {/* Top Telemetry & Manual Score Refresh Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-3.5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Calendar className="h-3.5 w-3.5 text-emerald-400" />
            <span>Slate Date (Africa/Lagos WAT)</span>
          </div>
          <div className="mt-1.5 font-mono text-lg font-bold text-white">
            {slateDate}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Daily cron scheduled at 06:00 WAT
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Gauge className="h-3.5 w-3.5 text-emerald-400" />
              API-Football Budget Guard
            </span>
            <span className="font-mono text-[11px] text-slate-300">
              {budget
                ? `${budget.requestsUsed} / ${budget.dailyLimit}`
                : "Data unavailable"}
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${
                budgetPct >= 85
                  ? "bg-rose-500"
                  : budgetPct >= 65
                    ? "bg-amber-400"
                    : "bg-emerald-400"
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            {budget
              ? `${budget.remaining} requests remaining today (daily cache active)`
              : "Data unavailable"}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#111827] p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
              Post-Match Verification
            </span>
            <Link
              href="/results"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 hover:underline"
            >
              <BarChart3 className="h-3 w-3" />
              Tracker
            </Link>
          </div>
          <button
            type="button"
            disabled={mockMode || refreshing}
            onClick={handleRefreshScores}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:border-emerald-500/50 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            <span>
              {mockMode
                ? "Refresh Score (Live Only)"
                : refreshing
                  ? "Checking Results…"
                  : "Refresh Score"}
            </span>
          </button>
          <div className="mt-1 text-[10px] text-slate-500">
            Manual check protects the 100 req/day quota.
          </div>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-2.5 text-xs text-slate-200">
          {feedback}
        </div>
      )}

      {/* Main Pick Card + Alternative Single Picks Side Rail */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(290px,1fr)]">
        <div className="space-y-6">
          {loading ? (
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center text-sm text-slate-400">
              Loading verified daily slate…
            </div>
          ) : activePick ? (
            <PickCard pick={activePick} />
          ) : (
            <section className="rounded-2xl border border-slate-800 bg-[#111827] p-6 text-center sm:p-8">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-400">
                <Database className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-white">
                Data unavailable for {slateDate}
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-slate-400">
                {liveData && !liveData.supabaseConfigured
                  ? "Live Mode requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, API_FOOTBALL_KEY, and TAVILY_API_KEY configured on the server. Zero placeholder picks are shown in Live Mode."
                  : "No verified pick has been generated yet for today's slate. The scheduled cron runs daily at 06:00 WAT (05:00 UTC)."}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setMockMode(true)}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                >
                  Preview with Mock Mode
                </button>
                <Link
                  href="/results"
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                >
                  View Results Tracker
                </Link>
              </div>
            </section>
          )}

          {/* Interactive 2-Leg Combined Odds Calculator */}
          <OddsCalculator
            key={`${leg1Odds}-${leg2Odds}`}
            initialLeg1Odds={leg1Odds}
            initialLeg2Odds={leg2Odds}
          />
        </div>

        {/* Secondary Side Rail: Individual Alternative Single Picks */}
        <AlternativePicksPanel
          alternatives={alternatives}
          onLoadOdds={(odds) => setCalcOverrideOdds(odds)}
        />
      </div>
    </div>
  );
}
