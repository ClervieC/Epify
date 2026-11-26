import { createAsyncStorage } from "@react-native-async-storage/async-storage";
import { mapWithConcurrency } from "./concurrency";
import { fetchWithTimeout } from "./fetchTimeout";
import { supabase } from "./supabase";

// The package's default export is a legacy singleton backed by
// window.localStorage on web (~5-10MB quota, shared with everything else
// stored there, including Supabase's own session token). This cache grows
// unbounded — every show/episode list ever viewed, kept around past its TTL
// as a stale fallback — so on web it eventually filled that shared quota
// entirely, to the point where even Supabase's small auth-token write
// started failing with QuotaExceededError on sign-in. Its own IndexedDB
// database (hundreds of MB, isolated from localStorage) fixes that.
const storage = createAsyncStorage("tvmaze_cache");

const BASE_URL = "https://api.tvmaze.com";
const CACHE_PREFIX = "tvmaze_cache:";
const ONE_HOUR = 60 * 60 * 1000;
const SIX_HOURS = 6 * ONE_HOUR;
const ONE_DAY = 24 * ONE_HOUR;

const memoryCache = new Map<string, { data: unknown; expiresAt: number }>();

// Refreshed nightly by supabase/functions/refresh-tvmaze-cache — 30h gives
// a full day's slack past that schedule before a row is treated as stale,
// so a cron run landing a little late never makes an otherwise-fresh row
// look expired.
const SHARED_CACHE_TTL = 30 * ONE_HOUR;

// Shared, cross-user cache (public.tvmaze_api_cache in supabase/schema.sql)
// — sits *behind* every local withCache below, same relationship
// lib/tmdb.ts's own fetchViaSharedCache has to TMDB's local cache. Reads
// tvmaze_api_cache directly via PostgREST (never an Edge Function) — see
// that table's own schema.sql comment for exactly why this is what makes
// it safe to reintroduce a shared TVmaze cache after the earlier attempt
// was reverted for a concurrency problem that only ever applied to the
// Edge-Function-per-request path. `{ hit: false }` on any failure (offline,
// RLS/migration not yet applied, whatever) falls straight through to
// fetching TVmaze directly, same as before this existed.
async function fetchTvmazeViaSharedCache<T>(path: string): Promise<{ hit: true; payload: T } | { hit: false }> {
  const primed = primedSharedRows.get(path);
  if (primed !== undefined) {
    primedSharedRows.delete(path);
    return { hit: true, payload: primed as T };
  }
  try {
    const { data: row } = await supabase
      .from("tvmaze_api_cache")
      .select("payload, fetched_at")
      .eq("path", path)
      .maybeSingle();
    if (row && Date.now() - new Date(row.fetched_at).getTime() < SHARED_CACHE_TTL) {
      return { hit: true, payload: row.payload as T };
    }
  } catch {
    // Table/policy not there yet, offline, whatever — just a miss.
  }
  return { hit: false };
}

// Fresh shared-cache rows already read by primeTvmazeSharedCache below,
// handed over (once) to the next fetchTvmazeViaSharedCache for that path.
const primedSharedRows = new Map<string, unknown>();

// Episode lists are heavy (a long-running show is 100KB+), so the batched
// read goes in small groups rather than one huge response.
const PRIME_CHUNK = 10;
const PRIME_CONCURRENCY = 3;

// Watch List asks for show info + episodes of every tracked show at once;
// once their local cache has expired (episodes: 6h) that used to be one
// PostgREST round trip per path, ~2 × N. This reads the shared cache for all
// of them in a handful of `.in("path", …)` requests instead — same idea as
// primeWatchedEpisodes in lib/showDataCache.ts. Only paths this device
// doesn't already have fresh locally are asked for; anything missing or
// stale in the shared table just falls through to the normal per-show fetch.
export async function primeTvmazeSharedCache(showIds: number[]): Promise<void> {
  const now = Date.now();
  const wanted: string[] = [];
  await Promise.all(
    [...new Set(showIds)].flatMap((id) =>
      [
        [`show:${id}`, `/shows/${id}`],
        [`episodes:${id}`, `/shows/${id}/episodes`],
      ].map(async ([cacheKey, path]) => {
        if (primedSharedRows.has(path) || (await isFreshLocally(cacheKey, now))) return;
        wanted.push(path);
      }),
    ),
  );
  const chunks: string[][] = [];
  for (let i = 0; i < wanted.length; i += PRIME_CHUNK) chunks.push(wanted.slice(i, i + PRIME_CHUNK));
  await mapWithConcurrency(chunks, PRIME_CONCURRENCY, async (paths) => {
    try {
      const { data } = await supabase.from("tvmaze_api_cache").select("path, payload, fetched_at").in("path", paths);
      for (const row of data ?? []) {
        if (now - new Date(row.fetched_at).getTime() < SHARED_CACHE_TTL) primedSharedRows.set(row.path, row.payload);
      }
    } catch {
      // Best-effort — the per-show fetch reads these itself as before.
    }
  });
}

async function isFreshLocally(cacheKey: string, now: number): Promise<boolean> {
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return true;
  try {
    const stored = await storage.getItem(CACHE_PREFIX + cacheKey);
    return !!stored && (JSON.parse(stored) as { expiresAt: number }).expiresAt > now;
  } catch {
    return false;
  }
}

// Fire-and-forget upsert after a genuine live TVmaze fetch succeeds — never
// awaited by a caller, never lets a write failure surface as a fetch
// failure. This is what makes a show nobody's ever cached before available
// to every *other* user immediately, rather than only after the next
// nightly refresh (see supabase/functions/refresh-tvmaze-cache, which
// covers the opposite case: keeping an already-cached show's episode list
// from going stale once new episodes start airing on it).
function writeTvmazeSharedCache(path: string, payload: unknown): void {
  (async () => {
    try {
      await supabase.from("tvmaze_api_cache").upsert({ path, payload, fetched_at: new Date().toISOString() });
    } catch {
      // Best-effort — see comment above.
    }
  })();
}

// Show metadata and episode lists rarely change and are identical for every user,
// so caching them (in-memory for the session, persisted to disk across restarts)
// avoids re-fetching the same show over and over as you move between screens
// (Shows list -> show detail -> episode detail all ask for the same data).
async function withCache<T>(cacheKey: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.data as T;

  const storageKey = CACHE_PREFIX + cacheKey;
  let stalePersisted: T | undefined;
  try {
    const stored = await storage.getItem(storageKey);
    if (stored) {
      const parsed = JSON.parse(stored) as { data: T; expiresAt: number };
      if (parsed.expiresAt > now) {
        memoryCache.set(cacheKey, parsed);
        return parsed.data;
      }
      // Expired, but kept around as a last-resort fallback below if TVmaze
      // turns out to be unreachable right now.
      stalePersisted = parsed.data;
    }
  } catch {
    // Corrupt/unavailable cache entry — fall through and refetch.
  }

  try {
    const data = await fetcher();
    const entry = { data, expiresAt: now + ttlMs };
    memoryCache.set(cacheKey, entry);
    storage.setItem(storageKey, JSON.stringify(entry)).catch(() => {});
    return data;
  } catch (err) {
    // TVmaze is down/unreachable and retries were already exhausted (see
    // fetchWithRetry) — better to show slightly stale data than an error
    // screen, if we have anything at all to fall back on.
    if (stalePersisted !== undefined) return stalePersisted;
    const memoryStale = memoryCache.get(cacheKey);
    if (memoryStale) return memoryStale.data as T;
    throw err;
  }
}

export interface TVMazeShow {
  id: number;
  name: string;
  summary: string | null;
  status: string;
  premiered: string | null;
  ended: string | null;
  language: string | null;
  rating: { average: number | null };
  genres: string[];
  image: { medium: string; original: string } | null;
  network: { name: string; country: { name: string } | null } | null;
  webChannel: { name: string } | null;
  schedule: { time: string; days: string[] };
  // Included by TVmaze on every /shows/{id} response by default. thetvdb is
  // the bridge to TMDB (see lib/tmdb.ts's findTmdbTvFromTvdbId) for
  // watch-providers/trailer/recommendations data TVmaze itself doesn't have.
  externals: { imdb: string | null; thetvdb: number | null };
}

export interface TVMazeEpisodeWithShow extends TVMazeEpisode {
  _embedded: { show: TVMazeShow };
}

export interface TVMazeEpisode {
  id: number;
  name: string;
  season: number;
  number: number;
  airdate: string;
  airstamp: string;
  runtime: number | null;
  summary: string | null;
  image: { medium: string; original: string } | null;
}

export interface CastMember {
  person: {
    id: number;
    name: string;
    image: { medium: string; original: string } | null;
  };
  character: {
    id: number;
    name: string;
  };
}

export interface ScheduleEntry {
  id: number;
  airdate: string;
  airtime: string;
  season: number;
  number: number;
  name: string;
  show: TVMazeShow;
}

const MAX_RETRIES = 3;

// Keeps bulk pool/show fetches comfortably under TVmaze's ~20 req/10s rate
// limit even when the list of pages/shows to fetch is much larger than that.
const POOL_FETCH_CONCURRENCY = 6;

// Global pacing gate for actual network dispatch, shared by every caller
// regardless of how many concurrent workers (mapWithConcurrency lanes, Promise.all,
// etc.) are calling in. Per-caller concurrency limits alone don't cap the
// aggregate request rate — e.g. 4 import lanes each pacing themselves
// independently can still multiply into a rate well past TVmaze's ~20 req/10s
// ceiling. This is a sliding-window limiter rather than a fixed interval: it
// lets a burst (e.g. loading 15 tracked shows' episodes at once on a cold
// cache) fire close to immediately, as long as the aggregate rate over the
// last 10s stays under the cap — a fixed "one request every 550ms" gate was
// correct on average but made every cold-cache batch load several times
// slower than it needed to be.
const RATE_LIMIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX_PER_WINDOW = 15; // margin under TVmaze's ~20 req/10s
// Low-priority (background prefetch/import) traffic self-limits to this
// lower ceiling, leaving a few slots free within the window at all times —
// without this, a big background batch (Watch List loading 200+ tracked
// shows, a TV Time import) could burn through the *entire* window's
// budget, and a "high" priority tap on a show/episode still had to wait for
// the window to clear (up to ~10s) even though it jumps the queue ahead of
// whatever low-priority work is already waiting once a slot actually opens.
const LOW_PRIORITY_MAX_PER_WINDOW = 11;
const requestTimestamps: number[] = [];

// Two FIFO lanes sharing the same rate budget, not two separate budgets —
// "high" always drains first. Without this, an interactive action (typing
// into Explore's search box) waited behind every low-priority background
// batch already queued (Watch List loading 200+ tracked shows' episodes,
// Explore's own per-show genre-bias pass) — on a large account that's
// several *minutes* of silence before a search visibly does anything, even
// though the search itself only needs one quick request.
export type Priority = "high" | "low";
const highQueue: (() => void)[] = [];
const lowQueue: (() => void)[] = [];
let pumping = false;

async function pump() {
  if (pumping) return;
  pumping = true;
  while (highQueue.length > 0 || lowQueue.length > 0) {
    const now = Date.now();
    while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= RATE_LIMIT_WINDOW_MS) {
      requestTimestamps.shift();
    }
    const canDispatchHigh = highQueue.length > 0 && requestTimestamps.length < RATE_LIMIT_MAX_PER_WINDOW;
    const canDispatchLow = lowQueue.length > 0 && requestTimestamps.length < LOW_PRIORITY_MAX_PER_WINDOW;
    if (canDispatchHigh || canDispatchLow) {
      requestTimestamps.push(Date.now());
      const next = canDispatchHigh ? highQueue.shift() : lowQueue.shift();
      next?.();
      continue;
    }
    // Nothing dispatchable right now — either the window is fully spent, or
    // only low-priority work is queued and it's sitting at its own lower
    // ceiling. Either way, waiting for the oldest request to age out of the
    // window is what frees the next slot.
    await sleep(RATE_LIMIT_WINDOW_MS - (Date.now() - requestTimestamps[0]) + 10);
  }
  pumping = false;
}

function throttle(priority: Priority = "low"): Promise<void> {
  return new Promise((resolve) => {
    (priority === "high" ? highQueue : lowQueue).push(resolve);
    pump();
  });
}

// TVmaze rate-limits at ~20 calls/10s per IP, and being a free public API it
// occasionally has brief outages/5xx blips or the request just times out on
// a flaky connection. All of these are worth a couple of backed-off retries
// before we give up and (see withCache) fall back to whatever we last saw.
async function fetchWithRetry(path: string, priority: Priority = "low", retriesLeft = MAX_RETRIES): Promise<Response> {
  const attempt = MAX_RETRIES - retriesLeft;
  await throttle(priority);

  let res: Response;
  try {
    res = await fetchWithTimeout(`${BASE_URL}${path}`);
  } catch (err) {
    // Network failure (offline, DNS hiccup, connection reset, timeout...) —
    // fetch throws rather than resolving with a bad status in this case.
    if (retriesLeft <= 0) throw err;
    await sleep(backoffDelay(attempt));
    return fetchWithRetry(path, priority, retriesLeft - 1);
  }

  if (res.status === 429 && retriesLeft > 0) {
    const retryAfter = Number(res.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffDelay(attempt);
    await sleep(delay);
    return fetchWithRetry(path, priority, retriesLeft - 1);
  }

  // 5xx means the TVmaze server itself is having trouble — also transient.
  if (res.status >= 500 && retriesLeft > 0) {
    await sleep(backoffDelay(attempt));
    return fetchWithRetry(path, priority, retriesLeft - 1);
  }

  return res;
}

function backoffDelay(attempt: number) {
  return Math.min(1000 * 2 ** attempt, 8000);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function get<T>(path: string, priority: Priority = "low"): Promise<T> {
  const res = await fetchWithRetry(path, priority);
  if (!res.ok) {
    throw new Error(`TVmaze request failed (${res.status}): ${path}`);
  }
  return res.json() as Promise<T>;
}

// High priority: typed interactively into Explore's search box, so it should
// jump ahead of whatever background bulk fetches (Watch List, genre-bias
// pass) are already queued rather than wait behind them.
export function searchShows(query: string) {
  return withCache(`search:${query.toLowerCase()}`, ONE_HOUR, () =>
    get<{ score: number; show: TVMazeShow }[]>(`/search/shows?q=${encodeURIComponent(query)}`, "high")
  );
}

// Show info/episodes/cast specifically (not search, schedule, etc.) go through the
// shared cross-user cache first — these are what Watch Next needs for
// every tracked show on every load, the exact case a cold local cache made
// slow. See fetchTvmazeViaSharedCache's own comment for why this table
// (unlike the local `priority` queue below) is safe from the earlier
// Edge-Function concurrency problem: this never calls an Edge Function at
// all, just a direct PostgREST read.
async function getWithSharedCache<T>(path: string, priority: Priority): Promise<T> {
  const shared = await fetchTvmazeViaSharedCache<T>(path);
  if (shared.hit) return shared.payload;
  const data = await get<T>(path, priority);
  writeTvmazeSharedCache(path, data);
  return data;
}

// Defaults to "low" for the many bulk/background callers (Watch List
// prefetch, showStats, recap, tvtimeImport) — but a real cache miss on an
// interactive open (a tap on a show or episode) needs to jump the queue the
// same way searchShows/lookupShowByTvdbId already do, or it sits behind
// whatever background batch happened to be mid-flight (see
// app/show/[id].tsx and app/episode/[id].tsx, which pass "high"). Only
// matters on a genuine miss past the shared cache above — this `priority`
// never affects a shared-cache hit, which is already a fast Postgres read
// regardless.
export function getShow(id: number, priority: Priority = "low") {
  return withCache(`show:${id}`, ONE_DAY, () => getWithSharedCache<TVMazeShow>(`/shows/${id}`, priority));
}

export function getShowEpisodes(id: number, priority: Priority = "low") {
  return withCache(`episodes:${id}`, SIX_HOURS, () =>
    getWithSharedCache<TVMazeEpisode[]>(`/shows/${id}/episodes`, priority)
  );
}

// Same shared cache as show info/episodes — the cast was the one show-page
// request that still always went to TVmaze itself, for every user.
export function getShowCast(id: number, priority: Priority = "low") {
  return withCache(`cast:${id}`, ONE_DAY, () => getWithSharedCache<CastMember[]>(`/shows/${id}/cast`, priority));
}

export function getTodaySchedule(countryCode = "US", date?: string) {
  const dateParam = date ? `&date=${date}` : "";
  return withCache(`schedule:${countryCode}:${date ?? "today"}`, ONE_HOUR, () =>
    get<ScheduleEntry[]>(`/schedule?country=${countryCode}${dateParam}`)
  );
}

export function getShowsIndex(page = 0) {
  return withCache(`index:${page}`, ONE_DAY, () => get<TVMazeShow[]>(`/shows?page=${page}`));
}

// TVmaze's /shows index is ordered by internal ID, which roughly tracks when
// a show was added to their database — recently added/premiered shows sit at
// the very end, not the beginning. Sampling only the first N pages (as we
// used to) means "New releases" is essentially always empty. Finding the
// last page costs a handful of sequential requests, so the result is cached
// for a while and reused.
async function findLastShowsPageIndex(): Promise<number> {
  return withCache("index:lastPage", ONE_DAY, async () => {
    async function pageLength(page: number) {
      try {
        // Routed through getShowsIndex (rather than a raw get() here) so
        // these probe requests hit the same local cache as every other
        // caller asking about the same page, instead of a second,
        // differently-keyed fetch of the exact same resource.
        return (await getShowsIndex(page)).length;
      } catch {
        return 0;
      }
    }
    let lo = 0;
    let hi = 1;
    while ((await pageLength(hi)) > 0) {
      lo = hi;
      hi *= 2;
      if (hi > 5000) break;
    }
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await pageLength(mid)) > 0) lo = mid;
      else hi = mid;
    }
    return lo;
  });
}

// Pulls a sample pool of shows spread evenly across the whole index — used to
// build genre/popularity/recency based Discover categories, since TVmaze has
// no server-side genre, "trending" or "newest" filter. Spreading across the
// full range (rather than just the first pages) is what lets recent premieres
// and less common languages show up at all. Each page is itself cached (see
// getShowsIndex), so repeat visits are fast.
export async function getShowsPool(pageCount: number) {
  const lastPage = await findLastShowsPageIndex();
  const pages =
    lastPage < pageCount || pageCount <= 1
      ? Array.from({ length: Math.min(lastPage, pageCount - 1) + 1 }, (_, i) => i)
      : Array.from({ length: pageCount }, (_, i) =>
          Math.round((i * lastPage) / (pageCount - 1)),
        );
  const uniquePages = Array.from(new Set(pages));
  const results = await mapWithConcurrency(uniquePages, POOL_FETCH_CONCURRENCY, (p) =>
    getShowsIndex(p).catch(() => []),
  );
  return results.flat();
}

// Embeds the parent show — currently only used by the admin reports screen,
// which needs a show name/number to display for an episode-type report
// (the report itself only stores the episode's TVmaze id).
export function getEpisodeWithShow(id: number) {
  return withCache(`episode-with-show:${id}`, ONE_DAY, () =>
    get<TVMazeEpisodeWithShow>(`/episodes/${id}?embed=show`)
  );
}

// Defaults to low priority since the biggest caller (lib/tvtimeImport.ts)
// is a bulk background match over potentially hundreds of shows — but
// lib/tmdb.ts's findTvmazeShowFromTmdbTv passes "high" explicitly, since
// that path is a direct interactive tap in Explore and should jump ahead of
// queued background work the same way searchShows already does.
export function lookupShowByTvdbId(tvdbId: number, priority: Priority = "low"): Promise<TVMazeShow | null> {
  return withCache(`tvdb:${tvdbId}`, SIX_HOURS, async () => {
    const res = await fetchWithRetry(`/lookup/shows?thetvdb=${tvdbId}`, priority);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`TVmaze request failed (${res.status}): /lookup/shows?thetvdb=${tvdbId}`);
    }
    return res.json() as Promise<TVMazeShow>;
  });
}
