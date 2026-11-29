import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getAllRepos, getLatestTrending, getRisers, getTrendingStaleness, toBrowserRepo } from "@/lib/data";
import { formatDate } from "@/lib/format";
import RepoBrowser from "@/components/RepoBrowser";
import Blankslate from "@/components/Blankslate";
import { itemListJsonLd } from "@/lib/site";

const PERIODS = ["daily", "weekly", "monthly"] as const;
type Period = (typeof PERIODS)[number];
const LABELS: Record<Period, { title: string; gain: string; heading: string; riserDays: number }> = {
  daily: { title: "Trending GitHub Repositories Today", gain: "stars today", heading: "Trending today", riserDays: 7 },
  weekly: { title: "Trending GitHub Repositories This Week", gain: "stars this week", heading: "Trending this week", riserDays: 7 },
  monthly: { title: "Trending GitHub Repositories This Month", gain: "stars this month", heading: "Trending this month", riserDays: 30 },
};
const RISERS_LIMIT = 25;

export function generateStaticParams() {
  return PERIODS.map((period) => ({ period }));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<{ period: string }> }): Promise<Metadata> {
  const { period } = await params;
  const l = LABELS[period as Period];
  if (!l) return {};
  return {
    title: l.title,
    description: `${l.title}: ranked list with total stars, stars gained, language, license, and links to full repository profiles with star history.`,
    alternates: { canonical: `/trending/${period}` },
  };
}

export default async function TrendingPage({ params }: { params: Promise<{ period: string }> }) {
  const { period } = await params;
  if (!PERIODS.includes(period as Period)) notFound();
  const l = LABELS[period as Period];
  const trending = getLatestTrending();
  const entries = trending?.periods[period as Period] || [];
  const byId = new Map(getAllRepos().map((r) => [r.id, r]));

  const items = entries
    .map((e) => {
      const repo = byId.get(e.repo);
      if (!repo) return null;
      return toBrowserRepo(repo, { rank: e.rank, gain: e.starsGained, gainLabel: l.gain });
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Our own momentum ranking from star snapshots. GitHub's trending page can
  // stall for days; when it has, this list goes first.
  const stale = getTrendingStaleness(period as Period);
  const risers = getRisers(l.riserDays, RISERS_LIMIT).map((r, i) =>
    toBrowserRepo(r.repo, { rank: i + 1, gain: Math.round(r.perDay), gainLabel: `stars/day (${r.spanDays}-day average)` })
  );
  const risersSection = risers.length ? (
    <section aria-labelledby="risers" className="mt-8">
      <h2 id="risers" className="text-lg font-semibold">Fastest risers, last {l.riserDays} days</h2>
      <p className="mt-1 text-sm text-muted">
        Ranked by stars gained per day, measured from RepoRadar&apos;s own star snapshots of every tracked repository rather than GitHub&apos;s trending page.
      </p>
      <div className="mt-4">
        <RepoBrowser repos={risers} />
      </div>
    </section>
  ) : null;

  return (
    <div data-pagefind-body>
      {items.length ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListJsonLd(l.title, items.map((r) => r.id))) }}
        />
      ) : null}
      <h1 className="text-2xl font-semibold tracking-tight">
        {l.heading}
        {trending ? <span className="text-muted"> — {formatDate(trending.date)}</span> : null}
      </h1>
      <nav className="mt-4 flex gap-2" aria-label="Trending period">
        {PERIODS.map((p) => (
          <Link
            key={p}
            href={`/trending/${p}`}
            aria-current={p === period ? "page" : undefined}
            className={`rounded-md border px-3 py-1.5 text-sm capitalize ${
              p === period ? "border-accent bg-accent text-accent-fg" : "border-border hover:bg-surface"
            }`}
          >
            {p}
          </Link>
        ))}
      </nav>
      {stale ? (
        <p className="mt-4 rounded-md border border-border bg-surface px-4 py-3 text-sm">
          GitHub&apos;s {period} trending list has not changed since {formatDate(stale.unchangedSince)}. Our own fastest
          risers, measured from star snapshots, are listed first below.
        </p>
      ) : null}
      {stale ? risersSection : null}
      <section aria-labelledby="github-trending" className="mt-8">
        <h2 id="github-trending" className="text-lg font-semibold">From GitHub trending</h2>
        <div className="mt-4">
          {items.length ? (
            <RepoBrowser repos={items} />
          ) : (
            <Blankslate heading="No trending data for this period yet" actionLabel="See the reports archive" actionHref="/reports">
              The pipeline collects trending lists twice a day; this list fills in on the next run.
            </Blankslate>
          )}
        </div>
      </section>
      {stale ? null : risersSection}
    </div>
  );
}
