export type Cadence = "weekly" | "monthly" | "quarterly";

const pad = (n: number) => String(n).padStart(2, "0");

/** Period label for a day, given as its midnight in UTC: ISO week "2026-W47", month "2026-11", quarter "2026-Q4". */
export function periodFor(cadence: Cadence, date: Date): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  if (cadence === "monthly") return `${y}-${pad(m + 1)}`;
  if (cadence === "quarterly") return `${y}-Q${Math.floor(m / 3) + 1}`;
  // ISO week: the week belongs to the year of its Thursday.
  const d = new Date(Date.UTC(y, m, date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad(week)}`;
}

/** The current period and the `count - 1` before it, newest first (the period choices when creating a report). */
export function recentPeriods(cadence: Cadence, date: Date, count: number): string[] {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();
  return Array.from({ length: count }, (_, i) => periodFor(cadence,
    cadence === "weekly" ? new Date(Date.UTC(y, m, d - 7 * i)) : new Date(Date.UTC(y, m - (cadence === "quarterly" ? 3 * i : i), 1))));
}
