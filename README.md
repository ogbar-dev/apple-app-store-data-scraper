# Apple App Store Scraper: App Details, Reviews & Top Charts

Scrape **Apple App Store** data from any country storefront — **app details**, **keyword search rankings**, **customer reviews from many countries in a single run**, and **Top Free / Top Paid / Top Grossing charts** (iPhone & iPad, optionally by category) — as clean, normalized JSON/CSV/Excel.

The Actor reads Apple's **public iTunes Search & Lookup API** and **RSS feeds** directly: **no login, no headless browser, no proxies**, so runs are fast and cheap.

Built for **ASO (App Store Optimization) specialists**, **app developers & product teams**, **market researchers**, **review/sentiment analysis**, and **AI / MCP agents**.

---

## Why this App Store scraper?

- **4 modes in one Actor** — keyword search, app details, customer reviews and top charts. Combine them in one run: e.g. `charts` + `reviews` fetches the reviews of every app in the chart, `search` + `reviews` fetches reviews of every app ranking for a keyword.
- **Multi-country reviews in one run** — list `["us", "gb", "de", "fr", "jp", ...]` and get reviews from all storefronts in one dataset, each tagged with its `country`. Up to **500 reviews per app per country** (Apple's public feed limit is 10 pages × 50 reviews).
- **Review filters** — sort by *most recent* or *most helpful*, keep only selected star ratings (e.g. 1–2★ complaints), only reviews since a date (`2026-12-01`) or the last N days (`7d`, `30d`), and keyword filters. **Filtered-out reviews are not charged.**
- **Charts enriched with full details** — every chart entry can be enriched with rating, rating count, version, bundle ID, description, screenshots and more.
- **Rating-change monitoring** — enable `monitorRatingChanges` and schedule the Actor: each app/chart record gets `previousAverageRating`, `ratingDelta`, `previousRatingCount`, `ratingCountDelta`, `previousVersion` and `versionChanged` compared with the previous run.
- **Flexible app input** — numeric IDs (`324684580`), `id324684580`, App Store URLs from any country, or bundle IDs (`com.spotify.client`).
- **Clean normalized output** — consistent field names, ISO dates, numeric prices and ratings, a `type` field (`app`, `chart`, `review`), plus a `RUN_SUMMARY` in the key-value store.

---

## Use cases

1. **ASO & keyword research** — see which apps rank for a keyword in each country, with their ratings, rating counts and prices.
2. **Competitor review monitoring** — pull new 1–2★ reviews of competitor apps across countries every day (`reviewsSince: "1d"`) for sentiment analysis.
3. **Chart tracking** — snapshot Top Free / Paid / Grossing charts per country and category, enriched with ratings.
4. **Rating monitoring & release QA** — detect rating drops after a release via `ratingDelta` and `versionChanged`.
5. **AI agents & MCP** — set `includeDescription: false` for compact output that plugs into Claude, ChatGPT, n8n, Make or Zapier.

---

## Input example

```json
{
  "modes": ["reviews"],
  "apps": [
    "https://apps.apple.com/us/app/spotify-music-and-podcasts/id324684580",
    "com.facebook.Facebook"
  ],
  "countries": ["us", "gb", "de", "hu"],
  "reviewSort": "mostrecent",
  "ratings": ["1", "2"],
  "reviewsSince": "30d",
  "maxReviewsPerAppPerCountry": 500,
  "maxTotalReviews": 5000
}
```

Top charts + reviews of the charted apps, with rating monitoring:

```json
{
  "modes": ["charts", "reviews"],
  "countries": ["us", "de"],
  "chartTypes": ["free", "grossing"],
  "chartGenreId": "6014",
  "chartLimit": 20,
  "enrichChartsWithDetails": true,
  "maxReviewsPerAppPerCountry": 100,
  "monitorRatingChanges": true
}
```

### Input fields

| Field | Description |
|---|---|
| `modes` | Any of `search`, `details`, `reviews`, `charts`. Empty = inferred from inputs. |
| `searchTerms` | Keywords for search mode. |
| `maxSearchResults` | Results per keyword & country (Apple max ~200). |
| `apps` | App IDs, App Store URLs or bundle IDs (details & reviews). |
| `countries` | Two-letter storefront codes, e.g. `us`, `gb`, `de`, `hu`, `jp`. |
| `device` | `iphone` or `ipad` (charts & search). |
| `chartTypes` | `free`, `paid`, `grossing`. |
| `chartGenreId` | Optional App Store category (e.g. `6014` = Games). |
| `chartLimit` | Chart size, up to 200. |
| `enrichChartsWithDetails` | Add full app details to chart entries (default true). |
| `reviewSort` | `mostrecent` or `mosthelpful`. |
| `ratings` | Keep only these star ratings. |
| `reviewsSince` | `YYYY-MM-DD` or `Nd` (e.g. `7d`). |
| `reviewKeywords` | Keep reviews containing any of these words. |
| `maxReviewsPerAppPerCountry` | Up to 500 (Apple feed limit). |
| `maxTotalReviews` | Cap on reviews per run. |
| `monitorRatingChanges` | Add rating/version deltas vs. previous run. |
| `includeDescription` | Include app descriptions (disable for compact output). |
| `maxItems` | Hard cap on all dataset items. |

---

## Output examples

### App / chart entry (`type`: `app` or `chart`)

```json
{
  "type": "chart",
  "appId": "6753807741",
  "bundleId": "com.fireapps.marquis.YapExperience",
  "name": "frenzy - friends only",
  "developer": "Fire Apps Ltd",
  "url": "https://apps.apple.com/us/app/frenzy-friends-only/id6753807741",
  "country": "us",
  "price": 0,
  "formattedPrice": "Free",
  "currency": "USD",
  "isFree": true,
  "averageRating": 4.7936,
  "ratingCount": 41324,
  "version": "1.117.0",
  "primaryGenre": "Social Networking",
  "chart": "free",
  "chartRank": 1,
  "device": "iphone",
  "previousAverageRating": 4.8012,
  "ratingDelta": -0.0076,
  "ratingCountDelta": 312,
  "versionChanged": false
}
```

Search results additionally include `searchTerm` and `searchRank`.

### Customer review (`type`: `review`)

```json
{
  "type": "review",
  "reviewId": "14958052710",
  "appId": "324684580",
  "appName": "Spotify: Music and Podcasts",
  "country": "hu",
  "rating": 1,
  "title": "Reklámok",
  "text": "Nagyon sok reklám van!!!",
  "author": "Kerti me",
  "appVersion": "9.2.10",
  "updatedAt": "2026-12-25T19:18:17.000Z",
  "voteSum": 0,
  "voteCount": 0,
  "sort": "mostrecent"
}
```

---

## Pricing

Pay per event — you only pay for results saved to the dataset:

| Event | Price |
|---|---|
| App / chart entry extracted (search result, app details, chart entry) | $0.002 |
| Customer review extracted | $0.0003 ($0.30 / 1,000 reviews) |

Plus a small Actor start fee. Filtered-out reviews, unavailable apps and errors are free. Use `maxTotalReviews` / `maxItems` or the run's maximum cost setting to control spend.

---

## Limits & notes

- Apple's public customer review feed returns at most **500 reviews per app per country per sort order** (10 pages of 50). Run both sort orders or more countries to collect more.
- Apple search returns at most ~200 results per keyword.
- Ratings and prices are storefront-specific; the same app can have different ratings in different countries.
- Data comes from Apple's public endpoints; availability of individual apps varies by country.

## Integrations

Export results as JSON, CSV, Excel, XML or HTML, or connect via the Apify API, webhooks, schedules, Zapier, Make, n8n, Google Sheets and MCP.
