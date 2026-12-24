"use client";

import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { formatWatKickoff } from "@/lib/time";
import type { PickLeg } from "@/types/statforge";

interface AlternativePicksPanelProps {
  alternatives: PickLeg[];
  onLoadOdds?: (odds: number) => void;
}

export function AlternativePicksPanel({
  alternatives,
  onLoadOdds,
}: AlternativePicksPanelProps) {
  return (
    <aside className="rounded-2xl border border-slate-800 bg-[#111827] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-sky-400" />
          <div>
            <h2 className="text-sm font-bold tracking-tight text-white">
              Alternative Singles
            </h2>
            <p className="text-[11px] text-slate-400">
              Individual verified games — not combined
            </p>
          </div>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
          {alternatives.length} {alternatives.length === 1 ? "option" : "options"}
        </span>
      </div>

      {alternatives.length === 0 ? (
        <div className="py-6 text-center">
          <ShieldAlert className="mx-auto h-6 w-6 text-slate-500" />
          <p className="mt-2 text-xs font-medium text-slate-300">
            No qualifying alternative singles today.
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Only verified positive-edge matches from other fixtures appear here.
          </p>
        </div>
      ) : (
        <div className="mt-3.5 space-y-3">
          {alternatives.map((leg, idx) => (
            <div
              key={leg.id ?? `${leg.fixtureId}-${leg.marketCode}-${idx}`}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 transition hover:border-slate-700"
            >
              {/* League & Kickoff */}
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="truncate font-medium text-slate-300">
                  {leg.leagueName} ({leg.leagueCountry})
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-slate-400">
                  <Clock className="h-3 w-3" />
                  {formatWatKickoff(leg.kickoffUtc)}
                </span>
              </div>

              {/* Match + Odds */}
              <div className="mt-2 flex items-start justify-between gap-2">
                <div className="text-sm font-bold leading-snug text-white">
                  {leg.homeTeam}{" "}
                  <span className="text-xs font-normal text-slate-500">vs</span>{" "}
                  {leg.awayTeam}
                </div>
                <span className="shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-sm font-bold text-emerald-400">
                  {leg.decimalOdds.toFixed(2)}
                </span>
              </div>

              {/* Market Pill */}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <TrendingUp className="h-3 w-3" />
                  {leg.marketLabel}
                </span>
              </div>

              {/* Compact KPI Row */}
              <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800/80 bg-slate-900/60 p-2 text-center font-mono text-[11px]">
                <div>
                  <div className="text-[9px] uppercase text-slate-500">Model</div>
                  <div className="font-bold text-white">
                    {(leg.modelProb * 100).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-slate-500">Fair</div>
                  <div className="font-bold text-slate-300">
                    {(leg.fairImpliedProb * 100).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-emerald-400/80">Edge</div>
                  <div className="font-bold text-emerald-400">
                    +{leg.edgePercent.toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Confidence + News Source + Optional Calculator shortcut */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                <div className="flex items-center gap-2">
                  <span>
                    Conf:{" "}
                    <strong className="font-mono text-slate-200">
                      {leg.confidenceScore}/100
                    </strong>
                  </span>
                  {leg.newsStatus === "verified" ? (
                    <span className="inline-flex items-center gap-0.5 text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      News OK
                    </span>
                  ) : (
                    <span className="text-slate-500">News unavailable</span>
                  )}
                </div>

                {onLoadOdds && (
                  <button
                    type="button"
                    onClick={() => onLoadOdds(leg.decimalOdds)}
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-white"
                  >
                    Try in Calc
                  </button>
                )}
              </div>

              {leg.newsNotes[0] && (
                <div className="mt-2 border-t border-slate-800/70 pt-2 text-[10px] text-slate-400">
                  <a
                    href={leg.newsNotes[0].sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:underline"
                  >
                    <span className="truncate">{leg.newsNotes[0].sourceTitle}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
