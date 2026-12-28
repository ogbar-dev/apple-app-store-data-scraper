export interface AppRecord {
  type: "app" | "chart";
  appId: string;
  bundleId: string | null;
  name: string | null;
  developer: string | null;
  developerId: number | null;
  developerUrl: string | null;
  sellerName: string | null;
  sellerUrl: string | null;
  url: string;
  country: string;
  price: number | null;
  formattedPrice: string | null;
  currency: string | null;
  isFree: boolean | null;
  averageRating: number | null;
  ratingCount: number | null;
  averageRatingCurrentVersion: number | null;
  ratingCountCurrentVersion: number | null;
  version: string | null;
  releaseDate: string | null;
  currentVersionReleaseDate: string | null;
  releaseNotes: string | null;
  description: string | null;
  primaryGenre: string | null;
  primaryGenreId: number | null;
  genres: string[];
  genreIds: string[];
  contentRating: string | null;
  minimumOsVersion: string | null;
  fileSizeBytes: number | null;
  languages: string[];
  iconUrl: string | null;
  screenshotUrls: string[];
  ipadScreenshotUrls: string[];
  // search / chart context
  searchTerm?: string;
  searchRank?: number;
  chart?: string;
  chartRank?: number;
  device?: string;
  chartGenreId?: string | null;
  chartUpdatedAt?: string | null;
  // rating monitoring
  previousAverageRating?: number | null;
  ratingDelta?: number | null;
  previousRatingCount?: number | null;
  ratingCountDelta?: number | null;
  previousVersion?: string | null;
  versionChanged?: boolean | null;
  previousCheckedAt?: string | null;
  isFirstSnapshot?: boolean;
  scrapedAt: string;
}

export interface ReviewRecord {
  type: "review";
  reviewId: string;
  appId: string;
  appName: string | null;
  country: string;
  rating: number | null;
  title: string | null;
  text: string | null;
  author: string | null;
  authorUrl: string | null;
  appVersion: string | null;
  updatedAt: string | null;
  voteSum: number | null;
  voteCount: number | null;
  reviewUrl: string | null;
  sort: string;
  scrapedAt: string;
}

const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round = (v: number | null, d = 4) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const iso = (v: unknown): string | null => {
  if (!v || typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : v;
};

export function appUrl(country: string, appId: string): string {
  return `https://apps.apple.com/${country}/app/id${appId}`;
}

export function normalizeLookup(r: any, country: string, includeDescription: boolean): AppRecord {
  const appId = String(r.trackId);
  const price = num(r.price);
  return {
    type: "app",
    appId,
    bundleId: r.bundleId ?? null,
    name: r.trackName ?? r.trackCensoredName ?? null,
    developer: r.artistName ?? null,
    developerId: num(r.artistId),
    developerUrl: r.artistViewUrl ?? null,
    sellerName: r.sellerName ?? null,
    sellerUrl: r.sellerUrl ?? null,
    url: r.trackViewUrl ? String(r.trackViewUrl).split("?")[0] : appUrl(country, appId),
    country,
    price,
    formattedPrice: r.formattedPrice ?? null,
    currency: r.currency ?? null,
    isFree: price === null ? null : price === 0,
    averageRating: round(num(r.averageUserRating)),
    ratingCount: num(r.userRatingCount),
    averageRatingCurrentVersion: round(num(r.averageUserRatingForCurrentVersion)),
    ratingCountCurrentVersion: num(r.userRatingCountForCurrentVersion),
    version: r.version ?? null,
    releaseDate: iso(r.releaseDate),
    currentVersionReleaseDate: iso(r.currentVersionReleaseDate),
    releaseNotes: r.releaseNotes ?? null,
    description: includeDescription ? (r.description ?? null) : null,
    primaryGenre: r.primaryGenreName ?? null,
    primaryGenreId: num(r.primaryGenreId),
    genres: Array.isArray(r.genres) ? r.genres : [],
    genreIds: Array.isArray(r.genreIds) ? r.genreIds.map(String) : [],
    contentRating: r.contentAdvisoryRating ?? r.trackContentRating ?? null,
    minimumOsVersion: r.minimumOsVersion ?? null,
    fileSizeBytes: num(r.fileSizeBytes),
    languages: Array.isArray(r.languageCodesISO2A) ? [...new Set<string>(r.languageCodesISO2A)] : [],
    iconUrl: r.artworkUrl512 ?? r.artworkUrl100 ?? null,
    screenshotUrls: Array.isArray(r.screenshotUrls) ? r.screenshotUrls : [],
    ipadScreenshotUrls: Array.isArray(r.ipadScreenshotUrls) ? r.ipadScreenshotUrls : [],
    scrapedAt: new Date().toISOString()
  };
}

/** Chart entry from the legacy iTunes RSS feed (used when details enrichment is off). */
export function normalizeChartEntry(e: any, country: string): Partial<AppRecord> & { appId: string } {
  const appId = String(e?.id?.attributes?.["im:id"] ?? "");
  const price = num(e?.["im:price"]?.attributes?.amount);
  const images = asArr(e?.["im:image"]);
  const link = asArr(e?.link)[0]?.attributes?.href;
  return {
    type: "chart",
    appId,
    bundleId: e?.id?.attributes?.["im:bundleId"] ?? null,
    name: e?.["im:name"]?.label ?? null,
    developer: e?.["im:artist"]?.label ?? null,
    developerUrl: e?.["im:artist"]?.attributes?.href ?? null,
    url: link ? String(link).split("?")[0] : appUrl(country, appId),
    country,
    price,
    formattedPrice: e?.["im:price"]?.label ?? null,
    currency: e?.["im:price"]?.attributes?.currency ?? null,
    isFree: price === null ? null : price === 0,
    releaseDate: iso(e?.["im:releaseDate"]?.label),
    description: e?.summary?.label ?? null,
    primaryGenre: e?.category?.attributes?.label ?? null,
    primaryGenreId: num(e?.category?.attributes?.["im:id"]),
    iconUrl: images.length ? images[images.length - 1].label : null,
    genres: [],
    genreIds: [],
    languages: [],
    screenshotUrls: [],
    ipadScreenshotUrls: [],
    scrapedAt: new Date().toISOString()
  };
}

function asArr<T>(x: T | T[] | undefined): T[] {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}

export function normalizeReview(e: any, appId: string, appName: string | null, country: string, sort: string): ReviewRecord | null {
  if (!e || !e["im:rating"]) return null; // some feeds start with an app entry
  return {
    type: "review",
    reviewId: String(e.id?.label ?? ""),
    appId,
    appName,
    country,
    rating: num(e["im:rating"]?.label),
    title: e.title?.label ?? null,
    text: e.content?.label ?? null,
    author: e.author?.name?.label ?? null,
    authorUrl: e.author?.uri?.label ?? null,
    appVersion: e["im:version"]?.label ?? null,
    updatedAt: iso(e.updated?.label),
    voteSum: num(e["im:voteSum"]?.label),
    voteCount: num(e["im:voteCount"]?.label),
    reviewUrl: e.link?.attributes?.href ?? null,
    sort,
    scrapedAt: new Date().toISOString()
  };
}

/** Accepts numeric IDs, "id123", App Store URLs (any country), or bundle IDs. */
export function parseAppRef(raw: string): { kind: "id" | "bundle"; value: string; country?: string } | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return { kind: "id", value: s };
  if (/^id\d+$/i.test(s)) return { kind: "id", value: s.slice(2) };
  const urlMatch = s.match(/apps\.apple\.com\/(?:([a-z]{2})\/)?.*?(?:\/|\?|&)id(\d+)/i) ?? s.match(/itunes\.apple\.com\/(?:([a-z]{2})\/)?.*?id(\d+)/i);
  if (urlMatch) return { kind: "id", value: urlMatch[2], country: urlMatch[1]?.toLowerCase() };
  const q = s.match(/[?&]id=(\d+)/);
  if (q) return { kind: "id", value: q[1] };
  if (/^[a-z0-9][a-z0-9._-]*\.[a-z0-9._-]+$/i.test(s) && !s.includes("/")) return { kind: "bundle", value: s };
  return null;
}
