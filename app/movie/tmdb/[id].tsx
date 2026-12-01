import { useColors } from "../../../lib/theme";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { View, StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import {
  getMovieDetails,
  getMovieCast,
  getMovieTrailerUrl,
  getMovieWatchProviders,
  getMovieRecommendations,
  primeMovieBundle,
  isMovieReleased,
  posterUrl,
  TMDBMovieDetails,
  TMDBCastMember,
  WatchProviders,
  TMDBSearchResult,
} from "../../../lib/tmdb";
import {
  fetchUserMovieByTmdbId,
  addMovieToWatchlist,
  removeUserMovie,
  setMovieWatched,
  incrementMovieRewatch,
  decrementMovieRewatch,
  setMovieFavorite,
  rateMovie,
  fetchMovieFeelingCounts,
  markMovieWatchedForRoom,
  UserMovie,
} from "../../../lib/userMovies";
import { fetchShareableRoomsCached, ShareableRoom } from "../../../lib/rooms";
import { useLanguage } from "../../../lib/i18n";
import { getCurrentUserId } from "../../../lib/supabase";
import {
  fetchMovieComments,
  postMovieComment,
  deleteMovieComment,
  toggleMovieCommentReaction,
  EnrichedMovieComment,
} from "../../../lib/movieComments";
import { Pill } from "../../../components/Pill";
import { WatchedCheck } from "../../../components/WatchedCheck";
import { MovieDetailView, MovieDetailLoading } from "../../../components/MovieDetailView";
import { RoomShareToast, useRoomShareToast } from "../../../components/RoomShareToast";
import { MovieRatingSection } from "../../../components/MovieRatingSection";
import { RecommendationItem } from "../../../components/RecommendationsRow";
import { useGoBack } from "../../../lib/useGoBack";

// Reached from Explore (discover categories or search) for a movie that
// isn't necessarily in the user's own list yet — unlike app/movie/[id].tsx,
// the id here is a TMDB id directly. userRow tracks whichever list entry (if
// any) this movie already has, so the same screen can offer "add to
// watchlist" for a movie the user has never seen before, and "mark
// watched"/rewatch/unwatch once it's on their list.
export default function TmdbMovieDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/movies");
  const { t, language, spoilerMode } = useLanguage();
  const colors = useColors();
  const tmdbId = Number(id);

  const [tmdb, setTmdb] = useState<TMDBMovieDetails | null>(null);
  const [tmdbNotFound, setTmdbNotFound] = useState(false);
  const [cast, setCast] = useState<TMDBCastMember[]>([]);
  const [userRow, setUserRow] = useState<UserMovie | null>(null);
  const [userRowLoaded, setUserRowLoaded] = useState(false);
  const [trailerUrl, setTrailerUrl] = useState<string | null>(null);
  const [watchProviders, setWatchProviders] = useState<WatchProviders | null>(null);
  const [recommendations, setRecommendations] = useState<TMDBSearchResult[]>([]);
  const [rooms, setRooms] = useState<ShareableRoom[]>([]);
  const roomShareToast = useRoomShareToast();
  // Bumped by every write to `userRow` — this reload and every mutation
  // handler below (handleRewatch, handleToggleFavorite, ...) — so a reload
  // already in flight when a mutation lands can tell its own fetch predates
  // that mutation and skip applying its now-stale result, instead of
  // silently reverting it a moment later. Same pattern as app/movie/[id].tsx.
  const userRowVersionRef = useRef(0);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setTmdb(null);
      setTmdbNotFound(false);
      setCast([]);
      setUserRowLoaded(false);
      const myVersion = ++userRowVersionRef.current;

      // Sequenced (not parallel) with the userRow lookup: fetchUserMovieByTmdbId
      // needs this movie's title/year as a fallback for rows that predate
      // tmdb_id being stored, so it has to wait on tmdb details first.
      // One TMDB request for everything below (see primeMovieBundle); each
      // call then resolves from the cache it just filled.
      const primed = primeMovieBundle(tmdbId);

      async function load() {
        let details: TMDBMovieDetails | null = null;
        try {
          await primed;
          details = await getMovieDetails(tmdbId);
          if (active) setTmdb(details);
        } catch {
          if (active) setTmdbNotFound(true);
        }
        if (!active) return;
        const year = details?.release_date ? new Date(details.release_date).getFullYear() : null;
        try {
          const row = await fetchUserMovieByTmdbId(tmdbId, details?.title, year);
          if (active && userRowVersionRef.current === myVersion) setUserRow(row);
        } finally {
          if (active) setUserRowLoaded(true);
        }
      }
      load();

      primed
        .then(() => getMovieCast(tmdbId))
        .then((c) => active && setCast(c))
        .catch(() => {});
      primed
        .then(() => getMovieTrailerUrl(tmdbId))
        .then((url) => active && setTrailerUrl(url))
        .catch(() => {});
      primed
        .then(() => getMovieWatchProviders(tmdbId, language))
        .then((p) => active && setWatchProviders(p))
        .catch(() => {});
      primed
        .then(() => getMovieRecommendations(tmdbId))
        .then((r) => active && setRecommendations(r))
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [tmdbId, language])
  );

  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [comments, setComments] = useState<EnrichedMovieComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [feelingCounts, setFeelingCounts] = useState<Record<string, number>>({});
  // Same idea as userRowVersionRef above, scoped to `comments` — see the
  // matching comment on app/movie/[id].tsx's own commentsVersionRef.
  const commentsVersionRef = useRef(0);

  // Spoiler-sensitive, same as episode detail — comments/feelings-tally load
  // early if spoiler mode is on, not just once the movie is actually watched.
  const unlocked = userRow?.status === "watched" || spoilerMode;

  useEffect(() => {
    if (!unlocked) return;
    let active = true;
    getCurrentUserId().then((uid) => active && setMyUserId(uid ?? null));
    setCommentsLoading(true);
    fetchMovieComments(tmdbId)
      .then((data) => active && setComments(data))
      .finally(() => active && setCommentsLoading(false));
    fetchMovieFeelingCounts(tmdbId).then((data) => active && setFeelingCounts(data));
    return () => {
      active = false;
    };
  }, [unlocked, tmdbId]);

  useEffect(() => {
    let active = true;
    fetchShareableRoomsCached().then((r) => active && setRooms(r));
    return () => {
      active = false;
    };
  }, []);

  if (!tmdb && !tmdbNotFound) return <MovieDetailLoading onBack={goBack} />;

  const title = tmdb?.title ?? "";
  const year = tmdb?.release_date ? new Date(tmdb.release_date).getFullYear() : null;
  const isWatched = userRow?.status === "watched";
  const notYetReleased = !!tmdb && !isMovieReleased(tmdb.release_date);

  async function handleAddToWatchlist() {
    const row = await addMovieToWatchlist(tmdbId, title, year, tmdb?.poster_path);
    userRowVersionRef.current++;
    setUserRow(row);
  }
  async function handleRemoveFromWatchlist() {
    if (!userRow) return;
    await removeUserMovie(userRow.id);
    userRowVersionRef.current++;
    setUserRow(null);
  }
  async function handleToggleWatched() {
    if (isWatched) {
      await setMovieWatched(title, year, false);
      userRowVersionRef.current++;
      setUserRow(null);
      return;
    }
    if (notYetReleased) return;
    const updated = await setMovieWatched(title, year, true, tmdbId, tmdb?.poster_path);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleRewatch() {
    if (!userRow) return;
    const updated = await incrementMovieRewatch(userRow.id, userRow.times_watched);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleUndoRewatch() {
    if (!userRow) return;
    const updated = await decrementMovieRewatch(userRow.id, userRow.times_watched);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleToggleFavorite() {
    const row = userRow ?? (await addMovieToWatchlist(tmdbId, title, year, tmdb?.poster_path));
    const updated = await setMovieFavorite(row.id, !row.is_favorite);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleRate(value: number) {
    if (!userRow) return;
    const next = userRow.rating === value ? null : value;
    const updated = await rateMovie(userRow.id, next, userRow.feeling);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleFeeling(key: string) {
    if (!userRow) return;
    const next = userRow.feeling === key ? null : key;
    const updated = await rateMovie(userRow.id, userRow.rating, next);
    userRowVersionRef.current++;
    setUserRow(updated);
  }
  async function handleShareRoom(roomIds: string[], userIds: string[]) {
    const roomNames = rooms.filter((r) => roomIds.includes(r.id)).map((r) => r.name);
    await markMovieWatchedForRoom(roomIds, userIds, tmdbId, title, year, tmdb?.poster_path).catch(() => {});
    roomShareToast.show(roomNames);
  }
  async function handlePostComment(body: string, parentId?: string) {
    await postMovieComment(tmdbId, body, parentId);
    const myVersion = ++commentsVersionRef.current;
    const fresh = await fetchMovieComments(tmdbId);
    if (commentsVersionRef.current === myVersion) setComments(fresh);
  }
  function refreshComments() {
    const myVersion = ++commentsVersionRef.current;
    fetchMovieComments(tmdbId).then((fresh) => {
      if (commentsVersionRef.current === myVersion) setComments(fresh);
    });
  }
  function handleDeleteComment(id: string) {
    commentsVersionRef.current++;
    setComments((prev) => prev.filter((c) => c.id !== id));
    deleteMovieComment(id).catch(refreshComments);
  }
  function handleToggleReaction(id: string, currentlyReacted: boolean) {
    commentsVersionRef.current++;
    setComments((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, reactedByMe: !currentlyReacted, reactionCount: c.reactionCount + (currentlyReacted ? -1 : 1) }
          : c
      )
    );
    toggleMovieCommentReaction(id, currentlyReacted).catch(refreshComments);
  }

  const recommendationItems: RecommendationItem[] = recommendations.map((r) => ({
    key: r.id,
    title: r.title,
    posterUrl: posterUrl(r.poster_path, "w200"),
    onPress: () => router.push(`/movie/tmdb/${r.id}`),
  }));

  const watchedDate = userRow?.watched_at
    ? new Date(userRow.watched_at).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })
    : null;

  return (
    <>
    <MovieDetailView
      title={title}
      year={year}
      tmdb={tmdb}
      tmdbNotFound={tmdbNotFound}
      cast={cast}
      tmdbId={tmdbId}
      trailerUrl={trailerUrl}
      watchProviders={watchProviders}
      recommendations={recommendationItems}
      onBack={goBack}
      isFavorite={userRow?.is_favorite ?? false}
      onToggleFavorite={handleToggleFavorite}
      watchedPills={
        userRowLoaded ? (
          <>
            <View style={styles.checkInline}>
              <WatchedCheck
                watched={isWatched}
                timesWatched={userRow?.times_watched ?? 0}
                onToggle={handleToggleWatched}
                onRewatch={handleRewatch}
                onUndoRewatch={handleUndoRewatch}
                disabled={notYetReleased && !isWatched}
                size={38}
              />
            </View>
            {isWatched ? (
              <>
                {watchedDate && <Pill size="md" style={styles.pillCenter}>{t.movies.watchedOn(watchedDate)}</Pill>}
                {(userRow?.times_watched ?? 0) > 1 && (
                  <Pill size="md" tone="accent" style={styles.pillCenter}>
                    {t.movies.watchCount(userRow!.times_watched)}
                  </Pill>
                )}
              </>
            ) : userRow ? (
              // Green, not the accent of "Add to watchlist" — reads as
              // "already in my list" at a glance (same as a show's "In my list").
              <Pill
                size="md"
                color={colors.green + "26"}
                textColor={colors.text}
                style={styles.pillCenter}
                onPress={handleRemoveFromWatchlist}
              >
                <Ionicons name="checkmark-circle" size={13} color={colors.green} /> {t.movies.inWatchlist}
              </Pill>
            ) : (
              <Pill size="md" tone="accent" style={styles.pillCenter} onPress={handleAddToWatchlist}>
                {t.movies.addToWatchlist}
              </Pill>
            )}
          </>
        ) : undefined
      }
      extraContent={
        <MovieRatingSection
          watched={isWatched}
          rating={userRow?.rating ?? null}
          feeling={userRow?.feeling ?? null}
          onRate={handleRate}
          onFeeling={handleFeeling}
          feelingCounts={feelingCounts}
          rooms={rooms}
          onShareRoom={handleShareRoom}
          tmdbId={tmdbId}
          comments={comments}
          commentsLoading={commentsLoading}
          myUserId={myUserId}
          onSubmitComment={handlePostComment}
          onDeleteComment={handleDeleteComment}
          onToggleReaction={handleToggleReaction}
        />
      }
    />
    {roomShareToast.visible && (
      <RoomShareToast message={roomShareToast.message} translateY={roomShareToast.translateY} />
    )}
    </>
  );
}

const styles = StyleSheet.create({
  checkInline: { alignSelf: "center" },
  // flex: 1 so the pills split the row with "Add to a room".
  pillCenter: { alignSelf: "center", flex: 1 },
});
