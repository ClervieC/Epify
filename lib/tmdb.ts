import { createAsyncStorage } from "@react-native-async-storage/async-storage";
import { getCalendars, getLocales } from "expo-localization";
import { lookupShowByTvdbId, TVMazeShow, Priority } from "./tvmaze";
import { fetchWithTimeout } from "./fetchTimeout";
import { mapWithConcurrency } from "./concurrency";
import { supabase } from "./supabase";

// See the same comment in lib/tvmaze.ts: the package's default export is a
// legacy singleton backed by window.localStorage on web (~5-10MB, shared
// with everything else stored there, including Supabase's own session
// token) — this cache is unbounded, so on web it contributed to filling
// that shared quota entirely. Its own IndexedDB database avoids that.
const storage = createAsyncStorage("tmdb_cache");

const BASE_URL = "https://api.themoviedb.org/3";
const IMAGE_BASE_URL = "https://image.tmdb.org/t/p";
const API_KEY = process.env.EXPO_PUBLIC_TMDB_API_KEY;
const CACHE_PREFIX = "tmdb_cache:";
const ONE_DAY = 24 * 60 * 60 * 1000;
const EDGE_FUNCTION_TIMEOUT_MS = 4000;

const memoryCache = new Map<string, { data: unknown; expiresAt: number }>();

// Same shape as lib/tvmaze.ts's withCache: in-memory for the session,
// persisted to disk across restarts, and falls back to stale data on a
// failed fetch rather than showing an error. Movie metadata never changes
// once published, so a day-long TTL is more than safe.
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
    if (stalePersisted !== undefined) return stalePersisted;
    const memoryStale = memoryCache.get(cacheKey);
    if (memoryStale) return memoryStale.data as T;
    throw err;
  }
}

export interface TMDBSearchResult {
  id: number;
  title: string;
  release_date: string;
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  vote_average: number;
}

export interface TMDBMovieDetails extends TMDBSearchResult {
  runtime: number | null;
  genres: { id: number; name: string }[];
  tagline: string;
}

export interface TMDBCastMember {
  id: number;
  name: string;
  character: string;
  profile_path: string | null;
  order: number;
}

// TMDB's own query params only — the shared-cache path/key (see
// fetchViaSharedCache below) is built from this same helper *without* the
// api_key get() adds separately, so the same path is the cache key
// regardless of which layer serves it.
function pathWithQuery(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  if (!API_KEY) throw new Error("EXPO_PUBLIC_TMDB_API_KEY is not set");
  const res = await fetchWithTimeout(`${BASE_URL}${pathWithQuery(path, { api_key: API_KEY, ...params })}`);
  if (!res.ok) {
    throw new Error(`TMDB request failed (${res.status}): ${path}`);
  }
  return res.json() as Promise<T>;
}

// The shared cross-user cache (supabase/functions/tmdb-cache, tmdb_api_cache
// in supabase/schema.sql, keyed by the exact TMDB path + query string) sits
// *behind* every local withCache below — a hit here means no TMDB call at
// all, from anyone, ever, until that row's TTL lapses. Unlike TVmaze (rate
// limited per caller IP), TMDB's key is one app-wide shared budget, so this
// matters even more at scale. `{ hit: false }` on any failure (network,
// unauthenticated, function down, whatever) — rather than throwing — means
// a hiccup in that infrastructure never blocks getting movie/show data; it
// just falls straight through to fetching TMDB directly, same as before
// this existed.
//
// Reads tmdb_api_cache directly via PostgREST FIRST, before ever touching
// the tmdb-cache Edge Function — a k6 load test at 100 concurrent users
// found PostgREST holding a ~110ms p95, while routing the exact same
// cache-hit request through the self-hosted Deno edge-runtime instead cost
// a ~13.8s p95 (up to 18.6s) purely from the runtime's own request-handling
// concurrency limits (its `per_worker` policy, see supabase/config.toml —
// this is the same root cause documented for the reverted tvmaze-cache
// function, not a data-store latency problem, so making the backing store
// faster — see redis.ts — never fixed it on its own). tmdb_api_cache's RLS
// already grants any authenticated user a direct select (supabase/
// schema.sql), so no server-side change was needed to unlock this path.
// The Edge Function itself is only reached now on a genuine miss/stale row
// — far less frequent, and not driven directly by concurrent *user* count
// the way every cache hit was.
async function fetchViaSharedCache<T>(
  path: string,
  ttlMs: number,
  // getMovieDetailsMany below already read this exact row in its batched
  // query — no point asking PostgREST the same question again per movie.
  skipDirectRead = false
): Promise<{ hit: true; payload: T } | { hit: false }> {
  if (!skipDirectRead) {
    try {
      const { data: row } = await supabase
        .from("tmdb_api_cache")
        .select("payload, fetched_at")
        .eq("path", path)
        .maybeSingle();
      if (row && Date.now() - new Date(row.fetched_at).getTime() < ttlMs) {
        return { hit: true, payload: row.payload as T };
      }
    } catch {
      // Direct read unavailable — fall through to the Edge Function below,
      // which does the same check again (Redis-first) as its own fallback.
    }
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return { hit: false };
    const { data, error } = await supabase.functions.invoke<{ payload: T }>("tmdb-cache", {
      headers: { Authorization: `Bearer ${token}` },
      body: { path, ttlMs },
      // A slow Edge Function (cold start, its Redis backend unreachable…)
      // used to hold each lookup for the full 15s fetch timeout before
      // falling back — a long watchlist then spun for minutes. TMDB itself
      // answers in well under a second, so give up on the function early.
      timeout: EDGE_FUNCTION_TIMEOUT_MS,
    });
    if (error || !data) return { hit: false };
    return { hit: true, payload: data.payload };
  } catch {
    return { hit: false };
  }
}

export function posterUrl(path: string | null, size: "w200" | "w342" | "w500" = "w342") {
  return path ? `${IMAGE_BASE_URL}/${size}${path}` : null;
}

export function backdropUrl(path: string | null, size: "w780" | "w1280" = "w1280") {
  return path ? `${IMAGE_BASE_URL}/${size}${path}` : null;
}

// A missing/empty release_date (unconfirmed date, or no TMDB match at all)
// is treated as "already out" rather than blocked — there's no legitimate
// signal to count down to, and it's far more often an obscure/older title
// TMDB just never dated than a genuinely unannounced future release. Mirrors
// what app/(tabs)/movies.tsx's Upcoming/To Watch split already assumed.
export function isMovieReleased(releaseDate: string | null | undefined): boolean {
  if (!releaseDate) return true;
  return new Date(releaseDate).getTime() <= Date.now();
}

// The app only ever has a title (+ optional year) for a watched movie — TV
// Time's export has no TMDB id — so every lookup is a title search rather
// than a direct id fetch. Cached per title+year since the same movie is
// looked up again every time its detail page (or another with the same
// title) is opened.
export function searchMovie(title: string, year: number | null): Promise<TMDBSearchResult | null> {
  const params: Record<string, string> = { query: title };
  if (year) params.year = String(year);
  const path = pathWithQuery("/search/movie", params);
  return withCache(`search:${title}::${year ?? ""}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBSearchResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBSearchResult[] }>("/search/movie", params);
    if (data.results.length === 0) return null;
    // Prefer an exact release-year match when the search returns several
    // (remakes, sequels sharing a title, etc.) — otherwise take the top hit,
    // which TMDB already ranks by relevance/popularity.
    if (year) {
      const exact = data.results.find((r) => r.release_date?.startsWith(String(year)));
      if (exact) return exact;
    }
    return data.results[0];
  });
}

export function getMovieDetails(tmdbId: number): Promise<TMDBMovieDetails> {
  const path = `/movie/${tmdbId}`;
  return withCache(`movie:${tmdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<TMDBMovieDetails>(path, ONE_DAY);
    if (shared.hit) return shared.payload;
    return get<TMDBMovieDetails>(path);
  });
}

// Movie details for a whole list at once (the Movies tab's To Watch /
// Upcoming / calendar), Supabase first: this device's own cache, then ONE
// batched read of the shared tmdb_api_cache table for everything still
// missing, and only what Supabase doesn't have goes on to the tmdb-cache
// Edge Function / TMDB itself, a few at a time. Doing getMovieDetails per
// movie instead meant one PostgREST round trip + one Edge Function call per
// watchlist entry, which on a long watchlist was slow and failed often.
// Never throws: a movie that can't be resolved anywhere is simply absent
// from the returned map (its stale copy, if any, is used instead).
const BATCH_READ_CHUNK = 100;

export async function getMovieDetailsMany(tmdbIds: number[]): Promise<Map<number, TMDBMovieDetails>> {
  const result = new Map<number, TMDBMovieDetails>();
  const stale = new Map<number, TMDBMovieDetails>();
  const now = Date.now();
  const ids = [...new Set(tmdbIds)];

  function remember(id: number, data: TMDBMovieDetails, fetchedAt: number) {
    const entry = { data, expiresAt: fetchedAt + ONE_DAY };
    memoryCache.set(`movie:${id}`, entry);
    storage.setItem(CACHE_PREFIX + `movie:${id}`, JSON.stringify(entry)).catch(() => {});
    result.set(id, data);
  }

  // 1. This device's cache (memory, then disk).
  let missing: number[] = [];
  await Promise.all(
    ids.map(async (id) => {
      const key = `movie:${id}`;
      const mem = memoryCache.get(key);
      if (mem && mem.expiresAt > now) {
        result.set(id, mem.data as TMDBMovieDetails);
        return;
      }
      try {
        const stored = await storage.getItem(CACHE_PREFIX + key);
        if (stored) {
          const parsed = JSON.parse(stored) as { data: TMDBMovieDetails; expiresAt: number };
          if (parsed.expiresAt > now) {
            memoryCache.set(key, parsed);
            result.set(id, parsed.data);
            return;
          }
          stale.set(id, parsed.data);
        }
      } catch {
        // Corrupt entry — treat as a miss.
      }
      missing.push(id);
    })
  );

  // 2. The shared Supabase cache, one query per 100 movies.
  if (missing.length > 0) {
    for (let i = 0; i < missing.length; i += BATCH_READ_CHUNK) {
      const chunk = missing.slice(i, i + BATCH_READ_CHUNK);
      try {
        const { data: rows, error } = await supabase
          .from("tmdb_api_cache")
          .select("path, payload, fetched_at")
          .in("path", chunk.map((id) => `/movie/${id}`));
        if (error || !rows) continue;
        for (const row of rows as { path: string; payload: TMDBMovieDetails; fetched_at: string }[]) {
          const id = Number(row.path.slice("/movie/".length));
          const fetchedAt = new Date(row.fetched_at).getTime();
          if (now - fetchedAt < ONE_DAY) remember(id, row.payload, fetchedAt);
          else if (!stale.has(id)) stale.set(id, row.payload);
        }
      } catch {
        // Supabase unreachable — everything in this chunk falls through to step 3.
      }
    }
    missing = missing.filter((id) => !result.has(id));
  }

  // 3. Only what Supabase didn't have: Edge Function, then TMDB directly.
  await mapWithConcurrency(missing, 6, async (id) => {
    const path = `/movie/${id}`;
    try {
      const shared = await fetchViaSharedCache<TMDBMovieDetails>(path, ONE_DAY, true);
      const data = shared.hit ? shared.payload : await get<TMDBMovieDetails>(path);
      remember(id, data, Date.now());
    } catch {
      const fallback = stale.get(id);
      if (fallback) result.set(id, fallback);
    }
  });

  return result;
}

// Network-free variant of getMovieDetails, for lib/streaks.ts's genre badge
// tally (see computeGenreCounts) — reads the exact same cache entries
// withCache above would (memory, then disk), but never calls the network
// fetcher on a miss, so a movie whose details were never fetched on this
// device is silently skipped instead of triggering a fresh TMDB request from
// what's meant to stay a cheap, recompute-on-every-visit code path.
export async function getCachedMovieGenres(tmdbId: number): Promise<string[] | null> {
  const cacheKey = `movie:${tmdbId}`;
  const now = Date.now();
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return (cached.data as TMDBMovieDetails).genres.map((g) => g.name);
  try {
    const stored = await storage.getItem(CACHE_PREFIX + cacheKey);
    if (stored) {
      const parsed = JSON.parse(stored) as { data: TMDBMovieDetails; expiresAt: number };
      if (parsed.expiresAt > now) return parsed.data.genres.map((g) => g.name);
    }
  } catch {
    // Corrupt/unavailable cache entry — treat as unknown, same as a miss.
  }
  return null;
}

export function getMovieCast(tmdbId: number): Promise<TMDBCastMember[]> {
  const path = `/movie/${tmdbId}/credits`;
  return withCache(`credits:${tmdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ cast: TMDBCastMember[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ cast: TMDBCastMember[] }>(path);
    return [...data.cast].sort((a, b) => a.order - b.order);
  });
}

export function profileUrl(path: string | null, size: "w185" = "w185") {
  return path ? `${IMAGE_BASE_URL}/${size}${path}` : null;
}

export interface TMDBPerson {
  id: number;
  name: string;
  profile_path: string | null;
  biography: string;
}

export function getPersonDetails(personId: number): Promise<TMDBPerson> {
  const path = `/person/${personId}`;
  return withCache(`person:${personId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<TMDBPerson>(path, ONE_DAY);
    return shared.hit ? shared.payload : await get<TMDBPerson>(path);
  });
}

// A tap on an actor's photo — a show's cast card (lib/tvmaze.ts's
// CastMember, TVmaze-only) or a movie's (TMDBCastMember, which already
// carries this same id) — should surface what else they've been in, movies
// AND shows alike, which only TMDB (not TVmaze) has data for. media_type
// narrows TMDB's combined_credits (which otherwise also contains crew
// roles, documentaries the person directed, etc. mixed into the "cast"
// array's own department field) down to acting roles.
export interface TMDBPersonCredit {
  id: number;
  mediaType: "movie" | "tv";
  title: string;
  posterPath: string | null;
  date: string | null;
  character: string;
}

interface TMDBRawCombinedCredit {
  id: number;
  media_type: "movie" | "tv" | string;
  title?: string;
  name?: string;
  poster_path: string | null;
  release_date?: string;
  first_air_date?: string;
  character?: string;
  popularity: number;
}

export function getPersonCombinedCredits(personId: number): Promise<TMDBPersonCredit[]> {
  const path = `/person/${personId}/combined_credits`;
  return withCache(`person-credits:${personId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ cast: TMDBRawCombinedCredit[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ cast: TMDBRawCombinedCredit[] }>(path);

    // The same title can appear more than once (recurring role credited
    // per-season, a cameo plus a regular role, etc.) — keep just the most
    // popular-looking entry per title rather than listing it twice.
    const byKey = new Map<string, TMDBRawCombinedCredit>();
    for (const c of data.cast) {
      if (c.media_type !== "movie" && c.media_type !== "tv") continue;
      const key = `${c.media_type}:${c.id}`;
      const existing = byKey.get(key);
      if (!existing || c.popularity > existing.popularity) byKey.set(key, c);
    }

    return [...byKey.values()]
      .map((c) => ({
        id: c.id,
        mediaType: c.media_type as "movie" | "tv",
        title: c.title ?? c.name ?? "",
        posterPath: c.poster_path,
        date: c.release_date || c.first_air_date || null,
        character: c.character ?? "",
      }))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  });
}

export interface TMDBPersonSearchResult {
  id: number;
  name: string;
  profile_path: string | null;
}

// Resolves a TVmaze cast member (name only, no TMDB id of its own) to a
// TMDB person — same best-effort, take-the-top-hit approach as searchMovie
// above, since there's no better signal than the name itself to go on.
// Returns null (not a thrown error) on no match, same convention as
// findTvmazeShowFromTmdbTv: a plain "couldn't find this one," not a bug.
export function searchPerson(name: string): Promise<TMDBPersonSearchResult | null> {
  const path = pathWithQuery("/search/person", { query: name });
  return withCache(`search-person:${name}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBPersonSearchResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBPersonSearchResult[] }>("/search/person", { query: name });
    return data.results[0] ?? null;
  });
}

export interface TMDBVideo {
  key: string;
  site: string;
  type: string;
  official: boolean;
}

function pickTrailer(videos: TMDBVideo[]): string | null {
  // TMDB's /videos endpoint returns every clip/featurette/teaser on file,
  // not just trailers — prefer an official YouTube "Trailer", fall back to
  // any YouTube trailer, then give up rather than link to a random clip.
  const youtube = videos.filter((v) => v.site === "YouTube");
  const trailer =
    youtube.find((v) => v.type === "Trailer" && v.official) ?? youtube.find((v) => v.type === "Trailer");
  return trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null;
}

export function getMovieTrailerUrl(tmdbId: number): Promise<string | null> {
  const path = `/movie/${tmdbId}/videos`;
  return withCache(`movie-videos:${tmdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBVideo[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBVideo[] }>(path);
    return pickTrailer(data.results);
  });
}

export function getTvTrailerUrl(tmdbTvId: number): Promise<string | null> {
  const path = `/tv/${tmdbTvId}/videos`;
  return withCache(`tv-videos:${tmdbTvId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBVideo[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBVideo[] }>(path);
    return pickTrailer(data.results);
  });
}

export interface WatchProvider {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
}

export interface WatchProviders {
  link: string | null;
  flatrate: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
}

const EMPTY_PROVIDERS: WatchProviders = { link: null, flatrate: [], rent: [], buy: [] };

// TMDB (via JustWatch) only has this per-country, not globally. Used to be
// guessed from the app's en/fr toggle alone, which put anyone living in
// France with the app in English on the US catalog (and its platforms).
// Now from the device itself: the time zone first, since it follows where
// the person actually is (an English-language browser in Paris still says
// Europe/Paris), then the system locale's region, then the old language
// guess. Computed once — none of these change during a session.
const TIME_ZONE_REGIONS: Record<string, string> = {
  "Europe/Paris": "FR",
  "Europe/Monaco": "MC",
  "Europe/Brussels": "BE",
  "Europe/Luxembourg": "LU",
  "Europe/Zurich": "CH",
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Madrid": "ES",
  "Europe/Lisbon": "PT",
  "Europe/Berlin": "DE",
  "Europe/Vienna": "AT",
  "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL",
  "America/Toronto": "CA",
  "America/Montreal": "CA",
  "America/Vancouver": "CA",
  "Indian/Reunion": "RE",
  "America/Guadeloupe": "GP",
  "America/Martinique": "MQ",
  "Pacific/Tahiti": "PF",
  "Africa/Casablanca": "MA",
  "Africa/Abidjan": "CI",
  "Africa/Dakar": "SN",
  "Africa/Tunis": "TN",
  "Africa/Algiers": "DZ",
};

let deviceRegion: string | null | undefined;
function detectDeviceRegion(): string | null {
  if (deviceRegion !== undefined) return deviceRegion;
  deviceRegion = null;
  try {
    const tz = getCalendars()[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && TIME_ZONE_REGIONS[tz]) deviceRegion = TIME_ZONE_REGIONS[tz];
    else {
      const code = getLocales().find((l) => !!l.regionCode)?.regionCode;
      if (code && /^[A-Z]{2}$/.test(code)) deviceRegion = code;
    }
  } catch {
    // No locale info available — fall back to the language guess below.
  }
  return deviceRegion;
}

export function regionForLanguage(language: "en" | "fr"): string {
  return detectDeviceRegion() ?? (language === "fr" ? "FR" : "US");
}

export function providerLogoUrl(path: string | null, size: "w45" | "w92" = "w45") {
  return path ? `${IMAGE_BASE_URL}/${size}${path}` : null;
}

function pickRegion(
  results: Record<string, { link: string; flatrate?: WatchProvider[]; rent?: WatchProvider[]; buy?: WatchProvider[] }>,
  language: "en" | "fr"
): WatchProviders {
  // A small territory JustWatch doesn't cover (Réunion, Martinique…) falls
  // back to the language's country before the US.
  const region = results[regionForLanguage(language)] ?? results[language === "fr" ? "FR" : "US"] ?? results["US"];
  if (!region) return EMPTY_PROVIDERS;
  return {
    link: region.link,
    flatrate: region.flatrate ?? [],
    rent: region.rent ?? [],
    buy: region.buy ?? [],
  };
}

// The raw TMDB response covers every region at once — caching *that*
// (rather than the single-region result pickRegion below produces) is what
// lets this be shared across every user regardless of their language, and
// also means a device switching language mid-TTL re-derives the right
// region from the same cached payload instead of serving the other
// region's stale pick until the entry expires.
function getMovieWatchProvidersRaw(tmdbId: number) {
  const path = `/movie/${tmdbId}/watch/providers`;
  return withCache(`movie-providers-raw:${tmdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: Record<string, any> }>(path, ONE_DAY);
    if (shared.hit) return shared.payload.results;
    return get<{ results: Record<string, any> }>(path).then((d) => d.results);
  });
}

export async function getMovieWatchProviders(tmdbId: number, language: "en" | "fr"): Promise<WatchProviders> {
  return pickRegion(await getMovieWatchProvidersRaw(tmdbId), language);
}

function getTvWatchProvidersRaw(tmdbTvId: number) {
  const path = `/tv/${tmdbTvId}/watch/providers`;
  return withCache(`tv-providers-raw:${tmdbTvId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: Record<string, any> }>(path, ONE_DAY);
    if (shared.hit) return shared.payload.results;
    return get<{ results: Record<string, any> }>(path).then((d) => d.results);
  });
}

export async function getTvWatchProviders(tmdbTvId: number, language: "en" | "fr"): Promise<WatchProviders> {
  return pickRegion(await getTvWatchProvidersRaw(tmdbTvId), language);
}

export function getMovieRecommendations(tmdbId: number): Promise<TMDBSearchResult[]> {
  const path = `/movie/${tmdbId}/recommendations`;
  return withCache(`movie-recs:${tmdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBSearchResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBSearchResult[] }>(path);
    return data.results.slice(0, 12);
  });
}

// The movie page needs details, cast, trailer, providers and recommendations
// together — five TMDB requests (each possibly Supabase → edge function →
// TMDB) when asked for one by one. This gets them all in one request with
// append_to_response, then seeds each of the five functions above' own
// local cache entries with exactly what they'd have produced, so the page's
// usual calls right after all resolve locally. Skipped when those entries
// are already fresh on this device. Never throws: on failure the five calls
// just fetch individually, as before.
const MOVIE_BUNDLE_APPEND = "credits,videos,watch/providers,recommendations";
const movieBundleInFlight = new Map<number, Promise<void>>();

interface TMDBMovieBundle extends TMDBMovieDetails {
  credits?: { cast: TMDBCastMember[] };
  videos?: { results: TMDBVideo[] };
  "watch/providers"?: { results: Record<string, any> };
  recommendations?: { results: TMDBSearchResult[] };
}

export function primeMovieBundle(tmdbId: number): Promise<void> {
  const existing = movieBundleInFlight.get(tmdbId);
  if (existing) return existing;
  const run = (async () => {
    const now = Date.now();
    const keys = [`movie:${tmdbId}`, `credits:${tmdbId}`, `movie-videos:${tmdbId}`, `movie-providers-raw:${tmdbId}`, `movie-recs:${tmdbId}`];
    const fresh = await Promise.all(keys.map((k) => isFreshLocally(k, now)));
    if (fresh.every(Boolean)) return;

    const params = { append_to_response: MOVIE_BUNDLE_APPEND };
    const path = pathWithQuery(`/movie/${tmdbId}`, params);
    const shared = await fetchViaSharedCache<TMDBMovieBundle>(path, ONE_DAY);
    const bundle = shared.hit ? shared.payload : await get<TMDBMovieBundle>(`/movie/${tmdbId}`, params);

    const { credits, videos, recommendations, "watch/providers": providers, ...details } = bundle;
    seedCache(`movie:${tmdbId}`, details, now);
    if (credits) seedCache(`credits:${tmdbId}`, [...credits.cast].sort((a, b) => a.order - b.order), now);
    if (videos) seedCache(`movie-videos:${tmdbId}`, pickTrailer(videos.results), now);
    if (providers) seedCache(`movie-providers-raw:${tmdbId}`, providers.results, now);
    if (recommendations) seedCache(`movie-recs:${tmdbId}`, recommendations.results.slice(0, 12), now);
  })()
    .catch(() => {})
    .finally(() => movieBundleInFlight.delete(tmdbId));
  movieBundleInFlight.set(tmdbId, run);
  return run;
}

function seedCache(cacheKey: string, data: unknown, now: number) {
  const entry = { data, expiresAt: now + ONE_DAY };
  memoryCache.set(cacheKey, entry);
  storage.setItem(CACHE_PREFIX + cacheKey, JSON.stringify(entry)).catch(() => {});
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

// Same idea for a show page's TMDB extras (trailer, providers,
// recommendations): three requests become one /tv/{id} with them appended.
const TV_BUNDLE_APPEND = "videos,watch/providers,recommendations";
const tvBundleInFlight = new Map<number, Promise<void>>();

export function primeTvBundle(tmdbTvId: number): Promise<void> {
  const existing = tvBundleInFlight.get(tmdbTvId);
  if (existing) return existing;
  const run = (async () => {
    const now = Date.now();
    const keys = [`tv-videos:${tmdbTvId}`, `tv-providers-raw:${tmdbTvId}`, `tv-recs:${tmdbTvId}`];
    const fresh = await Promise.all(keys.map((k) => isFreshLocally(k, now)));
    if (fresh.every(Boolean)) return;

    const params = { append_to_response: TV_BUNDLE_APPEND };
    const path = pathWithQuery(`/tv/${tmdbTvId}`, params);
    type Bundle = {
      videos?: { results: TMDBVideo[] };
      "watch/providers"?: { results: Record<string, any> };
      recommendations?: { results: TMDBTvResult[] };
    };
    const shared = await fetchViaSharedCache<Bundle>(path, ONE_DAY);
    const bundle = shared.hit ? shared.payload : await get<Bundle>(`/tv/${tmdbTvId}`, params);
    if (bundle.videos) seedCache(`tv-videos:${tmdbTvId}`, pickTrailer(bundle.videos.results), now);
    if (bundle["watch/providers"]) seedCache(`tv-providers-raw:${tmdbTvId}`, bundle["watch/providers"].results, now);
    if (bundle.recommendations) seedCache(`tv-recs:${tmdbTvId}`, bundle.recommendations.results.slice(0, 12), now);
  })()
    .catch(() => {})
    .finally(() => tvBundleInFlight.delete(tmdbTvId));
  tvBundleInFlight.set(tmdbTvId, run);
  return run;
}

// Multi-result search (for the Explore "search everything" box) — distinct
// from searchMovie above, which picks the single best match for a known
// watched title. Cached per query since the same text is often retyped.
export function searchMovies(query: string): Promise<TMDBSearchResult[]> {
  const path = pathWithQuery("/search/movie", { query });
  return withCache(`searchAll:${query}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBSearchResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBSearchResult[] }>("/search/movie", { query });
    return data.results;
  });
}

function cachedMovieList(path: string, params: Record<string, string> = {}) {
  const fullPath = pathWithQuery(path, params);
  return () =>
    withCache(`list:${fullPath}`, ONE_DAY, async () => {
      const shared = await fetchViaSharedCache<{ results: TMDBSearchResult[] }>(fullPath, ONE_DAY);
      const data = shared.hit ? shared.payload : await get<{ results: TMDBSearchResult[] }>(path, params);
      return data.results;
    });
}

export const getPopularMovies = cachedMovieList("/movie/popular");
export const getTopRatedMovies = cachedMovieList("/movie/top_rated");
export const getNowPlayingMovies = cachedMovieList("/movie/now_playing");
export const getUpcomingMovies = cachedMovieList("/movie/upcoming");

// Paginated version of the four fixed lists above, for the "View All"
// browse screen (see app/browse.tsx) — a home-screen preview row only ever
// needs page 1 (what getPopularMovies etc. already fetch), but scrolling
// through everything needs the rest of TMDB's ~500 pages on demand.
export function fetchMovieListPage(
  path: string,
  page: number,
  extraParams: Record<string, string> = {}
): Promise<TMDBSearchResult[]> {
  return cachedMovieList(path, { ...extraParams, page: String(page) })();
}

// "For You" (see lib/forYou.ts) — popularity-sorted discover filtered to the
// genres the user actually watches most, rather than one more generic
// popular/top-rated list. Cache key includes the genre list since unlike the
// four lists above, this varies per user, not just per day — the shared
// cache still helps whenever two users' top genres happen to match, not
// just identical ones.
export function getForYouMovies(genreIds: number[]): Promise<TMDBSearchResult[]> {
  if (genreIds.length === 0) return Promise.resolve([]);
  const params = { with_genres: genreIds.join(","), sort_by: "popularity.desc" };
  const path = pathWithQuery("/discover/movie", params);
  return withCache(`for-you-movies:${genreIds.join(",")}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBSearchResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBSearchResult[] }>("/discover/movie", params);
    return data.results;
  });
}

// TVmaze and TMDB use entirely different internal ids for the same show, but
// both link out to the same third-party TheTVDB id — TMDB exposes it via
// /tv/{id}/external_ids, and TVmaze already has a lookup-by-tvdb-id endpoint
// (lib/tvmaze.ts's lookupShowByTvdbId, used elsewhere for TV Time imports).
// Chaining the two is what lets a TMDB-sourced show result resolve to the
// TVmaze id the rest of this app is built around (tracking, episodes, ...).
// Not every TMDB show has a tvdb_id on file, so this can legitimately
// return null — callers should treat that as "no match found", not an error.
interface TMDBTvExternalIds {
  tvdb_id: number | null;
  imdb_id: string | null;
}

function getTvExternalIds(tmdbTvId: number): Promise<TMDBTvExternalIds> {
  const path = `/tv/${tmdbTvId}/external_ids`;
  return withCache(`tv-external:${tmdbTvId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<TMDBTvExternalIds>(path, ONE_DAY);
    if (shared.hit) return shared.payload;
    return get<TMDBTvExternalIds>(path);
  });
}

// Defaults to "high" for the interactive case (a direct tap in Explore that
// should jump the TVmaze queue) — Explore's background prefetch of every
// visible discover-category card (see explore.tsx) passes "low" explicitly,
// so a bulk pass over 40-80 cards never delays an actual interactive request.
export async function findTvmazeShowFromTmdbTv(
  tmdbTvId: number,
  priority: Priority = "high"
): Promise<TVMazeShow | null> {
  const external = await getTvExternalIds(tmdbTvId);
  if (!external.tvdb_id) return null;
  const show = await lookupShowByTvdbId(external.tvdb_id, priority);
  // Write-through into the shared resolution cache below regardless of
  // which screen/priority triggered this — a show resolved from a direct
  // tap, "View more", or a search is just as permanently valid as one
  // resolved by Explore's own background prefetch, so every caller
  // contributes to the same cache.
  if (show) cacheResolvedTvmazeShow(tmdbTvId, show);
  return show;
}

// A TMDB TV id's matching TVmaze show never changes once resolved — unlike
// tmdb_api_cache/tvmaze_api_cache above, this has no TTL, just "do we
// already know this one." Explore's discover-category cards (app/(tabs)/
// explore.tsx) batch-read this in ONE request for everything on screen
// before falling back to the chained TMDB external-ids + TVmaze lookup
// above one card at a time — that chain is still correct, just slower when
// done per-card for 40-80 cards at once. "View more" (app/browse.tsx) and
// Explore's own text search deliberately skip this read (their result sets
// are large/dynamic, not the same small fixed set of discover-category
// cards every user sees), but still benefit from the write-through above.
export async function fetchResolvedTvmazeShows(tmdbTvIds: number[]): Promise<Map<number, TVMazeShow>> {
  if (tmdbTvIds.length === 0) return new Map();
  try {
    const { data, error } = await supabase
      .from("tmdb_tvmaze_resolved")
      .select("tmdb_tv_id, tvmaze_show")
      .in("tmdb_tv_id", tmdbTvIds);
    if (error || !data) return new Map();
    return new Map((data as { tmdb_tv_id: number; tvmaze_show: TVMazeShow }[]).map((row) => [row.tmdb_tv_id, row.tvmaze_show]));
  } catch {
    return new Map();
  }
}

// Fire-and-forget (mirrors lib/tvmaze.ts's writeTvmazeSharedCache) — a
// failed write here just means the next reader falls back to the normal
// chained resolution, same as a cache miss today.
function cacheResolvedTvmazeShow(tmdbTvId: number, show: TVMazeShow): void {
  (async () => {
    try {
      await supabase.from("tmdb_tvmaze_resolved").upsert({ tmdb_tv_id: tmdbTvId, tvmaze_show: show });
    } catch {
      // Best-effort — see comment above.
    }
  })();
}

// The other direction of the same bridge: a TVmaze show (see
// TVMazeShow.externals.thetvdb) resolving to its TMDB id, so show/[id].tsx
// can show TMDB-only data (watch providers, trailer, recommendations) that
// TVmaze itself doesn't have. TMDB's /find endpoint accepts an external id
// directly — no need to search by title/year the way movies do.
export function findTmdbTvFromTvdbId(tvdbId: number): Promise<number | null> {
  const params = { external_source: "tvdb_id" };
  const path = pathWithQuery(`/find/${tvdbId}`, params);
  return withCache(`find-tvdb:${tvdbId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ tv_results: { id: number }[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ tv_results: { id: number }[] }>(`/find/${tvdbId}`, params);
    return data.tv_results[0]?.id ?? null;
  });
}

export function getTvRecommendations(tmdbTvId: number): Promise<TMDBTvResult[]> {
  const path = `/tv/${tmdbTvId}/recommendations`;
  return withCache(`tv-recs:${tmdbTvId}`, ONE_DAY, async () => {
    const shared = await fetchViaSharedCache<{ results: TMDBTvResult[] }>(path, ONE_DAY);
    const data = shared.hit ? shared.payload : await get<{ results: TMDBTvResult[] }>(path);
    return data.results.slice(0, 12);
  });
}

export interface TMDBTvResult {
  id: number;
  name: string;
  first_air_date: string;
  poster_path: string | null;
  vote_average: number;
}


function cachedTvList(path: string, params: Record<string, string> = {}) {
  const fullPath = pathWithQuery(path, params);
  return () =>
    withCache(`tvlist:${path}:${JSON.stringify(params)}`, ONE_DAY, async () => {
      const shared = await fetchViaSharedCache<{ results: TMDBTvResult[] }>(fullPath, ONE_DAY);
      const data = shared.hit ? shared.payload : await get<{ results: TMDBTvResult[] }>(path, params);
      return data.results;
    });
}

// Same 4-category shape as the movie side (Popular/Top Rated/Now
// Playing/Upcoming) — TV's closest equivalents to "in theaters" and
// "upcoming" are "on the air" (currently airing new episodes) and a
// discover query for shows premiering from today onward, since TMDB has no
// dedicated /tv/upcoming endpoint the way it does for movies.
export const getPopularTv = cachedTvList("/tv/popular");
export const getTopRatedTv = cachedTvList("/tv/top_rated");
export const getOnTheAirTv = cachedTvList("/tv/on_the_air");
export function getUpcomingTv() {
  const today = new Date().toISOString().slice(0, 10);
  return cachedTvList("/discover/tv", {
    "first_air_date.gte": today,
    sort_by: "popularity.desc",
  })();
}

// "For You" (see lib/forYou.ts) — same idea as getForYouMovies above, TV side.
export function getForYouTv(genreIds: number[]): Promise<TMDBTvResult[]> {
  if (genreIds.length === 0) return Promise.resolve([]);
  return cachedTvList("/discover/tv", { with_genres: genreIds.join(","), sort_by: "popularity.desc" })();
}

// TV equivalent of fetchMovieListPage above, same reasoning.
export function fetchTvListPage(
  path: string,
  page: number,
  extraParams: Record<string, string> = {}
): Promise<TMDBTvResult[]> {
  return cachedTvList(path, { ...extraParams, page: String(page) })();
}

export interface TMDBGenre {
  id: number;
  name: string;
}

// TMDB's own genre list (not the small curated GENRE_DEFS in lib/streaks.ts,
// which is for badge tallying and keyed by name substring, not id) — for
// the genre filter chips on the browse/search screens. Effectively static
// (TMDB adds a new genre maybe once every few years) and language-dependent
// for its display names, so a week-long TTL keyed by language is plenty.
// `language` is this app's own "en"|"fr" toggle (see regionForLanguage
// above for the same conversion, TMDB itself wants the fuller xx-XX form).
function tmdbLanguageTag(language: "en" | "fr"): string {
  return language === "fr" ? "fr-FR" : "en-US";
}

export function getMovieGenres(language: "en" | "fr"): Promise<TMDBGenre[]> {
  const path = pathWithQuery("/genre/movie/list", { language: tmdbLanguageTag(language) });
  return withCache(`genres:movie:${language}`, ONE_DAY * 7, async () => {
    const shared = await fetchViaSharedCache<{ genres: TMDBGenre[] }>(path, ONE_DAY * 7);
    const data = shared.hit ? shared.payload : await get<{ genres: TMDBGenre[] }>("/genre/movie/list", { language: tmdbLanguageTag(language) });
    return data.genres;
  });
}

export function getTvGenres(language: "en" | "fr"): Promise<TMDBGenre[]> {
  const path = pathWithQuery("/genre/tv/list", { language: tmdbLanguageTag(language) });
  return withCache(`genres:tv:${language}`, ONE_DAY * 7, async () => {
    const shared = await fetchViaSharedCache<{ genres: TMDBGenre[] }>(path, ONE_DAY * 7);
    const data = shared.hit ? shared.payload : await get<{ genres: TMDBGenre[] }>("/genre/tv/list", { language: tmdbLanguageTag(language) });
    return data.genres;
  });
}

export interface TMDBWatchProviderOption {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
}

// Curated list for the browse-by-platform filter chips (see app/browse.tsx)
// — TMDB's /watch/providers/{movie|tv} returns dozens of regional providers
// ranked by `display_priority` for that region (lower = more prominent
// there), so this keeps only the top ones instead of dumping all of them on
// the user. Same weekly TTL as the genre lists above, which change about as
// rarely.
function cachedWatchProviderList(kind: "movie" | "tv", language: "en" | "fr") {
  const region = regionForLanguage(language);
  const path = pathWithQuery(`/watch/providers/${kind}`, { watch_region: region });
  return withCache(`watch-providers:${kind}:${region}`, ONE_DAY * 7, async () => {
    type RawProviderList = {
      results: (TMDBWatchProviderOption & { display_priorities?: Record<string, number>; display_priority?: number })[];
    };
    const shared = await fetchViaSharedCache<RawProviderList>(path, ONE_DAY * 7);
    const data = shared.hit ? shared.payload : await get<RawProviderList>(`/watch/providers/${kind}`, { watch_region: region });
    return data.results
      .slice()
      .sort(
        (a, b) =>
          (a.display_priorities?.[region] ?? a.display_priority ?? 999) -
          (b.display_priorities?.[region] ?? b.display_priority ?? 999)
      )
      .slice(0, 20)
      .map((p) => ({ provider_id: p.provider_id, provider_name: p.provider_name, logo_path: p.logo_path }));
  });
}

export function getMovieWatchProviderList(language: "en" | "fr"): Promise<TMDBWatchProviderOption[]> {
  return cachedWatchProviderList("movie", language);
}

export function getTvWatchProviderList(language: "en" | "fr"): Promise<TMDBWatchProviderOption[]> {
  return cachedWatchProviderList("tv", language);
}
