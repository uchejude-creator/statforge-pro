import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { MockModeProvider } from "@/components/MockModeProvider";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "StatForge Pro — Precision Football Forecasting",
  description:
    "Verified-data football forecasting engine with Poisson xG modeling, vig removal, automated team-news verification, and persistent KPI tracking.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#090d16] text-slate-100 flex flex-col selection:bg-emerald-500/30 selection:text-emerald-200">
        <MockModeProvider>
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="border-t border-slate-800/80 py-5 text-center text-xs text-slate-500">
            <div className="mx-auto max-w-5xl px-4">
              StatForge Pro &middot; Verified API-Football &amp; Tavily Data Only
              &middot; Kickoff times displayed in Africa/Lagos (WAT)
            </div>
          </footer>
        </MockModeProvider>
      </body>
    </html>
  );
}
