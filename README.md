# StatForge Pro

Precision, dark-mode, mobile-friendly football forecasting engine built on Next.js, Tailwind CSS, Supabase (Postgres), API-Football, and Tavily API.

## Architecture & Core Rules

- **Allowed Markets Only**: Double Chance (`1X`, `X2`), Draw No Bet (`DNB`), Over/Under `1.5` Goals, Under `2.5` Goals, Asian Handicap (`0`, `-0.5`).
- **Discipline Band**: Safest 1 single selection or 2 cross-match combinable legs whose multiplied odds land strictly in `1.50 – 2.20` (hard cap `2.20`), or `"No pick today."` when no positive edge qualifies.
- **Stage 1 Math Engine (`src/lib/poisson.ts`, `src/lib/stage1-engine.ts`)**:
  - Daily cached API-Football proxy with an atomic 100 req/day Supabase budget guard (`consume_api_budget`).
  - Poisson expected goals with Dixon-Coles low-score adjustment blending standings, last 10 overall, and last 5 home/away form.
  - Vig removal on both 2-way and overlapping 3-way Double Chance lines.
  - Strict last-2-seasons H2H parser (no friendlies; flags `"Insufficient H2H"` when `< 2` meetings) and automatic BTTS-heavy downgrade on `Under 2.5`.
- **Stage 2 Automated Team-News Research (`src/lib/tavily.ts`)**:
  - Runs only on the top 3–5 Stage 1 finalists.
  - Every displayed note includes a clickable source URL and UTC fetch timestamp.
  - Missing critical injury/suspension/rotation confirmation flags `"Unverified news — caution"` and drops the match; search failure renders `"News check unavailable"` with zero fallback text.
- **Zero Hallucination & Mock Mode Isolation**:
  - Missing live fields render `"Data unavailable"`.
  - Sample fixtures live solely behind the header Mock Mode toggle (`MOCK DATA — NOT LIVE` banner).

## Deployment Checklist (Vercel + Supabase)

1. **Initialize Supabase Database**:
   - Open your Supabase project SQL Editor and execute [`supabase/schema.sql`](./supabase/schema.sql).
2. **Configure Server-Side Environment Variables in Vercel** (never prefix with `NEXT_PUBLIC_`):
   - `API_FOOTBALL_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `TAVILY_API_KEY`
   - `CRON_SECRET` *(recommended to protect `/api/cron/daily-slate`)*
3. **Connect GitHub Repo & Deploy to Vercel**:
   - `vercel.json` automatically configures Vercel Cron to trigger `/api/cron/daily-slate` daily at `05:00 UTC` (`06:00 WAT`).
   - Optionally copy [`docs/github-actions-daily-slate.yml.example`](./docs/github-actions-daily-slate.yml.example) to `.github/workflows/daily-slate.yml` in GitHub and configure `STATFORGE_APP_URL` and `CRON_SECRET`.

## Local Verification Commands

```bash
npm test
npm run lint
npm run build
npm run dev
```
