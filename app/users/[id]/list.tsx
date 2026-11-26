import { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  FlatList,
  Pressable,
  StyleSheet,
  NativeSyntheticEvent,
  NativeScrollEvent,
  useWindowDimensions,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useColors, radius, type, Colors } from "../../../lib/theme";
import { useLanguage } from "../../../lib/i18n";
import {
  fetchFavorites,
  fetchUserShows,
  fetchListItems,
  upsertUserShow,
  removeUserShow,
  setShowFavorite,
} from "../../../lib/userShows";
import {
  fetchPublicWatchedMovies,
  fetchPublicFavoriteMovies,
  fetchUserMovieTmdbMap,
  addMovieToWatchlist,
  removeUserMovie,
  setMovieFavorite,
  PublicMovie,
  UserMovie,
} from "../../../lib/userMovies";
import { posterUrl } from "../../../lib/tmdb";
import { ShowCard } from "../../../components/ShowCard";
import { EmptyState } from "../../../components/EmptyState";
import { useGoBack } from "../../../lib/useGoBack";
import { SkeletonListRows } from "../../../components/Skeleton";

type ListType = "shows" | "favorites" | "movies" | "favoriteMovies" | "paused" | "dropped" | "list";

// Common shape ShowCard actually reads (id/tvmaze_id/show_name/show_image) —
// both UserShow and ListItem are structural supersets of this, so results
// from fetchUserShows/fetchFavorites (own-profile status sections) and
// fetchListItems (a single custom list, "list" type below) can share this
// screen's one "shows" grid without an adapter/mapping step.
interface ShowCardSource {
  id: string;
  tvmaze_id: number;
  show_name: string;
  show_image: string | null;
}

// ShowCard itself is a fixed 110px card (see components/ShowCard.tsx). This
// grid used a numColumns={3}/flex:1/3 column that just meant "1/3 of the
// screen width" regardless of that, so a wide/desktop viewport ended up with
// 3 huge, mostly-empty columns each centering one small card (see
// app/browse.tsx's identical bug/fix, applied here the same way: size each
// column to the card's own real footprint and compute how many fit).
// Spacing between columns is a real flex `gap` (row style below) rather than
// ShowCard's own built-in marginRight (passed as `noTrailingMargin` to turn
// that off here) — a manual margin on every card, including the last one in
// a row, doesn't just double-space full rows, it also throws off centering
// on a short/partial last row: the row's own width (used to center it)
// ends up counting a trailing margin that isn't actually visible content.
const CARD_WIDTH = 110;
const CARD_MARGIN_RIGHT = 12;
const GRID_PADDING = 12;

// Same reasoning as browse.tsx's own browseStateCache — this app's web
// build remounts a screen from scratch on back-navigation, so the fetched
// list and scroll position both need to live outside the component to
// survive a tap-into-a-card-then-back round trip.
interface ListCacheEntry {
  shows: ShowCardSource[];
  movies: PublicMovie[];
  scrollOffset: number;
}
const userListCache = new Map<string, ListCacheEntry>();

// The scrollable "view all" a profile's own Favorites/Shows/Movies rows
// (app/users/[id]/index.tsx, and app/(tabs)/profile.tsx's own copies) link
// out to — those stay a single horizontal row (a profile has 4 of them
// already; a full-height grid for every one would make the profile itself
// unreasonably long), this is where "see everything" actually happens.
// Re-fetches the same already-existing per-user functions those rows use
// rather than being handed the list through navigation params — these can
// run into the hundreds of entries, too much to serialize through a route.
export default function UserListScreen() {
  const { id, type, title, listId, back } = useLocalSearchParams<{
    id: string;
    type: ListType;
    title?: string;
    // Only set (and only meaningful) for type "list" — which custom list to
    // load (see lib/userShows.ts's fetchListItems). RLS scopes list_items to
    // its owner, so this only ever resolves to something for your own id.
    listId?: string;
    // "profile" when this was opened from the own Profile tab rather than
    // from viewing someone else's /users/[id] — closing back to /users/{id}
    // would land on the "viewing someone else" version of your own profile
    // instead of the actual Profile tab, so that one case needs its own
    // fallback. Only matters on a hard refresh landing directly here;
    // otherwise goBack's router.back() already returns wherever this was
    // opened from regardless of this fallback.
    back?: string;
  }>();
  const router = useRouter();
  const goBack = useGoBack(back === "profile" ? "/(tabs)/profile" : `/users/${id}`);
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t } = useLanguage();
  const { width: windowWidth } = useWindowDimensions();
  const numColumns = Math.max(
    1,
    Math.floor((windowWidth - GRID_PADDING * 2 + CARD_MARGIN_RIGHT) / (CARD_WIDTH + CARD_MARGIN_RIGHT)),
  );
  const [shows, setShows] = useState<ShowCardSource[]>([]);
  const [movies, setMovies] = useState<PublicMovie[]>([]);
  const [loading, setLoading] = useState(true);
  const showsListRef = useRef<FlatList<ShowCardSource>>(null);
  const moviesListRef = useRef<FlatList<PublicMovie>>(null);
  const cacheKey = type === "list" ? `${id}:list:${listId ?? ""}` : `${id}:${type}`;

  const isMovieList = type === "movies" || type === "favoriteMovies";

  // The viewer's *own* tracked/favorited shows and movies — independent of
  // whose list (id/type above) is actually being displayed here, same as
  // Explore's own cards: you can favorite/quick-add a show you found on
  // someone else's profile without it having anything to do with their own
  // list. Fetched once on mount, not per cacheKey change.
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set());
  const [favoriteIds, setFavoriteIds] = useState<Set<number>>(new Set());
  const [movieTmdbMap, setMovieTmdbMap] = useState<Map<number, UserMovie>>(new Map());

  useEffect(() => {
    let active = true;
    fetchUserShows().then((r) => {
      if (!active) return;
      setAddedIds(new Set(r.map((s) => s.tvmaze_id)));
      setFavoriteIds(new Set(r.filter((s) => s.is_favorite).map((s) => s.tvmaze_id)));
    });
    fetchUserMovieTmdbMap().then((m) => active && setMovieTmdbMap(m));
    return () => {
      active = false;
    };
  }, []);

  async function quickAdd(show: ShowCardSource) {
    if (addedIds.has(show.tvmaze_id)) {
      await removeUserShow(show.tvmaze_id);
      setAddedIds((prev) => {
        const next = new Set(prev);
        next.delete(show.tvmaze_id);
        return next;
      });
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        next.delete(show.tvmaze_id);
        return next;
      });
    } else {
      await upsertUserShow({
        tvmaze_id: show.tvmaze_id,
        show_name: show.show_name,
        show_image: show.show_image,
        status: "want_to_watch",
      });
      setAddedIds((prev) => new Set(prev).add(show.tvmaze_id));
    }
  }

  async function toggleFavorite(show: ShowCardSource) {
    const isFav = favoriteIds.has(show.tvmaze_id);
    if (!addedIds.has(show.tvmaze_id)) {
      await upsertUserShow({
        tvmaze_id: show.tvmaze_id,
        show_name: show.show_name,
        show_image: show.show_image,
        status: "want_to_watch",
      });
      setAddedIds((prev) => new Set(prev).add(show.tvmaze_id));
    }
    await setShowFavorite(show.tvmaze_id, !isFav);
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (isFav) next.delete(show.tvmaze_id);
      else next.add(show.tvmaze_id);
      return next;
    });
  }

  async function quickAddMovie(movie: PublicMovie) {
    const existing = movieTmdbMap.get(movie.tmdb_id);
    if (existing?.status === "want_to_watch") {
      await removeUserMovie(existing.id);
      setMovieTmdbMap((prev) => {
        const next = new Map(prev);
        next.delete(movie.tmdb_id);
        return next;
      });
      return;
    }
    // Already watched — managing that stays on the movie's own page (see
    // Explore's own quickAddMovie for the identical reasoning).
    if (existing?.status === "watched") return;
    const row = await addMovieToWatchlist(movie.tmdb_id, movie.title, movie.year, movie.poster_path);
    setMovieTmdbMap((prev) => new Map(prev).set(movie.tmdb_id, row));
  }

  async function toggleFavoriteMovie(movie: PublicMovie) {
    const existing = movieTmdbMap.get(movie.tmdb_id);
    const row = existing ?? (await addMovieToWatchlist(movie.tmdb_id, movie.title, movie.year, movie.poster_path));
    const updated = await setMovieFavorite(row.id, !row.is_favorite);
    setMovieTmdbMap((prev) => new Map(prev).set(movie.tmdb_id, updated));
  }

  useEffect(() => {
    const cached = userListCache.get(cacheKey);
    if (cached) {
      setShows(cached.shows);
      setMovies(cached.movies);
      setLoading(false);
      requestAnimationFrame(() => {
        showsListRef.current?.scrollToOffset({ offset: cached.scrollOffset, animated: false });
        moviesListRef.current?.scrollToOffset({ offset: cached.scrollOffset, animated: false });
      });
      return;
    }

    let active = true;
    setLoading(true);
    function applyShows(r: ShowCardSource[]) {
      if (!active) return;
      setShows(r);
      userListCache.set(cacheKey, { shows: r, movies: [], scrollOffset: 0 });
    }
    const load =
      type === "favorites"
        ? fetchFavorites(id).then(applyShows)
        : type === "shows"
          ? fetchUserShows(id).then(applyShows)
          : type === "paused"
            ? fetchUserShows(id).then((r) => applyShows(r.filter((s) => s.status === "paused")))
            : type === "dropped"
              ? fetchUserShows(id).then((r) => applyShows(r.filter((s) => s.status === "dropped")))
              : type === "list"
                ? listId
                  ? fetchListItems(listId).then(applyShows)
                  : Promise.resolve(applyShows([]))
                : type === "favoriteMovies"
                  ? fetchPublicFavoriteMovies(id).then((r) => {
                      if (!active) return;
                      setMovies(r);
                      userListCache.set(cacheKey, { shows: [], movies: r, scrollOffset: 0 });
                    })
                  : fetchPublicWatchedMovies(id).then((r) => {
                      if (!active) return;
                      setMovies(r);
                      userListCache.set(cacheKey, { shows: [], movies: r, scrollOffset: 0 });
                    });
    load.finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  // numColumns changes on rotation (it's derived from windowWidth), which
  // forces the FlatList below to remount (see its key={`grid-${numColumns}`}
  // — RN doesn't support changing numColumns on a live FlatList). A remount
  // starts a fresh list at scroll offset 0, and unlike a cacheKey change,
  // nothing else re-applies the saved position afterward — so without this,
  // rotating the device silently threw away where you were scrolled to.
  const isFirstNumColumns = useRef(true);
  useEffect(() => {
    if (isFirstNumColumns.current) {
      isFirstNumColumns.current = false;
      return;
    }
    const entry = userListCache.get(cacheKey);
    if (!entry) return;
    requestAnimationFrame(() => {
      showsListRef.current?.scrollToOffset({ offset: entry.scrollOffset, animated: false });
      moviesListRef.current?.scrollToOffset({ offset: entry.scrollOffset, animated: false });
    });
  }, [numColumns, cacheKey]);

  // See app/browse.tsx's identical navigatingAwayRef for why this exists —
  // the native touch on a card fires a spurious scroll-to-0 event before
  // navigation, which without this guard clobbers the real scroll offset
  // right before it's cached.
  const navigatingAwayRef = useRef(false);
  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    if (navigatingAwayRef.current) return;
    const entry = userListCache.get(cacheKey);
    if (entry) entry.scrollOffset = e.nativeEvent.contentOffset.y;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={goBack} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title || t.explore.viewAll}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      {loading ? (
        <SkeletonListRows count={7} thumb="poster" thumbSize={40} />
      ) : isMovieList ? (
        movies.length === 0 ? (
          <EmptyState icon="film-outline" title={t.profile.noMovies} />
        ) : (
          <FlatList
            key={`grid-${numColumns}`}
            ref={moviesListRef}
            data={movies}
            keyExtractor={(m) => String(m.tmdb_id)}
            numColumns={numColumns}
            columnWrapperStyle={styles.row}
            contentContainerStyle={styles.grid}
            onScroll={onScroll}
            scrollEventThrottle={16}
            renderItem={({ item: m }) => (
              <View style={styles.cardWrap}>
                <ShowCard
                  id={m.tmdb_id}
                  name={m.title}
                  imageUrl={posterUrl(m.poster_path, "w200")}
                  onNavigateAway={() => {
                    navigatingAwayRef.current = true;
                  }}
                  onPress={() => router.push(`/movie/tmdb/${m.tmdb_id}`)}
                  isFavorite={!!movieTmdbMap.get(m.tmdb_id)?.is_favorite}
                  onToggleFavorite={() => toggleFavoriteMovie(m)}
                  isAdded={movieTmdbMap.has(m.tmdb_id)}
                  onQuickAdd={() => quickAddMovie(m)}
                  noTrailingMargin
                />
              </View>
            )}
          />
        )
      ) : shows.length === 0 ? (
        <EmptyState icon="tv-outline" title={t.profile.noShows} />
      ) : (
        <FlatList
          key={`grid-${numColumns}`}
          ref={showsListRef}
          data={shows}
          keyExtractor={(s) => s.id}
          numColumns={numColumns}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.grid}
          onScroll={onScroll}
          scrollEventThrottle={16}
          renderItem={({ item: s }) => (
            <View style={styles.cardWrap}>
              <ShowCard
                id={s.tvmaze_id}
                name={s.show_name}
                imageUrl={s.show_image}
                onNavigateAway={() => {
                  navigatingAwayRef.current = true;
                }}
                isFavorite={favoriteIds.has(s.tvmaze_id)}
                onToggleFavorite={() => toggleFavorite(s)}
                isAdded={addedIds.has(s.tvmaze_id)}
                onQuickAdd={() => quickAdd(s)}
                noTrailingMargin
              />
            </View>
          )}
        />
      )}
    </View>
  );
}

function createStyles(colors: Colors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 56,
      paddingBottom: 12,
    },
    headerTitle: { flex: 1, textAlign: "center", fontSize: type.subtitle, fontWeight: "800", color: colors.text },
    grid: { paddingHorizontal: GRID_PADDING, paddingBottom: 32 },
    // A real flex gap, not ShowCard's own marginRight — see the
    // CARD_MARGIN_RIGHT comment above for why that matters for centering.
    row: { gap: CARD_MARGIN_RIGHT, justifyContent: "center" },
    cardWrap: { marginBottom: 16 },
  });
}
