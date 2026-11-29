// Momentum ranking computed from our own star snapshots, independent of
// GitHub's trending page. GitHub's list can stall for days (the daily list was
// byte-for-byte the same order from 2026-11-19 to 2026-11-28 while star counts
// kept moving), so the site needs a signal it controls.
//
// Snapshots are not daily for every repo: the round-robin refresh touches each
// repo every few days. So instead of "stars gained since exactly N days ago"
// (which silently compares spans of different lengths), we measure the real
// elapsed time between two snapshots and rank by stars per day.
//
// Pure functions only (no fs) so both the Next.js pages and the report
// generator share one implementation and it can be unit tested.

const DAY_MS = 86400000;

function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/**
 * Star velocity for one repo's snapshots over roughly `windowDays`.
 *
 * - The newest snapshot on or before `asOf` is the end point. If it is more
 *   than `maxStaleDays` old the repo is skipped: a stale reading cannot say
 *   anything about current momentum.
 * - The start point is the newest snapshot at least `windowDays` before the
 *   end. Repos tracked for less than that (often the most interesting new
 *   risers) fall back to their oldest snapshot, provided it spans at least
 *   `minSpanDays`.
 * - Spans longer than `maxSpanDays` are rejected so a long gap in history
 *   does not dilute or distort the rate.
 *
 * @param {{date: string, stars: number}[]} snapshots ascending by date
 * @param {{asOf: string, windowDays: number, maxStaleDays?: number, minSpanDays?: number, maxSpanDays?: number}} opts
 * @returns {{gain: number, perDay: number, spanDays: number, from: string, to: string} | null}
 */
export function starVelocity(snapshots, opts) {
  const { asOf, windowDays } = opts;
  const maxStaleDays = opts.maxStaleDays ?? 3;
  const minSpanDays = opts.minSpanDays ?? 2;
  const maxSpanDays = opts.maxSpanDays ?? windowDays * 2;
  const snaps = (snapshots || []).filter(
    (s) => s && typeof s.date === "string" && Number.isFinite(s.stars) && s.date <= asOf
  );
  if (snaps.length < 2) return null;
  snaps.sort((a, b) => a.date.localeCompare(b.date));

  const end = snaps[snaps.length - 1];
  if (dayDiff(end.date, asOf) > maxStaleDays) return null;

  let start = null;
  for (let i = snaps.length - 2; i >= 0; i--) {
    if (dayDiff(snaps[i].date, end.date) >= windowDays) {
      start = snaps[i];
      break;
    }
  }
  if (!start) start = snaps[0];

  const spanDays = dayDiff(start.date, end.date);
  if (spanDays < minSpanDays || spanDays > maxSpanDays) return null;

  const gain = end.stars - start.stars;
  return { gain, perDay: gain / spanDays, spanDays, from: start.date, to: end.date };
}

/**
 * Repos ranked by stars per day over ~`windowDays`, fastest first.
 * Only repos gaining at least `minPerDay` stars/day are returned.
 *
 * @template {{id: string, snapshots?: {date: string, stars: number}[]}} R
 * @param {Iterable<R>} repos
 * @param {{asOf: string, windowDays: number, limit?: number, minPerDay?: number, maxStaleDays?: number, minSpanDays?: number, maxSpanDays?: number}} opts
 * @returns {{repo: R, gain: number, perDay: number, spanDays: number, from: string, to: string}[]}
 */
export function computeRisers(repos, opts) {
  const limit = opts.limit ?? 20;
  const minPerDay = opts.minPerDay ?? 5;
  const out = [];
  for (const repo of repos) {
    const v = starVelocity(repo.snapshots, opts);
    if (!v || v.perDay < minPerDay) continue;
    out.push({ repo, ...v });
  }
  return out
    .sort((a, b) => b.perDay - a.perDay || b.gain - a.gain || a.repo.id.localeCompare(b.repo.id))
    .slice(0, limit);
}

/**
 * How long GitHub's list for `period` has been unchanged. Walks back from the
 * newest day while each day's ordered repo list equals the one before it.
 *
 * @param {{date: string, periods?: Record<string, {repo: string}[]>}[]} days newest first
 * @param {"daily" | "weekly" | "monthly"} period
 * @returns {{unchangedSince: string, days: number} | null} null when the newest list differs from the previous day's
 */
export function trendingStaleness(days, period) {
  const key = (d) => (d?.periods?.[period] || []).map((e) => e.repo.toLowerCase()).join("\n");
  if (days.length < 2 || !key(days[0])) return null;
  const newest = key(days[0]);
  let i = 1;
  while (i < days.length && key(days[i]) === newest) i++;
  if (i === 1) return null;
  const since = days[i - 1].date;
  return { unchangedSince: since, days: dayDiff(since, days[0].date) };
}
