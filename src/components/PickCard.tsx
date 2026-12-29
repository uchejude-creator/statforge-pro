"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Newspaper,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { formatWatKickoff } from "@/lib/time";
import type {
  DailyPickCard,
  PickLeg,
  SettlementStatus,
  VerifiedNewsNote,
} from "@/types/statforge";

function StatusBadge({ status }: { status: SettlementStatus }) {
  switch (status) {
    case "won":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
          WON
        </span>
      );
    case "lost":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-300">
          LOST
        </span>
      );
    case "push_void":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-500/40 bg-slate-500/20 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
          PUSH / VOID (1.00x)
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-300">
          PENDING
        </span>
      );
  }
}

function NewsCategoryTag({ category }: { category: VerifiedNewsNote["category"] }) {
  const labels: Record<VerifiedNewsNote["category"], string> = {
    injury: "INJURY",
    suspension: "SUSPENSION",
    rotation: "ROTATION",
    rest_days: "REST DAYS",
    weather: "WEATHER",
    referee: "REFEREE",
    club_news: "CLUB NEWS",
  };

  const styles: Record<VerifiedNewsNote["category"], string> = {
    injury: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    suspension: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    rotation: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    rest_days: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    weather: "border-sky-500/30 bg-sky-500/10 text-sky-300",
    referee: "border-purple-500/30 bg-purple-500/10 text-purple-300",
    club_news: "border-slate-600 bg-slate-800 text-slate-300",
  };

  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${styles[category]}`}
    >
      {labels[category]}
    </span>
  );
}

function LegCard({ leg, index }: { leg: PickLeg; index: number }) {
  const modelPct = Number.isFinite(leg.modelProb)
    ? `${(leg.modelProb * 100).toFixed(1)}%`
    : "Data unavailable";
  const fairImpliedPct = Number.isFinite(leg.fairImpliedProb)
    ? `${(leg.fairImpliedProb * 100).toFixed(1)}%`
    : "Data unavailable";
  const rawImpliedPct = Number.isFinite(leg.rawImpliedProb)
    ? `${(leg.rawImpliedProb * 100).toFixed(1)}%`
    : "Data unavailable";
  const edgeDisplay = Number.isFinite(leg.edgePercent)
    ? `${leg.edgePercent >= 0 ? "+" : ""}${leg.edgePercent.toFixed(1)}%`
    : "Data unavailable";

  const hasFinalScore =
    leg.finalHomeGoals !== null && leg.finalAwayGoals !== null;

  return (
    <article className="rounded-xl border border-slate-800 bg-[#111827] p-4 sm:p-5">
      {/* Top Row: League + WAT Kickoff + Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-300">
            LEG {index + 1}
          </span>
          <span className="font-medium text-slate-300">
            {leg.leagueName || "Data unavailable"}
          </span>
          <span className="text-slate-600">&bull;</span>
          <span>{leg.leagueCountry || "Data unavailable"}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 font-mono text-slate-300">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {formatWatKickoff(leg.kickoffUtc)}
          </span>
          <StatusBadge status={leg.legStatus} />
        </div>
      </div>

      {/* Teams + Market Pill + Single Odds */}
      <div className="mt-3 flex flex-col justify-between gap-3 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-center">
        <div>
          <h3 className="text-lg font-bold tracking-tight text-white sm:text-xl">
            {leg.homeTeam || "Data unavailable"}{" "}
            <span className="text-sm font-normal text-slate-500">vs</span>{" "}
            {leg.awayTeam || "Data unavailable"}
          </h3>
          {hasFinalScore && (
            <div className="mt-1 font-mono text-xs text-slate-300">
              Full-Time Score:{" "}
              <span className="font-bold text-white">
                {leg.finalHomeGoals} – {leg.finalAwayGoals}
              </span>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
              <TrendingUp className="h-3.5 w-3.5" />
              {leg.marketLabel}
            </span>

            {/* H2H BTTS Badge */}
            {leg.h2h.insufficient ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                <Info className="h-3 w-3" />
                Insufficient H2H ({leg.h2h.meetingsCount} in last 2 seasons)
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                  (leg.h2h.bttsRate ?? 0) >= 60
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                    : "border-slate-700 bg-slate-800/80 text-slate-300"
                }`}
              >
                H2H BTTS:{" "}
                {leg.h2h.bttsRate !== null
                  ? `${leg.h2h.bttsRate.toFixed(0)}%`
                  : "Data unavailable"}{" "}
                ({leg.h2h.meetingsCount} mtgs)
              </span>
            )}

            {leg.bttsDowngraded && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300">
                BTTS Downgraded
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Single Odds
          </div>
          <div className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-1.5 font-mono text-xl font-bold text-white">
            {Number.isFinite(leg.decimalOdds)
              ? leg.decimalOdds.toFixed(2)
              : "Data unavailable"}
          </div>
        </div>
      </div>

      {/* Stage 1 Math KPI Grid */}
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
          <div className="text-[11px] text-slate-400">Model Prob</div>
          <div className="mt-0.5 font-mono text-base font-bold text-white">
            {modelPct}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
          <div className="text-[11px] text-slate-400">Fair Implied</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-200">
            {fairImpliedPct}
          </div>
          <div className="font-mono text-[10px] text-slate-500">
            Raw: {rawImpliedPct}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
          <div className="text-[11px] text-emerald-300/80">Model Edge</div>
          <div className="mt-0.5 font-mono text-base font-bold text-emerald-400">
            {edgeDisplay}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
          <div className="text-[11px] text-slate-400">Confidence</div>
          <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-base font-bold text-white">
            <span>{leg.confidenceScore}</span>
            <span className="text-xs font-normal text-slate-500">/ 100</span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-emerald-400"
              style={{ width: `${Math.min(100, Math.max(0, leg.confidenceScore))}%` }}
            />
          </div>
        </div>

        <div className="col-span-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 sm:col-span-1">
          <div className="text-[11px] text-slate-400">Poisson xG</div>
          <div className="mt-0.5 font-mono text-base font-bold text-slate-200">
            {leg.expectedHomeGoals.toFixed(2)} – {leg.expectedAwayGoals.toFixed(2)}
          </div>
          <div className="text-[10px] text-slate-500">Home – Away</div>
        </div>
      </div>

      {/* Recent H2H Scores (if available) */}
      {leg.h2h.recentScores.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
          <span className="font-semibold text-slate-300">Recent H2H:</span>
          {leg.h2h.recentScores.slice(0, 4).map((m, idx) => (
            <span
              key={`${m.date}-${idx}`}
              className="rounded border border-slate-800 bg-slate-900/80 px-2 py-0.5 font-mono text-slate-300"
            >
              {m.homeGoals}-{m.awayGoals} ({m.date.slice(0, 7)})
            </span>
          ))}
        </div>
      )}

      {/* Stage 2 Verified News Section */}
      <div className="mt-4 rounded-lg border border-slate-800/90 bg-slate-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Newspaper className="h-3.5 w-3.5 text-emerald-400" />
            <span>Stage 2 Verified Team News</span>
          </div>

          {leg.newsStatus === "verified" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Verified Sources
            </span>
          )}
          {leg.newsStatus === "unverified_caution" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              Unverified news — caution
            </span>
          )}
          {leg.newsStatus === "unavailable" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
              News check unavailable
            </span>
          )}
        </div>

        {leg.newsStatus === "unavailable" ? (
          <p className="mt-2 text-xs text-slate-400">
            News check unavailable. No fallback text is generated when Tavily
            search cannot verify live team news.
          </p>
        ) : leg.newsNotes.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">Data unavailable</p>
        ) : (
          <ul className="mt-2.5 space-y-2.5">
            {leg.newsNotes.map((note, idx) => (
              <li
                key={`${note.sourceUrl}-${idx}`}
                className="rounded-md border border-slate-800/70 bg-slate-900/50 p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <NewsCategoryTag category={note.category} />
                  <a
                    href={note.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:text-emerald-300 hover:underline"
                  >
                    <span>{note.sourceTitle}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <span className="ml-auto font-mono text-[10px] text-slate-500">
                    Fetched {formatWatKickoff(note.fetchedAt)}
                  </span>
                </div>
                <p className="mt-1.5 leading-relaxed text-slate-300">
                  {note.summary}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

export function PickCard({ pick }: { pick: DailyPickCard }) {
  if (pick.pickType === "no_pick" || pick.legs.length === 0) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-[#111827] p-6 text-center sm:p-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-white">No pick today.</h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-slate-400">
          {pick.summaryNote ??
            "No fixture or 2-leg combination qualified with a verified positive model edge inside the 1.80–3.00 odds discipline band."}
        </p>
        <div className="mt-4 font-mono text-xs text-slate-500">
          Slate Date: {pick.slateDate} &bull; Generated{" "}
          {formatWatKickoff(pick.generatedAt)}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {/* Pick Card Banner */}
      <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/35 via-[#111827] to-[#111827] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                {pick.pickType === "combo"
                  ? "2-Leg Cross-Match Combo"
                  : "Safest Single Selection"}
              </span>
              <StatusBadge status={pick.status} />
            </div>
            <p className="mt-2 text-sm text-slate-300">
              {pick.summaryNote || "Data unavailable"}
            </p>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-slate-700/80 bg-slate-950/80 px-4 py-2.5">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {pick.pickType === "combo" ? "Combined Odds" : "Decimal Odds"}
              </div>
              <div className="font-mono text-2xl font-bold text-emerald-400">
                {pick.combinedOdds !== null
                  ? `${pick.combinedOdds.toFixed(2)}x`
                  : "Data unavailable"}
              </div>
            </div>
            <div className="border-l border-slate-800 pl-3 text-[10px] text-slate-400">
              <div>Target Band</div>
              <div className="font-mono font-semibold text-slate-200">
                1.80 – 3.00
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Individual Leg Cards */}
      <div className="space-y-4">
        {pick.legs.map((leg, index) => (
          <LegCard key={leg.id ?? `${leg.fixtureId}-${leg.marketCode}`} leg={leg} index={index} />
        ))}
      </div>
    </section>
  );
}
