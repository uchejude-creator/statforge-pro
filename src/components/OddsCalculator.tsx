"use client";

import { useState } from "react";
import { Calculator, CheckCircle2, AlertTriangle } from "lucide-react";

interface OddsCalculatorProps {
  initialLeg1Odds?: number;
  initialLeg2Odds?: number;
}

export function OddsCalculator({
  initialLeg1Odds = 1.36,
  initialLeg2Odds = 1.38,
}: OddsCalculatorProps) {
  const [leg1, setLeg1] = useState(String(initialLeg1Odds.toFixed(2)));
  const [leg2, setLeg2] = useState(String(initialLeg2Odds.toFixed(2)));
  const [stake, setStake] = useState("100");
  const [leg1Push, setLeg1Push] = useState(false);
  const [leg2Push, setLeg2Push] = useState(false);

  const parsed1 = Number.parseFloat(leg1);
  const parsed2 = Number.parseFloat(leg2);
  const parsedStake = Number.parseFloat(stake);

  const effective1 = leg1Push ? 1.0 : Number.isFinite(parsed1) && parsed1 >= 1 ? parsed1 : 0;
  const effective2 = leg2Push ? 1.0 : Number.isFinite(parsed2) && parsed2 >= 1 ? parsed2 : 0;
  const combinedOdds =
    effective1 > 0 && effective2 > 0
      ? Number((effective1 * effective2).toFixed(2))
      : null;

  const isWithinDisciplineBand =
    combinedOdds !== null && combinedOdds >= 2.0 && combinedOdds <= 3.0;
  const exceedsCap = combinedOdds !== null && combinedOdds > 3.0;
  const rawImplied =
    combinedOdds && combinedOdds > 1 ? (1 / combinedOdds) * 100 : null;
  const projectedReturn =
    combinedOdds && Number.isFinite(parsedStake) && parsedStake > 0
      ? combinedOdds * parsedStake
      : null;

  return (
    <section className="rounded-2xl border border-slate-800 bg-[#111827] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold tracking-tight text-white">
            Combined 2-Leg Odds Calculator
          </h2>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
          Target Band: 2.00 – 3.00
        </span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-medium text-slate-400">
            Leg 1 Odds
          </label>
          <input
            type="number"
            step="0.01"
            min="1.01"
            value={leg1}
            disabled={leg1Push}
            onChange={(e) => setLeg1(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none disabled:opacity-50"
          />
          <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={leg1Push}
              onChange={(e) => setLeg1Push(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 accent-emerald-500"
            />
            <span>DNB / AH 0 Push (1.00x)</span>
          </label>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400">
            Leg 2 Odds
          </label>
          <input
            type="number"
            step="0.01"
            min="1.01"
            value={leg2}
            disabled={leg2Push}
            onChange={(e) => setLeg2(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none disabled:opacity-50"
          />
          <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={leg2Push}
              onChange={(e) => setLeg2Push(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 accent-emerald-500"
            />
            <span>DNB / AH 0 Push (1.00x)</span>
          </label>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400">
            Units / Stake
          </label>
          <input
            type="number"
            step="10"
            min="1"
            value={stake}
            onChange={(e) => setStake(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
          />
          <div className="mt-1.5 text-[11px] text-slate-500">
            Projected return:{" "}
            <span className="font-mono font-semibold text-slate-300">
              {projectedReturn !== null ? projectedReturn.toFixed(2) : "—"}
            </span>
          </div>
        </div>
      </div>

      {/* Live Output Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3">
        <div className="flex items-center gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Combined Odds
            </div>
            <div
              className={`font-mono text-xl font-bold ${
                exceedsCap
                  ? "text-rose-400"
                  : isWithinDisciplineBand
                    ? "text-emerald-400"
                    : "text-amber-300"
              }`}
            >
              {combinedOdds !== null ? `${combinedOdds.toFixed(2)}x` : "—"}
            </div>
          </div>

          <div className="border-l border-slate-800 pl-4">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Raw Implied Prob
            </div>
            <div className="font-mono text-sm font-semibold text-slate-200">
              {rawImplied !== null ? `${rawImplied.toFixed(1)}%` : "—"}
            </div>
          </div>
        </div>

        <div className="text-xs">
          {exceedsCap ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-medium text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              Exceeds 3.00 hard cap
            </span>
          ) : isWithinDisciplineBand ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 font-medium text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Inside 2.00–3.00 target band
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 font-medium text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              Below 2.00 minimum target
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
