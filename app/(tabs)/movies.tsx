import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  Pressable,
  Animated,
  FlatList,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter, useFocusEffect } from "expo-router";
import {
  fetchUserMovies,
  fetchMovieWatchlist,
  setMovieWatched,
  UserMovie,
} from "../../lib/userMovies";
import {
  getMovieDetailsMany,
  isMovieReleased,
  posterUrl,
  TMDBMovieDetails,
} from "../../lib/tmdb";
import {
  loadMoviesSnapshot,
  saveMoviesSnapshot,
  loadReleaseInfo,
  saveReleaseInfo,
  MovieReleaseInfo,
  ReleaseInfoStore,
} from "../../lib/moviesSnapshot";
import { diffDaysFromToday } from "../../lib/dates";
import { MovieCard } from "../../components/MovieCard";
import { EmptyState } from "../../components/EmptyState";
import { Pill } from "../../components/Pill";
import { WatchedCheck } from "../../components/WatchedCheck";
import { SkeletonMovieRowList } from "../../components/Skeleton";
import {
  UpcomingCalendar,
  CalendarGranularityToggle,
  CalendarItem,
  Granularity as CalendarGranularity,
} from "../../components/UpcomingCalendar";
import { useColors, radius, type, hueForTitle, dropShadow, Colors } from "../../lib/theme";
import { fetchRoomTagsByContent, RoomTag } from "../../lib/rooms";
import { useLiveSync } from "../../lib/liveSync";
import { useLanguage } from "../../lib/i18n";
import { useGrowIn, useMountIn, useScalePress } from "../../lib/animations";
import { useScrollToTopOnTabPress } from "../../lib/useScrollToTopOnTabPress";

const SCREEN_PADDING = 16;
const GAP = 12;
// Target poster width matches ShowCard's 110px elsewhere in the app — fixed
// 3 columns stretched edge-to-edge looks fine on a phone but turns into
// three enormous tiles on a wide desktop-web viewport, so the column count
// grows with the available width instead of the tiles.
const TARGET_COLUMN_WIDTH = 110;

type Block =
  | { type: "header"; key: string; year: number }
  | { type: "row"; key: string; items: UserMovie[] };

type MoviesTab = "list" | "toWatch" | "upcoming";
type UpcomingEntry = { movie: UserMovie; tmdb: MovieReleaseInfo | null };

// Release info kept on the device is rechecked against TMDB at most this
// often (a release date rarely moves); a movie it doesn't know yet is always
// fetched right away.
const RELEASE_INFO_RECHECK_MS = 24 * 60 * 60 * 1000;

// Mirrors app/(tabs)/profile.tsx's own reload throttle — this screen's
// useFocusEffect fires on every return to the Movies tab, and reload() was
// unconditionally refetching both collections every time, which in turn
// re-triggered the Upcoming tab's TMDB-lookup effect below even while
// sitting on the "list" sub-tab.
const MIN_RELOAD_INTERVAL_MS = 10_000;
// Device-local UI preference, same reasoning as lib/onboarding.ts's use of
// the default AsyncStorage rather than createAsyncStorage's IndexedDB
// variant — this is a single small boolean, not a cache.
const SORT_STORAGE_KEY = "movies_to_watch_sort_asc_v1";

export default function MoviesScreen() {
  const router = useRouter();
  // To Watch first: what you'd actually pick from tonight, rather than the
  // history of what you've already seen.
  const [tab, setTab] = useState<MoviesTab>("toWatch");
  const [movies, setMovies] = useState<UserMovie[]>([]);
  const [watchlist, setWatchlist] = useState<UserMovie[]>([]);
  // Holds every watchlist entry cross-referenced against TMDB, regardless of
  // which of the two release-based tabs is active — split into toWatchList/
  // upcomingList below rather than fetched separately per tab, since it's
  // the same TMDB lookup pass either way.
  const [resolvedWatchlist, setResolvedWatchlist] = useState<
    UpcomingEntry[] | null
  >(null);
  const [loaded, setLoaded] = useState(false);
  // Release-date order for "To Watch" only — Upcoming stays soonest-first
  // always, since a countdown list read newest-release-first isn't a
  // meaningful alternative view the way it is for an already-released queue.
  const [toWatchSortAsc, setToWatchSortAsc] = useState(true);
  // Restores the last-picked sort direction — without this every app
  // restart silently reset back to ascending regardless of what was chosen
  // last.
  useEffect(() => {
    AsyncStorage.getItem(SORT_STORAGE_KEY).then((value) => {
      if (value !== null) setToWatchSortAsc(value === "true");
    });
  }, []);
  function toggleToWatchSort() {
    setToWatchSortAsc((prev) => {
      const next = !prev;
      AsyncStorage.setItem(SORT_STORAGE_KEY, String(next)).catch(() => {});
      return next;
    });
  }
  const [listLayout, setListLayout] = useState<"grid" | "list">("grid");
  useEffect(() => {
    AsyncStorage.getItem("movies_list_layout").then((value) => {
      if (value === "grid" || value === "list") setListLayout(value);
    });
  }, []);
  function changeListLayout(mode: "grid" | "list") {
    setListLayout(mode);
    AsyncStorage.setItem("movies_list_layout", mode).catch(() => {});
  }
  const [upcomingViewMode, setUpcomingViewMode] = useState<"list" | "calendar">("list");
  useEffect(() => {
    AsyncStorage.getItem("movies_upcoming_view_mode").then((value) => {
      if (value === "list" || value === "calendar") setUpcomingViewMode(value);
    });
  }, []);
  function changeUpcomingViewMode(mode: "list" | "calendar") {
    setUpcomingViewMode(mode);
    AsyncStorage.setItem("movies_upcoming_view_mode", mode).catch(() => {});
  }
  // Owned here (rather than inside UpcomingCalendar) now that the component
  // takes it as a controlled prop — see components/UpcomingCalendar.tsx.
  const [calendarGranularity, setCalendarGranularity] = useState<CalendarGranularity>("month");
  useEffect(() => {
    AsyncStorage.getItem("calendar_movies_granularity").then((value) => {
      if (value === "month" || value === "week") setCalendarGranularity(value);
    });
  }, []);
  function changeCalendarGranularity(next: CalendarGranularity) {
    setCalendarGranularity(next);
    AsyncStorage.setItem("calendar_movies_granularity", next).catch(() => {});
  }
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t } = useLanguage();
  const { width } = useWindowDimensions();
  const columns = Math.max(
    3,
    Math.floor(
      (width - SCREEN_PADDING * 2 + GAP) / (TARGET_COLUMN_WIDTH + GAP),
    ),
  );
  const underlineGrow = useGrowIn(tab);
  const listRef = useRef<FlatList<Block>>(null);
  const toWatchListRef = useRef<FlatList<UpcomingEntry>>(null);
  const upcomingListRef = useRef<FlatList<UpcomingEntry>>(null);
  useScrollToTopOnTabPress(() => {
    const ref =
      tab === "list"
        ? listRef
        : tab === "toWatch"
          ? toWatchListRef
          : upcomingListRef;
    ref.current?.scrollToOffset({ offset: 0, animated: true });
  });

  // Guards the snapshot hydration below against overwriting real data with a
  // stale disk snapshot once the real fetch has already landed — set the
  // moment either one actually paints, never just on focus/mount.
  const hasLoadedOnce = useRef(false);
  const lastLoadedAt = useRef(0);
  // Bumped at the start of every reload() and by handleUnwatched/
  // handleRewatched below — a reload already in flight (e.g. from a focus
  // just before the user unwatches/rewatches a card) could otherwise resolve
  // after that mutation's own functional setState and silently revert it
  // with the pre-mutation list it fetched.
  const moviesVersionRef = useRef(0);
  const reload = useCallback(() => {
    lastLoadedAt.current = Date.now();
    const myVersion = ++moviesVersionRef.current;
    Promise.all([fetchUserMovies(), fetchMovieWatchlist()])
      .then(([w, wl]) => {
        if (moviesVersionRef.current !== myVersion) return;
        setMovies(w);
        setWatchlist(wl);
        hasLoadedOnce.current = true;
        saveMoviesSnapshot({ movies: w, watchlist: wl });
      })
      .finally(() => setLoaded(true));
  }, []);

  // Cold-launch hydration: paint the last known movies/watchlist from disk
  // immediately instead of a blank/spinner screen until fetchUserMovies()/
  // fetchMovieWatchlist() come back over the network — mirrors the Shows
  // tab's watchingSnapshot. Only runs once, before the first real reload();
  // the focus-triggered reload() below still runs and overwrites this as
  // soon as it lands.
  useEffect(() => {
    let active = true;
    loadMoviesSnapshot().then((snapshot) => {
      if (!active || !snapshot || hasLoadedOnce.current) return;
      setMovies(snapshot.movies);
      setWatchlist(snapshot.watchlist);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Date.now() - lastLoadedAt.current < MIN_RELOAD_INTERVAL_MS) return;
      reload();
    }, [reload]),
  );

  // Movies on one of the viewer's rooms' lists — flagged in To Watch so
  // they read as "watch with the room", same as the Shows tab's Watch List.
  const [roomByMovie, setRoomByMovie] = useState<Map<number, RoomTag>>(new Map());
  useFocusEffect(
    useCallback(() => {
      let active = true;
      fetchRoomTagsByContent().then(({ movies }) => active && setRoomByMovie(movies));
      return () => {
        active = false;
      };
    }, []),
  );

  // Changes made on another device (or while this one sat in the
  // background) — see lib/liveSync.ts. Replaces the old web-only "reload if
  // the browser tab was hidden 5+ minutes" listener.
  useLiveSync(() => {
    reload();
  }, "movies");

  // Stable references (empty deps, functional setState) so MovieCard's
  // memo() can actually skip re-rendering every other card in the grid when
  // just one is unwatched/rewatched — an inline arrow function recreated on
  // every render would defeat that regardless of memo.
  const handleUnwatched = useCallback((id: string) => {
    moviesVersionRef.current++;
    setMovies((prev) => prev.filter((m) => m.id !== id));
  }, []);
  const handleRewatched = useCallback((updated: UserMovie) => {
    moviesVersionRef.current++;
    setMovies((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  }, []);

  // Everything added to the watchlist (from Explore or a movie's detail
  // page) ends up on one of these two tabs, split by whether it's actually
  // out yet: To Watch is the "haven't watched yet, but could tonight" queue
  // (already released, or no TMDB match to check against), Upcoming is
  // strictly future-release titles with a countdown instead of a watched
  // checkmark (see UpcomingRow — there's nothing to mark watched yet).
  // Release dates come from TMDB, kept on the device (see resolveList
  // below). Only done once one of the two release-based tabs is opened.
  // Release dates/posters for every movie, from the device first (see
  // loadReleaseInfo in lib/moviesSnapshot.ts). A ref, not state: it's only
  // read when building the lists, and the lists themselves are the state.
  const releaseInfoRef = useRef<ReleaseInfoStore | null>(null);
  const releaseInfoLoaded = useRef<Promise<void> | null>(null);
  function ensureReleaseInfoLoaded() {
    if (!releaseInfoLoaded.current) {
      releaseInfoLoaded.current = loadReleaseInfo().then((store) => {
        releaseInfoRef.current = store ?? { checkedAt: 0, byId: {} };
      });
    }
    return releaseInfoLoaded.current;
  }

  function entriesFromLocal(list: UserMovie[]): UpcomingEntry[] {
    const byId = releaseInfoRef.current?.byId ?? {};
    return list.map((m) => ({ movie: m, tmdb: (m.tmdb_id && byId[m.tmdb_id]) || null }));
  }

  // Fetches TMDB details for `ids` (all of them, or only the unknown ones)
  // and folds the release info into the device store.
  async function refreshReleaseInfo(ids: number[], fullRecheck: boolean) {
    if (ids.length === 0) return;
    const details = await getMovieDetailsMany(ids).catch(() => new Map<number, TMDBMovieDetails>());
    const store = releaseInfoRef.current ?? { checkedAt: 0, byId: {} };
    const byId = { ...store.byId };
    for (const [id, d] of details) byId[id] = { release_date: d.release_date, poster_path: d.poster_path };
    releaseInfoRef.current = { checkedAt: fullRecheck ? Date.now() : store.checkedAt, byId };
    saveReleaseInfo(releaseInfoRef.current);
  }

  // Shows what the device already knows right away, then fills in. The list
  // is only cleared (skeleton) when nothing is known yet — a reload or a
  // revalidation keeps the current list on screen instead of starting over.
  async function resolveList(list: UserMovie[], apply: (entries: UpcomingEntry[]) => void, isActive: () => boolean) {
    await ensureReleaseInfoLoaded();
    if (!isActive()) return;
    const known = releaseInfoRef.current!.byId;
    const ids = [...new Set(list.map((m) => m.tmdb_id).filter((id): id is number => !!id))];
    const unknown = ids.filter((id) => !known[id]);
    if (unknown.length < ids.length || ids.length === 0) apply(entriesFromLocal(list));
    if (unknown.length > 0) {
      await refreshReleaseInfo(unknown, false);
      if (!isActive()) return;
      apply(entriesFromLocal(list));
    }
    if (Date.now() - (releaseInfoRef.current?.checkedAt ?? 0) > RELEASE_INFO_RECHECK_MS) {
      await refreshReleaseInfo(ids, true);
      if (!isActive()) return;
      apply(entriesFromLocal(list));
    }
  }

  const resolvedForWatchlistRef = useRef<UserMovie[] | null>(null);
  useEffect(() => {
    if (tab !== "toWatch" && tab !== "upcoming") return;
    if (resolvedForWatchlistRef.current === watchlist) return;
    resolvedForWatchlistRef.current = watchlist;
    let active = true;
    resolveList(watchlist, setResolvedWatchlist, () => active);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchlist, tab]);

  // Same pass for the watched list — the Upcoming calendar (see
  // upcomingCalendarItems below) shows movies from all 3 lists, so a
  // watched movie needs its release date too to land on the right day.
  const [resolvedMovies, setResolvedMovies] = useState<UpcomingEntry[] | null>(null);
  const resolvedForMoviesRef = useRef<UserMovie[] | null>(null);
  useEffect(() => {
    if (tab !== "upcoming") return;
    if (resolvedForMoviesRef.current === movies) return;
    resolvedForMoviesRef.current = movies;
    let active = true;
    resolveList(movies, setResolvedMovies, () => active);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movies, tab]);

  function isFutureRelease(entry: UpcomingEntry) {
    return !isMovieReleased(entry.tmdb?.release_date);
  }

  const toWatchList = useMemo(() => {
    if (!resolvedWatchlist) return null;
    const direction = toWatchSortAsc ? 1 : -1;
    return resolvedWatchlist
      .filter((e) => !isFutureRelease(e))
      .sort((a, b) => {
        const aTime = a.tmdb?.release_date
          ? new Date(a.tmdb.release_date).getTime()
          : -Infinity;
        const bTime = b.tmdb?.release_date
          ? new Date(b.tmdb.release_date).getTime()
          : -Infinity;
        return (aTime - bTime) * direction;
      });
  }, [resolvedWatchlist, toWatchSortAsc]);

  const upcomingList = useMemo(() => {
    if (!resolvedWatchlist) return null;
    return resolvedWatchlist.filter(isFutureRelease).sort((a, b) => {
      const aTime = new Date(a.tmdb!.release_date).getTime();
      const bTime = new Date(b.tmdb!.release_date).getTime();
      return aTime - bTime;
    });
  }, [resolvedWatchlist]);

  // Feeds UpcomingCalendar (components/UpcomingCalendar.tsx) — every movie
  // across all 3 lists (Ma liste/To Watch/Upcoming), not just future
  // releases: resolvedWatchlist already covers both To Watch and Upcoming
  // unfiltered, and resolvedMovies (above) adds the watched list, so a
  // movie lands on its actual release date's cell regardless of whether
  // that date is in the past or future. release_date is a plain YYYY-MM-DD
  // string with no timezone (unlike TVmaze's airstamp) — used as the
  // calendar's day-bucket key exactly as-is, never parsed through `new
  // Date()`, since doing that and then applying any local-time operation
  // can shift it a day depending on the viewer's timezone. Entries with no
  // tmdb_id are dropped rather than kept with a no-op tap target, matching
  // renderUpcomingEntry's own guard below.
  const upcomingCalendarItems = useMemo<CalendarItem[]>(() => {
    // watched is hardcoded per source list rather than read off each entry
    // individually: resolvedMovies only ever holds the watched list, and
    // resolvedWatchlist only ever holds not-yet-watched titles (To
    // Watch/Upcoming) — a movie moves between the two lists entirely, it's
    // never split.
    function toCalendarItems(entries: UpcomingEntry[], watched: boolean): CalendarItem[] {
      return entries
        .filter((entry) => entry.movie.tmdb_id && entry.tmdb?.release_date)
        .map((entry) => ({
          id: entry.movie.id,
          dateKey: entry.tmdb!.release_date,
          title: entry.movie.title,
          imageUrl: posterUrl(entry.tmdb!.poster_path, "w200"),
          watched,
          onPress: () => router.push(`/movie/tmdb/${entry.movie.tmdb_id}`),
        }));
    }
    return [
      ...toCalendarItems(resolvedWatchlist ?? [], false),
      ...toCalendarItems(resolvedMovies ?? [], true),
    ];
  }, [resolvedWatchlist, resolvedMovies, router]);

  const handleMarkWatched = useCallback(
    async (movie: UserMovie) => {
      await setMovieWatched(
        movie.title,
        movie.year,
        true,
        movie.tmdb_id ?? undefined,
      );
      reload();
    },
    [reload],
  );

  // Movies already arrive sorted by watched_at descending, so grouping by
  // year and chunking each group into rows of `columns` is a single pass —
  // no re-sorting needed.
  // One movie per row in list layout, `columns` per row in the grid.
  const rowSize = listLayout === "list" ? 1 : columns;
  const blocks = useMemo(() => {
    const result: Block[] = [];
    let currentYear: number | null = null;
    let row: UserMovie[] = [];
    function flushRow() {
      if (row.length > 0) {
        result.push({ type: "row", key: `row-${result.length}`, items: row });
        row = [];
      }
    }
    for (const movie of movies) {
      const year = new Date(movie.watched_at ?? movie.created_at).getFullYear();
      if (year !== currentYear) {
        flushRow();
        result.push({ type: "header", key: `year-${year}`, year });
        currentYear = year;
      }
      row.push(movie);
      if (row.length === rowSize) flushRow();
    }
    flushRow();
    return result;
  }, [movies, rowSize]);

  // Stable renderItem references — an inline arrow recreated every render
  // (e.g. every underline-animation tick when switching tabs) forces
  // FlatList to re-render every visible row's CellRenderer even though
  // MovieCard/UpcomingRow themselves are memoized and the underlying data
  // hasn't changed.
  const renderBlock = useCallback(
    ({ item: block }: { item: Block }) =>
      block.type === "header" ? (
        <View style={styles.yearHeaderRow}>
          <Pill uppercase>{block.year}</Pill>
        </View>
      ) : (
        <View style={[styles.row, listLayout === "list" && styles.listRow]}>
          {block.items.map((m) => (
            <MovieCard
              layout={listLayout === "list" ? "row" : "grid"}
              key={m.id}
              id={m.id}
              title={m.title}
              year={m.year}
              posterPath={m.poster_path}
              watchedAt={m.watched_at ?? m.created_at}
              timesWatched={m.times_watched}
              onUnwatched={handleUnwatched}
              onRewatched={handleRewatched}
            />
          ))}
          {/* Pad an incomplete last row so its cards stay left-aligned
              and the same width as a full row, instead of stretching. */}
          {Array.from({ length: rowSize - block.items.length }, (_, i) => (
            <View key={`spacer-${i}`} style={{ flex: 1 }} />
          ))}
        </View>
      ),
    [styles, rowSize, listLayout, handleUnwatched, handleRewatched],
  );

  const renderUpcomingEntry = useCallback(
    ({ item }: { item: UpcomingEntry }) => (
      <UpcomingRow
        entry={item}
        onPress={() =>
          item.movie.tmdb_id &&
          router.push(`/movie/tmdb/${item.movie.tmdb_id}`)
        }
        onMarkWatched={() => handleMarkWatched(item.movie)}
        room={item.movie.tmdb_id ? roomByMovie.get(item.movie.tmdb_id) : undefined}
        colors={colors}
        styles={styles}
        t={t}
      />
    ),
    [router, handleMarkWatched, colors, styles, t, roomByMovie],
  );

  if (!loaded) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>{t.movies.title}</Text>
        </View>
        <SkeletonMovieRowList />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={[colors.headerGlow, "transparent"]}
        style={styles.headerGlow}
      />
      <View style={styles.header}>
        <Text style={styles.title}>{t.movies.title}</Text>
        {/* accent tone rather than the default neutral pillBg — neutral was
            close enough to the header gradient's own tint to nearly vanish
            into it. */}
        {tab === "list" && (
          <View style={styles.headerRightGroup}>
            {movies.length > 0 &&
              (["grid", "list"] as const).map((mode) => (
                <Pressable
                  key={mode}
                  style={[styles.viewModeBtn, listLayout === mode && styles.viewModeBtnActive]}
                  onPress={() => changeListLayout(mode)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={mode === "grid" ? "Grid view" : "List view"}
                >
                  <Ionicons
                    // Not list-outline: Upcoming's list/calendar toggle
                    // already uses it right next door, for a different switch.
                    name={mode === "grid" ? "grid-outline" : "reorder-four-outline"}
                    size={15}
                    color={listLayout === mode ? colors.onAccent : colors.textMuted}
                  />
                </Pressable>
              ))}
            <Pill tone="accent">{movies.length}</Pill>
          </View>
        )}
        {tab === "toWatch" && (
          <View style={styles.headerRightGroup}>
            <Pressable
              style={styles.sortBtn}
              onPress={toggleToWatchSort}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={
                toWatchSortAsc
                  ? t.movies.sortDescending
                  : t.movies.sortAscending
              }
            >
              <Ionicons
                name={toWatchSortAsc ? "arrow-down" : "arrow-up"}
                size={14}
                color={colors.accent}
              />
              <Text style={styles.sortBtnText}>{t.movies.releaseDate}</Text>
            </Pressable>
            {toWatchList && toWatchList.length > 0 && (
              <Pill tone="accent">{toWatchList.length}</Pill>
            )}
          </View>
        )}
        {tab === "upcoming" && upcomingList && upcomingList.length > 0 && (
          <View style={styles.headerRightGroup}>
            <Pressable
              style={[styles.viewModeBtn, upcomingViewMode === "list" && styles.viewModeBtnActive]}
              onPress={() => changeUpcomingViewMode("list")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="List view"
            >
              <Ionicons
                name="list-outline"
                size={15}
                color={upcomingViewMode === "list" ? colors.onAccent : colors.textMuted}
              />
            </Pressable>
            <Pressable
              style={[styles.viewModeBtn, upcomingViewMode === "calendar" && styles.viewModeBtnActive]}
              onPress={() => changeUpcomingViewMode("calendar")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Calendar view"
            >
              <Ionicons
                name="calendar-outline"
                size={15}
                color={upcomingViewMode === "calendar" ? colors.onAccent : colors.textMuted}
              />
            </Pressable>
            <Pill tone="accent">{upcomingList.length}</Pill>
          </View>
        )}
      </View>

      <View style={styles.tabsRow}>
        <Pressable
          style={styles.tabBtn}
          onPress={() => {
            setTab("list");
            listRef.current?.scrollToOffset({ offset: 0, animated: false });
          }}
        >
          <Text
            style={[styles.tabText, tab === "list" && styles.tabTextActive]}
          >
            {t.movies.tabList}
          </Text>
          {tab === "list" && (
            <Animated.View
              style={[
                styles.tabUnderline,
                { transform: [{ scaleX: underlineGrow }] },
              ]}
            />
          )}
        </Pressable>
        <Pressable
          style={styles.tabBtn}
          onPress={() => {
            setTab("toWatch");
            toWatchListRef.current?.scrollToOffset({
              offset: 0,
              animated: false,
            });
          }}
        >
          <Text
            style={[styles.tabText, tab === "toWatch" && styles.tabTextActive]}
          >
            {t.movies.tabToWatch}
          </Text>
          {tab === "toWatch" && (
            <Animated.View
              style={[
                styles.tabUnderline,
                { transform: [{ scaleX: underlineGrow }] },
              ]}
            />
          )}
        </Pressable>
        <Pressable
          style={styles.tabBtn}
          onPress={() => {
            setTab("upcoming");
            upcomingListRef.current?.scrollToOffset({
              offset: 0,
              animated: false,
            });
          }}
        >
          <Text
            style={[styles.tabText, tab === "upcoming" && styles.tabTextActive]}
          >
            {t.movies.tabUpcoming}
          </Text>
          {tab === "upcoming" && (
            <Animated.View
              style={[
                styles.tabUnderline,
                { transform: [{ scaleX: underlineGrow }] },
              ]}
            />
          )}
        </Pressable>
      </View>

      {/* All three panes stay mounted at once (just hidden via display:none
          for the inactive ones) instead of the previous conditional
          render, which unmounted/remounted a fresh FlatList on every tab
          switch and reset its scroll position back to the top each time —
          each tab now keeps its own scroll offset independently. */}
      <View style={[styles.tabPane, tab !== "list" && styles.tabPaneHidden]}>
        {movies.length === 0 ? (
          <View style={styles.empty}>
            <EmptyState
              icon="film-outline"
              title={t.movies.title}
              subtitle={t.movies.empty}
              actionLabel={t.movies.findMovies}
              onAction={() => router.push("/(tabs)/explore")}
            />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            contentContainerStyle={styles.list}
            data={blocks}
            keyExtractor={(block) => block.key}
            renderItem={renderBlock}
          />
        )}
      </View>

      <View style={[styles.tabPane, tab !== "toWatch" && styles.tabPaneHidden]}>
        {toWatchList === null ? (
          <SkeletonMovieRowList />
        ) :toWatchList.length === 0 ? (
          <View style={styles.empty}>
            <EmptyState
              icon="bookmark-outline"
              title={t.movies.tabToWatch}
              subtitle={t.movies.emptyUpcoming}
              actionLabel={t.movies.findMovies}
              onAction={() => router.push("/(tabs)/explore")}
            />
          </View>
        ) : (
          <FlatList
            ref={toWatchListRef}
            contentContainerStyle={styles.upcomingList}
            data={toWatchList}
            keyExtractor={(entry) => entry.movie.id}
            renderItem={renderUpcomingEntry}
          />
        )}
      </View>

      <View
        style={[styles.tabPane, tab !== "upcoming" && styles.tabPaneHidden]}
      >
        {upcomingList === null ? (
          <SkeletonMovieRowList />
        ) :upcomingList.length === 0 ? (
          <View style={styles.empty}>
            <EmptyState
              icon="calendar-outline"
              title={t.movies.tabUpcoming}
              subtitle={t.movies.emptyUpcomingReleases}
            />
          </View>
        ) : upcomingViewMode === "calendar" ? (
          <View style={{ flex: 1 }}>
            <CalendarGranularityToggle
              granularity={calendarGranularity}
              onChange={changeCalendarGranularity}
              monthLabel={t.calendar.toggleMonth}
              weekLabel={t.calendar.toggleWeek}
            />
            {calendarGranularity === "month" ? (
              // See the equivalent branch in app/(tabs)/index.tsx: a plain
              // flex: 1 View gives the fixed 42-cell month grid a
              // deterministic exact-viewport height, which a ScrollView's
              // contentContainerStyle flexGrow: 1 didn't reliably do on web.
              <View style={[styles.upcomingList, { flex: 1 }]}>
                <UpcomingCalendar
                  items={upcomingCalendarItems}
                  emptyLabel={t.calendar.noneScheduled}
                  granularity={calendarGranularity}
                  onChangeGranularity={changeCalendarGranularity}
                  style={{ flex: 1 }}
                />
              </View>
            ) : (
              <ScrollView contentContainerStyle={styles.upcomingList} showsVerticalScrollIndicator={false}>
                <UpcomingCalendar
                  items={upcomingCalendarItems}
                  emptyLabel={t.calendar.noneScheduled}
                  granularity={calendarGranularity}
                  onChangeGranularity={changeCalendarGranularity}
                />
              </ScrollView>
            )}
          </View>
        ) : (
          <FlatList
            ref={upcomingListRef}
            contentContainerStyle={styles.upcomingList}
            data={upcomingList}
            keyExtractor={(entry) => entry.movie.id}
            renderItem={renderUpcomingEntry}
          />
        )}
      </View>
    </View>
  );
}

// Pairs each movie with its TMDB details — read from Supabase's shared
// cache in one batch first, TMDB only for what isn't there (see
// getMovieDetailsMany). A movie that can't be resolved keeps tmdb: null and
// lands in To Watch, same as one with no tmdb_id at all.
type MoviesStyles = ReturnType<typeof createStyles>;

function UpcomingRow({
  entry,
  onPress,
  onMarkWatched,
  room,
  colors,
  styles,
  t,
}: {
  entry: UpcomingEntry;
  onPress: () => void;
  onMarkWatched: () => void;
  room?: RoomTag;
  colors: Colors;
  styles: MoviesStyles;
  t: ReturnType<typeof useLanguage>["t"];
}) {
  const { scale, onPressIn, onPressOut } = useScalePress();
  const mountIn = useMountIn();
  const poster = entry.tmdb ? posterUrl(entry.tmdb.poster_path, "w200") : null;
  const isFuture = !isMovieReleased(entry.tmdb?.release_date);
  const releaseDate = entry.tmdb?.release_date
    ? new Date(entry.tmdb.release_date).toLocaleDateString(undefined, {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : null;
  // Mirrors EpisodeRow's daysAway treatment — a day-count badge takes the
  // checkmark's spot for not-yet-released movies, since there's nothing to
  // mark watched yet; the checkmark returns once it's actually out.
  const daysUntil =
    isFuture && entry.tmdb ? diffDaysFromToday(entry.tmdb.release_date) : null;
  const roomHue = room ? colors[hueForTitle(room.name)] : null;

  return (
    <Pressable onPressIn={onPressIn} onPressOut={onPressOut} onPress={onPress}>
      <Animated.View
        style={[
          styles.upcomingRow,
          roomHue && [styles.upcomingRowRoom, { borderColor: roomHue }],
          {
            opacity: mountIn.opacity,
            transform: [...mountIn.transform, { scale }],
          },
        ]}
      >
        {poster ? (
          <Image
            source={{ uri: poster }}
            style={styles.upcomingPoster}
            contentFit="cover"
          />
        ) : (
          <View
            style={[styles.upcomingPoster, styles.upcomingPosterPlaceholder]}
          >
            <Text style={styles.upcomingPlaceholderText}>
              {entry.movie.title[0]?.toUpperCase()}
            </Text>
          </View>
        )}
        <View style={styles.upcomingText}>
          <Text style={styles.upcomingTitle} numberOfLines={1}>
            {entry.movie.title}
          </Text>
          {/* Only not-yet-released movies get a release-date line — an
              already-released one just sits in the queue with nothing more
              to say about it until it's actually watched. */}
          {isFuture && releaseDate && (
            <Text style={styles.upcomingRelease}>
              {t.movies.releasesOn(releaseDate)}
            </Text>
          )}
          {room && roomHue && (
            <View style={[styles.roomTag, { backgroundColor: roomHue }]}>
              <Text style={styles.roomTagText} numberOfLines={1}>
                {room.emoji ? `${room.emoji} ` : ""}
                {t.rooms.watchWithRoom(room.name)}
              </Text>
            </View>
          )}
        </View>
        {daysUntil !== null ? (
          <View style={styles.upcomingDaysCol}>
            <Text style={styles.upcomingDaysNumber}>{daysUntil}</Text>
            <Text style={styles.upcomingDaysLabel}>{t.episodeRow.days}</Text>
          </View>
        ) : (
          <View style={styles.upcomingCheckCol}>
            <WatchedCheck watched={false} onToggle={onMarkWatched} size={26} />
          </View>
        )}
      </Animated.View>
    </Pressable>
  );
}

function createStyles(colors: Colors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    headerGlow: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 140,
      pointerEvents: "none",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 20,
      paddingBottom: 4,
    },
    title: { fontSize: type.title, fontWeight: "800", color: colors.text },
    headerRightGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
    sortBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: colors.accentSoft,
    },
    sortBtnText: {
      fontSize: type.caption,
      fontWeight: "700",
      color: colors.accent,
    },
    viewModeBtn: {
      width: 26,
      height: 26,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.backgroundAlt,
    },
    viewModeBtnActive: { backgroundColor: colors.accent },
    tabsRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      marginTop: 10,
    },
    tabBtn: { flex: 1, alignItems: "center", paddingVertical: 12 },
    tabText: {
      fontWeight: "800",
      fontSize: 13,
      color: colors.textFaint,
      letterSpacing: 0.4,
    },
    tabTextActive: { color: colors.accent },
    tabUnderline: {
      height: 2,
      backgroundColor: colors.accent,
      width: "60%",
      marginTop: 6,
    },
    tabPane: { flex: 1 },
    tabPaneHidden: { display: "none" },
    list: { padding: 16, paddingTop: 4 },
    yearHeaderRow: { paddingTop: 20, paddingBottom: 12 },
    row: { flexDirection: "row", gap: 12, marginBottom: 20 },
    listRow: { marginBottom: 12 },
    empty: {
      flex: 1,
      backgroundColor: colors.background,
      alignItems: "center",
      justifyContent: "center",
    },
    upcomingList: { padding: 16 },
    // Same card as the Shows tab's EpisodeRow (and MovieCard's list
    // layout): poster flush left at full height, text, then the
    // check/countdown on the right.
    upcomingRow: {
      flexDirection: "row",
      minHeight: 104,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      overflow: "hidden",
      marginBottom: 12,
      ...dropShadow({ opacity: 0.06, radius: 6, offsetY: 2, elevation: 1 }),
    },
    upcomingText: { flex: 1, minWidth: 0, padding: 12, justifyContent: "center" },
    upcomingCheckCol: { justifyContent: "center", paddingRight: 14 },
    upcomingRowRoom: { borderWidth: 2 },
    roomTag: {
      alignSelf: "flex-start",
      marginTop: 6,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
      maxWidth: "100%",
    },
    roomTagText: { color: "#fff", fontSize: type.micro, fontWeight: "800" },
    upcomingPoster: {
      width: 74,
      alignSelf: "stretch",
      backgroundColor: colors.backgroundAlt,
    },
    upcomingPosterPlaceholder: {
      alignItems: "center",
      justifyContent: "center",
    },
    upcomingPlaceholderText: {
      color: colors.textFaint,
      fontSize: type.title,
      fontWeight: "800",
    },
    upcomingTitle: {
      fontWeight: "700",
      fontSize: type.body,
      color: colors.text,
    },
    upcomingRelease: {
      fontSize: type.caption,
      color: colors.textMuted,
      marginTop: 2,
    },
    upcomingDaysCol: {
      alignItems: "center",
      justifyContent: "center",
      paddingRight: 14,
      paddingLeft: 4,
    },
    upcomingDaysNumber: {
      fontWeight: "800",
      fontSize: type.title,
      color: colors.text,
    },
    upcomingDaysLabel: {
      fontSize: type.micro,
      fontWeight: "700",
      color: colors.textMuted,
      marginTop: 1,
    },
  });
}
