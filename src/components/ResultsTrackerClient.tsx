"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Database,
  Layers,
  MinusCircle,
  RefreshCw,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { useMockMode } from "@/components/MockModeProvider";
import { MOCK_HISTORY, MOCK_KPIS } from "@/lib/mock-data";
import { computeAlternativeSinglesKPIs } from "@/lib/settlement";
import { formatWatKickoff } from "@/lib/time";
import type {
  DailyPickCard,
  PickLeg,
  SettlementStatus,
  TrackerKPIs,
} from "@/types/statforge";

interface LiveResultsPayload {
  ok: boolean;
  supabaseConfigured: boolean;
  history: DailyPickCard[];
  kpis: TrackerKPIs;
  alternativeKpis?: TrackerKPIs;
}

const EMPTY_KPIS: TrackerKPIs = {
  totalSettled: 0,
  won: 0,
  lost: 0,
  pushVoid: 0,
  pending: 0,
  hitRatePercent: null,
  averageOdds: null,
  averageClvPercent: null,
};

function statusBadge(status: SettlementStatus) {
  switch (status) {
    case "won":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          Won
        </span>
      );
    case "lost":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
          <XCircle className="h-3 w-3" />
          Lost
        </span>
      );
    case "push_void":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-500/40 bg-slate-600/20 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300">
          <MinusCircle className="h-3 w-3" />
          Push / Void
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
          <Clock className="h-3 w-3" />
          Pending
        </span>
      );
  }
}

export function ResultsTrackerClient() {
  const { mockMode, setMockMode } = useMockMode();
  const [liveData, setLiveData] = useState<LiveResultsPayload | null>(null);
  const [hasLoadedLive, setHasLoadedLive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<"all" | SettlementStatus>("all");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [clvInputs, setClvInputs] = useState<Record<string, string>>({});

  const loadResults = useCallback(async () => {
    try {
      const res = await fetch("/api/picks", { cache: "no-store" });
      const json = (await res.json()) as LiveResultsPayload;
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
        const json = (await res.json()) as LiveResultsPayload;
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
        setFeedback(json.error ?? "Score refresh failed.");
      } else {
        setFeedback(
          `Updated ${json.checkedFixtures ?? 0} pending fixture(s) from API-Football.`
        );
        await loadResults();
      }
    } catch {
      setFeedback("Network error while refreshing scores.");
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveClv = async (pickId: string) => {
    const raw = clvInputs[pickId];
    const parsed = Number.parseFloat(raw ?? "");
    if (!Number.isFinite(parsed) || parsed <= 1.01) {
      setFeedback("Enter valid decimal closing odds (> 1.01) to compute CLV.");
      return;
    }

    try {
      const res = await fetch("/api/results/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pickId, clvOdds: parsed }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!json.ok) {
        setFeedback(json.error ?? "Unable to save CLV.");
      } else {
        setFeedback("Closing Line Value saved.");
        await loadResults();
      }
    } catch {
      setFeedback("Network error while saving CLV.");
    }
  };

  const kpis: TrackerKPIs = mockMode
    ? MOCK_KPIS
    : (liveData?.kpis ?? EMPTY_KPIS);

  const allHistory: DailyPickCard[] = mockMode
    ? MOCK_HISTORY
    : (liveData?.history ?? []);

  const alternativeKpis: TrackerKPIs = mockMode
    ? computeAlternativeSinglesKPIs(
        MOCK_HISTORY.map((p) => ({ ...p, isMock: false }))
      )
    : (liveData?.alternativeKpis ?? computeAlternativeSinglesKPIs(allHistory));

  const alternativeSinglesEntries: Array<{ slateDate: string; leg: PickLeg }> =
    allHistory.flatMap((pick) =>
      (pick.alternatives ?? []).map((leg) => ({
        slateDate: pick.slateDate,
        leg,
      }))
    );

  const filteredAlternatives =
    filter === "all"
      ? alternativeSinglesEntries
      : alternativeSinglesEntries.filter((e) => e.leg.legStatus === filter);

  const filteredHistory =
    filter === "all"
      ? allHistory
      : allHistory.filter((p) => p.status === filter);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6 sm:py-8">
      {/* Header + Manual Score Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Results Tracker &amp; KPIs
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Persistent Supabase ledger tracking Won, Lost, Push/Void (DNB / AH 0
            at 1.00x), Pending, Hit Rate %, Average Odds, and CLV.
          </p>
        </div>

        <button
          type="button"
          disabled={mockMode || refreshing}
          onClick={handleRefreshScores}
          className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>
            {mockMode
              ? "Refresh Score (Live Only)"
              : refreshing
                ? "Refreshing…"
                : "Refresh Pending Scores"}
          </span>
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-2.5 text-xs text-slate-200">
          {feedback}
        </div>
      )}

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Hit Rate</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
            {kpis.hitRatePercent !== null
              ? `${kpis.hitRatePercent.toFixed(1)}%`
              : "Data unavailable"}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Won / (Won + Lost)
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Record Ledger</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-xs font-bold">
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
              {kpis.won}W
            </span>
            <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
              {kpis.lost}L
            </span>
            <span className="rounded bg-slate-700/60 px-2 py-0.5 text-slate-300">
              {kpis.pushVoid}P
            </span>
            <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
              {kpis.pending} Open
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            {kpis.totalSettled} settled pick(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="text-xs text-slate-400">Average Odds</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white">
            {kpis.averageOdds !== null
              ? `${kpis.averageOdds.toFixed(2)}x`
              : "Data unavailable"}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Target band: 2.00 – 3.00
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            <span>Average CLV</span>
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-white">
            {kpis.averageClvPercent !== null
              ? `${kpis.averageClvPercent >= 0 ? "+" : ""}${kpis.averageClvPercent.toFixed(2)}%`
              : "Data unavailable"}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Optional closing line value
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["all", "All"],
            ["pending", "Pending"],
            ["won", "Won"],
            ["lost", "Lost"],
            ["push_void", "Push / Void"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              filter === key
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Daily Picks Section Label */}
      <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-white">
            Main Daily Picks — Results Ledger
          </h2>
          <p className="text-[11px] text-slate-400">
            Official 2.00 – 3.00 main daily single or 2-leg combo results (separate from Alternative Singles)
          </p>
        </div>
      </div>

      {/* History List */}
      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center text-sm text-slate-400">
          Loading persistent pick history…
        </div>
      ) : filteredHistory.length === 0 ? (
        <section className="rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center">
          <Database className="mx-auto h-8 w-8 text-slate-500" />
          <h2 className="mt-3 text-base font-bold text-white">
            No live picks recorded yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-400">
            {liveData && !liveData.supabaseConfigured
              ? "Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to persist daily picks and settlement results."
              : "Settled and pending live picks from the 06:00 WAT daily pipeline will appear here automatically."}
          </p>
          {!mockMode && (
            <button
              type="button"
              onClick={() => setMockMode(true)}
              className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              Preview Sample Tracker in Mock Mode
            </button>
          )}
        </section>
      ) : (
        <div className="space-y-3">
          {filteredHistory.map((pick) => (
            <article
              key={pick.id ?? pick.slateDate}
              className="rounded-xl border border-slate-800 bg-[#111827] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-white">
                    {pick.slateDate}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                    {pick.pickType === "combo"
                      ? "2-Leg Combo"
                      : pick.pickType === "single"
                        ? "Single"
                        : "No Pick"}
                  </span>
                  {statusBadge(pick.status)}
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span className="text-slate-500">Taken: </span>
                    <span className="font-mono font-bold text-white">
                      {pick.combinedOdds !== null
                        ? `${pick.combinedOdds.toFixed(2)}x`
                        : "—"}
                    </span>
                  </div>
                  {pick.settledOdds !== null && (
                    <div>
                      <span className="text-slate-500">Settled: </span>
                      <span className="font-mono font-bold text-emerald-400">
                        {pick.settledOdds.toFixed(2)}x
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-500">CLV: </span>
                    <span
                      className={`font-mono font-bold ${
                        pick.clvPercent !== null && pick.clvPercent >= 0
                          ? "text-emerald-400"
                          : "text-slate-300"
                      }`}
                    >
                      {pick.clvPercent !== null
                        ? `${pick.clvPercent >= 0 ? "+" : ""}${pick.clvPercent.toFixed(2)}%`
                        : "Data unavailable"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Legs */}
              <div className="mt-3 space-y-2">
                {pick.legs.map((leg, i) => (
                  <div
                    key={leg.id ?? `${leg.fixtureId}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">
                        {leg.homeTeam} vs {leg.awayTeam}
                        {leg.finalHomeGoals !== null &&
                          leg.finalAwayGoals !== null && (
                            <span className="ml-2 font-mono text-emerald-400">
                              ({leg.finalHomeGoals}–{leg.finalAwayGoals})
                            </span>
                          )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {leg.leagueName} &bull; {formatWatKickoff(leg.kickoffUtc)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        {leg.marketLabel}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-200">
                        {leg.legStatus === "push_void"
                          ? "1.00x (Push)"
                          : `${leg.decimalOdds.toFixed(2)}x`}
                      </span>
                      {statusBadge(leg.legStatus)}
                    </div>
                  </div>
                ))}
              </div>

              {/* Optional CLV entry for Live picks */}
              {!mockMode && pick.id && pick.pickType !== "no_pick" && (
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800/70 pt-2.5">
                  <span className="text-[11px] text-slate-500">
                    Record Closing Odds (CLV):
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="1.02"
                    placeholder={
                      pick.clvOdds ? String(pick.clvOdds) : "e.g. 1.75"
                    }
                    value={clvInputs[pick.id] ?? ""}
                    onChange={(e) =>
                      setClvInputs((prev) => ({
                        ...prev,
                        [pick.id!]: e.target.value,
                      }))
                    }
                    className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveClv(pick.id!)}
                    className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Save CLV
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Dedicated Alternative Singles Results Section (Explicitly Separated) */}
      <section className="space-y-4 border-t border-slate-800 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-base font-bold tracking-tight text-white">
                Alternative Singles — Results &amp; KPIs
              </h2>
              <p className="text-xs text-slate-400">
                Tracked separately from the Main Daily Pick so you can check exact scores and hit rate on Alternative Singles independently.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold text-sky-300">
            Alternative Singles Results
          </span>
        </div>

        {/* Alternative Singles KPI Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-sky-500/20 bg-[#111827] p-4">
            <div className="text-xs text-slate-400">
              Alternative Singles Hit Rate
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-sky-400">
              {alternativeKpis.hitRatePercent !== null
                ? `${alternativeKpis.hitRatePercent.toFixed(1)}%`
                : "Data unavailable"}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Won / (Won + Lost)
            </div>
          </div>

          <div className="rounded-xl border border-sky-500/20 bg-[#111827] p-4">
            <div className="text-xs text-slate-400">
              Alternative Singles Record
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-xs font-bold">
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                {alternativeKpis.won}W
              </span>
              <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
                {alternativeKpis.lost}L
              </span>
              <span className="rounded bg-slate-700/60 px-2 py-0.5 text-slate-300">
                {alternativeKpis.pushVoid}P
              </span>
              <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
                {alternativeKpis.pending} Open
              </span>
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500">
              {alternativeKpis.totalSettled} settled single(s)
            </div>
          </div>

          <div className="col-span-2 rounded-xl border border-sky-500/20 bg-[#111827] p-4 sm:col-span-1">
            <div className="text-xs text-slate-400">
              Alternative Singles Avg Odds
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-white">
              {alternativeKpis.averageOdds !== null
                ? `${alternativeKpis.averageOdds.toFixed(2)}x`
                : "Data unavailable"}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Individual single selections
            </div>
          </div>
        </div>

        {/* Alternative Singles Ledger Rows */}
        {filteredAlternatives.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 text-center text-xs text-slate-400">
            No Alternative Singles recorded for this filter yet.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredAlternatives.map(({ slateDate, leg }, idx) => (
              <div
                key={`alt-${slateDate}-${leg.fixtureId}-${leg.marketCode}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/20 bg-[#111827] px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-sky-300">
                      Alternative Single
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {slateDate}
                    </span>
                    <span className="font-semibold text-white">
                      {leg.homeTeam} vs {leg.awayTeam}
                    </span>
                    {leg.finalHomeGoals !== null &&
                      leg.finalAwayGoals !== null && (
                        <span className="font-mono font-bold text-sky-300">
                          ({leg.finalHomeGoals}–{leg.finalAwayGoals})
                        </span>
                      )}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {leg.leagueName} ({leg.leagueCountry}) &bull;{" "}
                    {formatWatKickoff(leg.kickoffUtc)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                    {leg.marketLabel}
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-200">
                    {leg.legStatus === "push_void"
                      ? "1.00x (Push)"
                      : `${leg.decimalOdds.toFixed(2)}x`}
                  </span>
                  {statusBadge(leg.legStatus)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
