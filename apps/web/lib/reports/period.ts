export type Cadence = "weekly" | "monthly" | "quarterly";

const pad = (n: number) => String(n).padStart(2, "0");

/** Period label for a date, computed in UTC: ISO week "2026-W47", month "2026-11", quarter "2026-Q4". */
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
