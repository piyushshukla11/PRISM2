/**
 * ISO-8601 week helpers (UTC), shared by the graph, time-series and dashboard code so every
 * stage buckets a review into the same week regardless of the server's timezone.
 */

/** "2026-W07" for the ISO week containing `date`. */
function getWeekString(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return getWeekString(new Date());
  // Shift to the Thursday of this week: its year is the ISO week-year.
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Monday 00:00 UTC of an ISO week string. */
function weekStart(weekString) {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekString || '');
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - jan4Day + 1 + (week - 1) * 7);
  return monday;
}

/** Whole weeks between two ISO week strings (works across year boundaries). */
function weekDistance(a, b) {
  const sa = weekStart(a);
  const sb = weekStart(b);
  if (!sa || !sb) return Infinity;
  return Math.round(Math.abs(sa - sb) / (7 * 86400000));
}

module.exports = { getWeekString, weekStart, weekDistance };
