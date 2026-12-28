import { log } from "apify";

const UA = "Mozilla/5.0 (compatible; AppStoreDataScraper/1.0; +https://apify.com/ogbarlabs)";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET JSON with retries on 429 / 5xx / network errors. Returns null on 400/404 (e.g. past last review page). */
export async function getJson<T = any>(url: string, { retries = 4, nullOnClientError = false } = {}): Promise<T | null> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json, text/javascript, */*", "Accept-Encoding": "gzip, deflate" },
        signal: AbortSignal.timeout(30000)
      });
      if (res.ok) {
        const text = await res.text();
        try {
          return JSON.parse(text) as T;
        } catch {
          throw new Error(`Invalid JSON from ${url}`);
        }
      }
      if ((res.status === 400 || res.status === 404) && nullOnClientError) return null;
      if (res.status === 429 || res.status >= 500) {
        lastErr = new HttpError(res.status, `HTTP ${res.status} for ${url}`);
        const wait = Math.min(15000, 800 * 2 ** attempt) + Math.floor(Math.random() * 400);
        log.debug(`HTTP ${res.status} on ${url}; retrying in ${wait}ms`);
        await sleep(wait);
        continue;
      }
      throw new HttpError(res.status, `HTTP ${res.status} for ${url}`);
    } catch (err) {
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err;
      lastErr = err;
      await sleep(Math.min(15000, 800 * 2 ** attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Simple promise pool. */
export async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export function asArray<T>(x: T | T[] | undefined | null): T[] {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}
