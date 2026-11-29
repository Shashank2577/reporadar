import { test } from "node:test";
import assert from "node:assert/strict";
import { starVelocity, computeRisers, trendingStaleness } from "./risers.mjs";

const snaps = (...pairs) => pairs.map(([date, stars]) => ({ date, stars, forks: 0 }));

// --- starVelocity ---------------------------------------------------------

test("uses the newest snapshot at least windowDays before the end", () => {
  const v = starVelocity(snaps(["2026-11-10", 0], ["2026-11-15", 100], ["2026-11-20", 300], ["2026-11-22", 400]), {
    asOf: "2026-11-22",
    windowDays: 7,
  });
  assert.deepEqual(v, { gain: 300, perDay: 300 / 7, spanDays: 7, from: "2026-11-15", to: "2026-11-22" });
});

test("normalizes by real elapsed days when snapshots are sparse", () => {
  // No snapshot exactly 7 days back; nearest older one is 9 days back.
  const v = starVelocity(snaps(["2026-11-13", 0], ["2026-11-18", 50], ["2026-11-22", 900]), {
    asOf: "2026-11-22",
    windowDays: 7,
  });
  assert.equal(v.spanDays, 9);
  assert.equal(v.perDay, 100);
});

test("falls back to the oldest snapshot for recently tracked repos", () => {
  const v = starVelocity(snaps(["2026-11-19", 1000], ["2026-11-22", 1600]), { asOf: "2026-11-22", windowDays: 7 });
  assert.equal(v.spanDays, 3);
  assert.equal(v.perDay, 200);
});

test("rejects spans shorter than minSpanDays", () => {
  const v = starVelocity(snaps(["2026-11-21", 0], ["2026-11-22", 5000]), { asOf: "2026-11-22", windowDays: 7 });
  assert.equal(v, null);
});

test("rejects spans longer than maxSpanDays (default 2x window)", () => {
  const v = starVelocity(snaps(["2026-11-01", 0], ["2026-11-22", 2100]), { asOf: "2026-11-22", windowDays: 7 });
  assert.equal(v, null);
});

test("skips repos whose newest snapshot is stale", () => {
  const s = snaps(["2026-11-01", 0], ["2026-11-08", 700]);
  assert.equal(starVelocity(s, { asOf: "2026-11-22", windowDays: 7 }), null);
  assert.notEqual(starVelocity(s, { asOf: "2026-11-11", windowDays: 7 }), null);
});

test("ignores snapshots after asOf so archived dates are reproducible", () => {
  const v = starVelocity(snaps(["2026-11-10", 0], ["2026-11-17", 70], ["2026-11-25", 9999]), {
    asOf: "2026-11-17",
    windowDays: 7,
  });
  assert.equal(v.perDay, 10);
  assert.equal(v.to, "2026-11-17");
});

test("handles unsorted input, missing and non-finite values", () => {
  assert.equal(starVelocity(undefined, { asOf: "2026-11-22", windowDays: 7 }), null);
  assert.equal(starVelocity([], { asOf: "2026-11-22", windowDays: 7 }), null);
  const v = starVelocity(
    [
      { date: "2026-11-22", stars: 140 },
      { date: "2026-11-18", stars: null },
      { date: "2026-11-15", stars: 0 },
    ],
    { asOf: "2026-11-22", windowDays: 7 }
  );
  assert.equal(v.perDay, 20);
});

test("reports negative gains rather than hiding them", () => {
  const v = starVelocity(snaps(["2026-11-15", 100], ["2026-11-22", 30]), { asOf: "2026-11-22", windowDays: 7 });
  assert.equal(v.gain, -70);
});

// --- computeRisers ----------------------------------------------------------

test("ranks by stars per day and drops slow, stale and shrinking repos", () => {
  const repos = [
    { id: "a/slow", snapshots: snaps(["2026-11-15", 0], ["2026-11-22", 14]) }, // 2/day < minPerDay
    { id: "b/fast", snapshots: snaps(["2026-11-15", 0], ["2026-11-22", 7000]) }, // 1000/day
    { id: "c/new", snapshots: snaps(["2026-11-19", 0], ["2026-11-22", 4500]) }, // 1500/day, short history
    { id: "d/stale", snapshots: snaps(["2026-11-01", 0], ["2026-11-08", 70000]) },
    { id: "e/down", snapshots: snaps(["2026-11-15", 500], ["2026-11-22", 100]) },
  ];
  const ids = computeRisers(repos, { asOf: "2026-11-22", windowDays: 7 }).map((r) => r.repo.id);
  assert.deepEqual(ids, ["c/new", "b/fast"]);
});

test("respects limit and breaks ties deterministically", () => {
  const mk = (id) => ({ id, snapshots: snaps(["2026-11-15", 0], ["2026-11-22", 700]) });
  const out = computeRisers([mk("z/z"), mk("a/a"), mk("m/m")], { asOf: "2026-11-22", windowDays: 7, limit: 2 });
  assert.deepEqual(
    out.map((r) => r.repo.id),
    ["a/a", "m/m"]
  );
});

// --- trendingStaleness ------------------------------------------------------

const day = (date, ...repos) => ({ date, periods: { daily: repos.map((repo, i) => ({ rank: i + 1, repo })) } });

test("returns null when the newest list changed", () => {
  assert.equal(trendingStaleness([day("2026-11-22", "a/a", "b/b"), day("2026-11-21", "b/b", "a/a")], "daily"), null);
});

test("finds the first day of an unchanged run", () => {
  const days = [
    day("2026-11-27", "a/a", "b/b"),
    day("2026-11-26", "a/a", "b/b"),
    day("2026-11-25", "A/a", "b/b"), // case-insensitive
    day("2026-11-19", "a/a", "b/b"), // gap in files still counts as unchanged
    day("2026-11-18", "x/x"),
  ];
  assert.deepEqual(trendingStaleness(days, "daily"), { unchangedSince: "2026-11-19", days: 8 });
});

test("ignores empty lists and missing periods", () => {
  assert.equal(trendingStaleness([day("2026-11-22"), day("2026-11-21")], "daily"), null);
  assert.equal(trendingStaleness([day("2026-11-22", "a/a")], "daily"), null);
  assert.equal(trendingStaleness([day("2026-11-22", "a/a"), day("2026-11-21", "a/a")], "weekly"), null);
});
