import { Actor, log } from "apify";
import { asArray, getJson, mapPool } from "./http.js";
import {
  AppRecord,
  ReviewRecord,
  appUrl,
  normalizeChartEntry,
  normalizeLookup,
  normalizeReview,
  parseAppRef
} from "./normalize.js";

type Mode = "search" | "details" | "reviews" | "charts";

interface ActorInput {
  modes?: Mode[];
  searchTerms?: string[];
  maxSearchResults?: number;
  apps?: string[];
  countries?: string[];
  device?: "iphone" | "ipad";
  chartTypes?: string[];
  chartGenreId?: string;
  chartLimit?: number;
  enrichChartsWithDetails?: boolean;
  reviewSort?: "mostrecent" | "mosthelpful";
  ratings?: (string | number)[];
  reviewsSince?: string;
  reviewKeywords?: string[];
  maxReviewsPerAppPerCountry?: number;
  maxTotalReviews?: number;
  monitorRatingChanges?: boolean;
  monitorStoreName?: string;
  includeDescription?: boolean;
  maxItems?: number;
  concurrency?: number;
}

const REVIEW_MAX_PAGES = 10; // Apple: "CustomerReviews RSS page depth is limited to 10" (50 reviews/page => 500 per app per country)
const LOOKUP_BATCH = 50;

const CHART_FEEDS: Record<string, Record<string, string>> = {
  iphone: { free: "topfreeapplications", paid: "toppaidapplications", grossing: "topgrossingapplications" },
  ipad: { free: "topfreeipadapplications", paid: "toppaidipadapplications", grossing: "topgrossingipadapplications" }
};

interface Snapshot {
  averageRating: number | null;
  ratingCount: number | null;
  version: string | null;
  checkedAt: string;
}

await Actor.init();

const stats = {
  appsSaved: 0,
  chartEntriesSaved: 0,
  reviewsSaved: 0,
  reviewsFetched: 0,
  ratingChanges: 0,
  errors: [] as string[],
  stoppedReason: null as string | null
};
let limitReached = false;
let totalSaved = 0;

try {
  const raw = (await Actor.getInput<ActorInput>()) ?? {};

  const countries = [...new Set((raw.countries?.length ? raw.countries : ["us"]).map((c) => String(c).trim().toLowerCase()).filter((c) => /^[a-z]{2}$/.test(c)))];
  if (countries.length === 0) countries.push("us");
  const searchTerms = (raw.searchTerms ?? []).map((s) => String(s).trim()).filter(Boolean);
  const appRefs = (raw.apps ?? []).map((s) => String(s).trim()).filter(Boolean);
  const device = raw.device === "ipad" ? "ipad" : "iphone";
  const chartTypes = (raw.chartTypes?.length ? raw.chartTypes : ["free"]).filter((c) => ["free", "paid", "grossing"].includes(c));
  const chartGenreId = String(raw.chartGenreId ?? "").trim();
  const chartLimit = Math.min(200, Math.max(1, Number(raw.chartLimit ?? 100)));
  const enrichCharts = raw.enrichChartsWithDetails ?? true;
  const maxSearchResults = Math.min(200, Math.max(1, Number(raw.maxSearchResults ?? 50)));
  const reviewSort = raw.reviewSort === "mosthelpful" ? "mosthelpful" : "mostrecent";
  const ratingFilter = new Set((raw.ratings ?? []).map(Number).filter((n) => n >= 1 && n <= 5));
  const reviewKeywords = (raw.reviewKeywords ?? []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
  const maxReviewsPerAppPerCountry = Math.min(500, Math.max(1, Number(raw.maxReviewsPerAppPerCountry ?? 100)));
  const maxTotalReviews = Math.max(1, Number(raw.maxTotalReviews ?? 1000));
  const monitor = Boolean(raw.monitorRatingChanges);
  const includeDescription = raw.includeDescription ?? true;
  const maxItems = Math.max(1, Number(raw.maxItems ?? 5000));
  const concurrency = Math.min(8, Math.max(1, Number(raw.concurrency ?? 4)));

  let sinceTs: number | null = null;
  const sinceRaw = String(raw.reviewsSince ?? "").trim();
  if (sinceRaw) {
    const days = sinceRaw.match(/^(\d+)\s*d(ays?)?$/i);
    if (days) sinceTs = Date.now() - Number(days[1]) * 86400000;
    else {
      const t = Date.parse(sinceRaw);
      if (Number.isFinite(t)) sinceTs = t;
      else log.warning(`Could not parse reviewsSince="${sinceRaw}"; ignoring date filter.`);
    }
  }

  let modes: Mode[] = (raw.modes ?? []).filter((m) => ["search", "details", "reviews", "charts"].includes(m));
  if (modes.length === 0) {
    if (searchTerms.length) modes.push("search");
    if (appRefs.length) modes.push("details");
    if (modes.length === 0) modes.push("charts");
    log.info(`No modes selected; inferred modes: ${modes.join(", ")}`);
  }

  log.info(`Modes: ${modes.join(", ")} | countries: ${countries.join(", ")} | device: ${device}`);

  const monitorStore = monitor
    ? await Actor.openKeyValueStore((raw.monitorStoreName ?? "appstore-rating-monitor").trim() || "appstore-rating-monitor")
    : null;

  /** Push items with PPE charging; respects maxItems and user spend limit. */
  async function save(items: (AppRecord | ReviewRecord | Record<string, unknown>)[], event: "app-result" | "review"): Promise<void> {
    if (limitReached || items.length === 0) return;
    let batch = items;
    if (totalSaved + batch.length >= maxItems) {
      batch = batch.slice(0, Math.max(0, maxItems - totalSaved));
      limitReached = true;
      stats.stoppedReason = "maxItems reached";
    }
    if (batch.length === 0) return;
    const res = await Actor.pushData(batch as any, event);
    totalSaved += batch.length;
    if (res?.eventChargeLimitReached) {
      limitReached = true;
      stats.stoppedReason = "user spending limit reached";
      log.info("Pay-per-event spending limit reached; stopping gracefully.");
    }
  }

  async function applyMonitoring(rec: AppRecord): Promise<void> {
    if (!monitorStore) return;
    const key = `${rec.country}-${rec.appId}`;
    const prev = await monitorStore.getValue<Snapshot>(key);
    rec.isFirstSnapshot = !prev;
    rec.previousAverageRating = prev?.averageRating ?? null;
    rec.previousRatingCount = prev?.ratingCount ?? null;
    rec.previousVersion = prev?.version ?? null;
    rec.previousCheckedAt = prev?.checkedAt ?? null;
    rec.ratingDelta = prev && prev.averageRating !== null && rec.averageRating !== null ? Math.round((rec.averageRating - prev.averageRating) * 10000) / 10000 : null;
    rec.ratingCountDelta = prev && prev.ratingCount !== null && rec.ratingCount !== null ? rec.ratingCount - prev.ratingCount : null;
    rec.versionChanged = prev ? prev.version !== rec.version : null;
    if ((rec.ratingDelta !== null && rec.ratingDelta !== 0) || (rec.ratingCountDelta !== null && rec.ratingCountDelta !== 0)) stats.ratingChanges++;
    const snap: Snapshot = { averageRating: rec.averageRating, ratingCount: rec.ratingCount, version: rec.version, checkedAt: rec.scrapedAt };
    await monitorStore.setValue(key, snap);
  }

  /** Resolve app refs (IDs / URLs / bundle IDs) to numeric IDs. */
  async function resolveApps(refs: string[], country: string): Promise<string[]> {
    const ids: string[] = [];
    const bundles: string[] = [];
    for (const ref of refs) {
      const p = parseAppRef(ref);
      if (!p) {
        log.warning(`Skipping unrecognized app reference: "${ref}"`);
        continue;
      }
      if (p.kind === "id") ids.push(p.value);
      else bundles.push(p.value);
    }
    await mapPool(bundles, concurrency, async (b) => {
      try {
        const d = await getJson(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(b)}&country=${country}`);
        const id = d?.results?.[0]?.trackId;
        if (id) ids.push(String(id));
        else log.warning(`Bundle ID not found in ${country}: ${b}`);
      } catch (err) {
        stats.errors.push(`bundle lookup ${b}: ${(err as Error).message}`);
      }
    });
    return [...new Set(ids)];
  }

  async function lookupApps(ids: string[], country: string): Promise<Map<string, AppRecord>> {
    const out = new Map<string, AppRecord>();
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += LOOKUP_BATCH) batches.push(ids.slice(i, i + LOOKUP_BATCH));
    await mapPool(batches, concurrency, async (batch) => {
      try {
        const d = await getJson(`https://itunes.apple.com/lookup?id=${batch.join(",")}&country=${country}&entity=software`);
        for (const r of d?.results ?? []) {
          if (r.trackId) out.set(String(r.trackId), normalizeLookup(r, country, includeDescription));
        }
      } catch (err) {
        stats.errors.push(`lookup ${country} [${batch.join(",")}]: ${(err as Error).message}`);
      }
    });
    return out;
  }

  // Apps discovered by search/charts/details, used as review targets when reviews mode is combined.
  const discoveredApps = new Map<string, string | null>(); // appId -> name

  // ---------- SEARCH ----------
  if (modes.includes("search") && !limitReached) {
    if (searchTerms.length === 0) log.warning("Search mode selected but no searchTerms provided.");
    const jobs = searchTerms.flatMap((term) => countries.map((country) => ({ term, country })));
    const entity = device === "ipad" ? "iPadSoftware" : "software";
    await mapPool(jobs, concurrency, async ({ term, country }) => {
      if (limitReached) return;
      try {
        const d = await getJson(
          `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&entity=${entity}&limit=${maxSearchResults}`
        );
        const results: any[] = (d?.results ?? []).slice(0, maxSearchResults);
        const recs: AppRecord[] = [];
        for (let i = 0; i < results.length; i++) {
          const rec = normalizeLookup(results[i], country, includeDescription);
          rec.searchTerm = term;
          rec.searchRank = i + 1;
          await applyMonitoring(rec);
          discoveredApps.set(rec.appId, rec.name);
          recs.push(rec);
        }
        await save(recs, "app-result");
        stats.appsSaved += recs.length;
        log.info(`[search] "${term}" (${country}): ${recs.length} apps`);
      } catch (err) {
        stats.errors.push(`search "${term}" ${country}: ${(err as Error).message}`);
        log.warning(`[search] "${term}" (${country}) failed: ${(err as Error).message}`);
      }
    });
  }

  // ---------- DETAILS ----------
  let explicitAppIds: string[] = [];
  if (appRefs.length) explicitAppIds = await resolveApps(appRefs, countries[0]);

  if (modes.includes("details") && !limitReached) {
    if (explicitAppIds.length === 0) log.warning("Details mode selected but no valid apps provided.");
    for (const country of countries) {
      if (limitReached) break;
      const map = await lookupApps(explicitAppIds, country);
      const recs: AppRecord[] = [];
      for (const id of explicitAppIds) {
        const rec = map.get(id);
        if (!rec) {
          log.info(`[details] app ${id} not available in ${country}`);
          continue;
        }
        await applyMonitoring(rec);
        discoveredApps.set(rec.appId, rec.name);
        recs.push(rec);
      }
      await save(recs, "app-result");
      stats.appsSaved += recs.length;
      log.info(`[details] ${country}: ${recs.length}/${explicitAppIds.length} apps`);
    }
  }

  // ---------- CHARTS ----------
  if (modes.includes("charts") && !limitReached) {
    const jobs = chartTypes.flatMap((chart) => countries.map((country) => ({ chart, country })));
    await mapPool(jobs, concurrency, async ({ chart, country }) => {
      if (limitReached) return;
      const feed = CHART_FEEDS[device][chart];
      const genre = chartGenreId && /^\d+$/.test(chartGenreId) ? `/genre=${chartGenreId}` : "";
      const url = `https://itunes.apple.com/${country}/rss/${feed}/limit=${chartLimit}${genre}/json`;
      try {
        const d = await getJson(url, { nullOnClientError: true });
        if (!d) {
          log.warning(`[charts] ${chart} ${country}: feed unavailable (check country/genre)`);
          return;
        }
        const entries = asArray<any>(d.feed?.entry).slice(0, chartLimit);
        const chartUpdatedAt = d.feed?.updated?.label ? new Date(Date.parse(d.feed.updated.label)).toISOString() : null;
        const ids = entries.map((e) => String(e?.id?.attributes?.["im:id"] ?? "")).filter(Boolean);
        const details = enrichCharts ? await lookupApps(ids, country) : new Map<string, AppRecord>();
        const recs: AppRecord[] = [];
        for (let i = 0; i < entries.length; i++) {
          const base = normalizeChartEntry(entries[i], country);
          if (!base.appId) continue;
          const det = details.get(base.appId);
          const rec: AppRecord = det
            ? { ...det, type: "chart" }
            : ({
                developerId: null, sellerName: null, sellerUrl: null, averageRating: null, ratingCount: null,
                averageRatingCurrentVersion: null, ratingCountCurrentVersion: null, version: null,
                currentVersionReleaseDate: null, releaseNotes: null, contentRating: null, minimumOsVersion: null,
                fileSizeBytes: null, ...base
              } as AppRecord);
          if (!includeDescription) rec.description = null;
          rec.chart = chart;
          rec.chartRank = i + 1;
          rec.device = device;
          rec.chartGenreId = chartGenreId || null;
          rec.chartUpdatedAt = chartUpdatedAt;
          await applyMonitoring(rec);
          discoveredApps.set(rec.appId, rec.name);
          recs.push(rec);
        }
        await save(recs, "app-result");
        stats.chartEntriesSaved += recs.length;
        log.info(`[charts] top ${chart} ${device} ${country}${genre}: ${recs.length} entries`);
      } catch (err) {
        stats.errors.push(`charts ${chart} ${country}: ${(err as Error).message}`);
        log.warning(`[charts] ${chart} ${country} failed: ${(err as Error).message}`);
      }
    });
  }

  // ---------- REVIEWS ----------
  if (modes.includes("reviews") && !limitReached) {
    const targets = new Map<string, string | null>();
    for (const id of explicitAppIds) targets.set(id, discoveredApps.get(id) ?? null);
    // Fill in app names for explicitly listed apps not already discovered
    const unnamed = [...targets.entries()].filter(([, n]) => !n).map(([id]) => id);
    if (unnamed.length) {
      const names = await lookupApps(unnamed, countries[0]);
      for (const [id, rec] of names) targets.set(id, rec.name);
    }
    // Combined run: also review apps found via search/charts/details
    if (modes.length > 1) for (const [id, name] of discoveredApps) if (!targets.has(id)) targets.set(id, name);
    if (targets.size === 0) log.warning("Reviews mode selected but no apps provided (pass app IDs/URLs, or combine with search/charts).");

    const jobs = [...targets.entries()].flatMap(([appId, name]) => countries.map((country) => ({ appId, name, country })));
    let reviewsSavedTotal = 0;

    await mapPool(jobs, concurrency, async ({ appId, name, country }) => {
      if (limitReached || reviewsSavedTotal >= maxTotalReviews) return;
      let kept = 0;
      let fetched = 0;
      const seen = new Set<string>();
      for (let page = 1; page <= REVIEW_MAX_PAGES; page++) {
        if (limitReached || kept >= maxReviewsPerAppPerCountry || reviewsSavedTotal >= maxTotalReviews) break;
        const url = `https://itunes.apple.com/${country}/rss/customerreviews/page=${page}/id=${appId}/sortby=${reviewSort}/json`;
        let d: any;
        try {
          d = await getJson(url, { nullOnClientError: true });
        } catch (err) {
          stats.errors.push(`reviews ${appId} ${country} p${page}: ${(err as Error).message}`);
          break;
        }
        if (!d) break; // beyond last page
        const entries = asArray<any>(d.feed?.entry);
        const reviews = entries.map((e) => normalizeReview(e, appId, name, country, reviewSort)).filter((r): r is ReviewRecord => r !== null);
        if (reviews.length === 0) break;
        fetched += reviews.length;

        const out: ReviewRecord[] = [];
        let olderThanSince = 0;
        for (const r of reviews) {
          if (r.reviewId && seen.has(r.reviewId)) continue;
          if (r.reviewId) seen.add(r.reviewId);
          const ts = r.updatedAt ? Date.parse(r.updatedAt) : NaN;
          if (sinceTs !== null && Number.isFinite(ts) && ts < sinceTs) {
            olderThanSince++;
            continue;
          }
          if (ratingFilter.size && (r.rating === null || !ratingFilter.has(r.rating))) continue;
          if (reviewKeywords.length) {
            const hay = `${r.title ?? ""} ${r.text ?? ""}`.toLowerCase();
            if (!reviewKeywords.some((k) => hay.includes(k))) continue;
          }
          if (kept + out.length >= maxReviewsPerAppPerCountry) break;
          if (reviewsSavedTotal + out.length >= maxTotalReviews) break;
          out.push(r);
        }
        await save(out, "review");
        kept += out.length;
        reviewsSavedTotal += out.length;

        // mostrecent is chronological: once a whole page is older than since-date, stop paging.
        if (reviewSort === "mostrecent" && sinceTs !== null && olderThanSince === reviews.length) break;
        if (reviews.length < 50) break;
      }
      stats.reviewsFetched += fetched;
      stats.reviewsSaved += kept;
      log.info(`[reviews] app ${appId} (${country}): fetched=${fetched}, saved=${kept}`);
    });
  }

  const summary = {
    status: stats.errors.length ? "completed_with_errors" : "completed",
    modes,
    countries,
    ...stats,
    totalSaved,
    finishedAt: new Date().toISOString()
  };
  await Actor.setValue("RUN_SUMMARY", summary);
  log.info(`Done. apps=${stats.appsSaved}, chartEntries=${stats.chartEntriesSaved}, reviews=${stats.reviewsSaved}, errors=${stats.errors.length}`);
} catch (err) {
  log.exception(err as Error, "Actor failed");
  await Actor.setValue("RUN_SUMMARY", { status: "failed", error: (err as Error).message, ...stats });
  await Actor.fail((err as Error).message);
}

await Actor.exit();
