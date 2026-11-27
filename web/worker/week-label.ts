/** "2026-11-23" as callers hear it and leaders read it: "November 23". Anything else comes back as is. */
export function weekLabel(weekStart: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return weekStart;
  return new Date(`${weekStart}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}
