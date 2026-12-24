"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, AlertTriangle, BarChart3, ShieldCheck } from "lucide-react";
import { useMockMode } from "@/components/MockModeProvider";

export function Navbar() {
  const pathname = usePathname();
  const { mockMode, toggleMockMode } = useMockMode();

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-[#090d16]/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-4 sm:gap-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">
                StatForge <span className="text-emerald-400">Pro</span>
              </div>
              <div className="hidden text-[10px] font-medium uppercase tracking-wider text-slate-400 sm:block">
                Verified Football Forecast Engine
              </div>
            </div>
          </Link>

          <nav className="flex items-center gap-1">
            <Link
              href="/"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition sm:text-sm ${
                pathname === "/"
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>Pick Card</span>
            </Link>
            <Link
              href="/results"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition sm:text-sm ${
                pathname === "/results"
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Results</span>
            </Link>
          </nav>
        </div>

        {/* Explicit Mock Mode Toggle */}
        <button
          type="button"
          onClick={toggleMockMode}
          aria-pressed={mockMode}
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
            mockMode
              ? "border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
              : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              mockMode ? "bg-amber-400 animate-pulse" : "bg-emerald-400"
            }`}
          />
          <span>{mockMode ? "Mock Mode: ON" : "Live Mode"}</span>
        </button>
      </div>

      {/* Prominent Mock Mode Warning Banner */}
      {mockMode && (
        <div className="border-t border-amber-500/40 bg-amber-500/15 px-4 py-2 text-center">
          <div className="mx-auto flex max-w-5xl items-center justify-center gap-2 text-xs font-semibold tracking-wide text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              MOCK DATA — NOT LIVE &middot; Displaying isolated sample fixtures
              for preview only. Toggle off to view verified API-Football &amp;
              Tavily data.
            </span>
          </div>
        </div>
      )}
    </header>
  );
}
