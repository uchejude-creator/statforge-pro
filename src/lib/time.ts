export const WAT_TIMEZONE = "Africa/Lagos";

/**
 * Returns YYYY-MM-DD in Africa/Lagos (WAT, UTC+1).
 */
export function getWatDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: WAT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO UTC timestamp into a concise Africa/Lagos (WAT) kickoff string.
 */
export function formatWatKickoff(isoUtc: string): string {
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) {
    return "Data unavailable";
  }

  return `${new Intl.DateTimeFormat("en-NG", {
    timeZone: WAT_TIMEZONE,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed)} WAT`;
}

/**
 * Returns an ISO timestamp for N hours from now.
 */
export function hoursFromNowIso(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}
