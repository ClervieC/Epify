import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  Animated,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  TextInput,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ShareSheet } from "../../components/ShareSheet";
import { useLiveSync } from "../../lib/liveSync";
import { GestureDetector } from "react-native-gesture-handler";
import Reanimated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getShow, getShowCast, getShowEpisodes, CastMember, TVMazeShow, TVMazeEpisode } from "../../lib/tvmaze";
import { getCachedEpisodes, getCachedShow, getCachedWatchedEpisodes, peekShowData } from "../../lib/showDataCache";
import { SkeletonShowDetail } from "../../components/Skeleton";
import {
  findTmdbTvFromTvdbId,
  findTvmazeShowFromTmdbTv,
  getTvTrailerUrl,
  getTvWatchProviders,
  getTvRecommendations,
  primeTvBundle,
  posterUrl,
  searchPerson,
  WatchProviders,
  TMDBTvResult,
} from "../../lib/tmdb";
import { WatchInfo } from "../../components/WatchInfo";
import { RecommendationsRow, RecommendationItem } from "../../components/RecommendationsRow";
import {
  addShowToList,
  bulkDecrementRewatch,
  bulkIncrementRewatch,
  createList,
  fetchLists,
  fetchUserShows,
  getCachedUserShowsFast,
  fetchWatchedEpisodes,
  decrementRewatch,
  incrementRewatch,
  markEpisodeWatchedForRoom,
  markEpisodesWatchedForRoom,
  rateEpisode,
  removeUserShow,
  setEpisodeWatched,
  setEpisodesUnwatched,
  setEpisodesWatched,
  setShowFavorite,
  setShowStatus,
  stopRewatch,
  rateShow,
  fetchShowFeelingCounts,
  fetchShowWatchersAmongFollowing,
  upsertUserShow,
  EpisodeWatcher,
  ShowList,
  UserShow,
  WatchedEpisode,
} from "../../lib/userShows";
import { useColors, radius, type, Colors, dropShadow } from "../../lib/theme";
import { useLanguage, Translations } from "../../lib/i18n";
import { alert } from "../../lib/alert";
import { useGrowIn, useFadeIn, useScalePress, useMountIn, useSwipeDownToDismiss } from "../../lib/animations";
import { WatchedCheck } from "../../components/WatchedCheck";
import { Avatar } from "../../components/Avatar";
import { ChoiceDialog } from "../../components/ChoiceDialog";
import { CommentsSection } from "../../components/CommentsSection";
import { ReportModal } from "../../components/ReportModal";
import { Tooltip } from "../../components/Tooltip";
import { DetailErrorState } from "../../components/DetailErrorState";
import { Sheet } from "../../components/Sheet";
import { FeelingSheet } from "../../components/FeelingSheet";
import { RoomSharePicker } from "../../components/RoomSharePicker";
import { AddToRoomSheet } from "../../components/AddToRoomSheet";
import { RoomShareToast, useRoomShareToast } from "../../components/RoomShareToast";
import { usePreviousEpisodesPrompt } from "../../context/PreviousEpisodesPromptContext";
import { useRewatchPrompt } from "../../context/RewatchPromptContext";
import { useAddToListPrompt } from "../../context/AddToListPromptContext";
import { getCurrentUserId } from "../../lib/supabase";
import { useGoBack } from "../../lib/useGoBack";
import { useWatchedFeelingPrompt } from "../../lib/useWatchedFeelingPrompt";
import { FEELING_EMOJIS } from "../../lib/feelings";
import {
  deleteComment,
  fetchShowComments,
  postShowComment,
  toggleCommentReaction,
  EnrichedComment,
} from "../../lib/comments";
import { SWIPE_DISMISS_NATIVE_ID } from "../../lib/swipeDismiss";
import { computeRewatchNext } from "../../lib/rewatch";
import { averageRuntime, totalRuntime } from "../../lib/runtime";

function stripHtml(html: string | null) {
  if (!html) return "";
  return html.replace(/<[^>]+>/g, "");
}

export default function ShowDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/(tabs)");
  const showId = Number(id);
  // This screen's own hero image is kept full-bleed behind the status bar
  // on purpose (see app/_layout.tsx's contentStyle override for why it's
  // excluded from the app-wide top-padding fix) — only the back button/
  // title row riding on top of it needs to clear the status bar itself.
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<"about" | "episodes">("episodes");
  const [show, setShow] = useState<TVMazeShow | null>(null);
  const [episodes, setEpisodes] = useState<TVMazeEpisode[]>([]);
  const [cast, setCast] = useState<CastMember[]>([]);
  // TVmaze cast members only carry a TVmaze person id — tapping one needs a
  // name-based lookup into TMDB (lib/tmdb.ts's searchPerson) to find their
  // actual filmography (TVmaze itself has no movie data at all). Keyed by
  // the same person-character pair the cast row itself is keyed by, so two
  // dual-role credits for the same actor can resolve independently.
  const [resolvingCastKey, setResolvingCastKey] = useState<string | null>(null);
  const [userShow, setUserShow] = useState<UserShow | null>(null);
  const [watched, setWatched] = useState<WatchedEpisode[]>([]);
  const [watchersByEpisode, setWatchersByEpisode] = useState<Map<number, EpisodeWatcher[]>>(new Map());
  const [expandedSeason, setExpandedSeason] = useState<number | null>(null);
  // A season that's only partway watched has no "already watched" state for
  // the rewatch prompt to key off (see handleSeasonCheckPress) — this is its
  // own lighter confirm instead, offering to unwatch what's there or finish
  // marking the rest, rather than tapping the checkmark just silently
  // completing it with no way to say "actually, undo what I've done so far."
  const [seasonPartialConfirm, setSeasonPartialConfirm] = useState<TVMazeEpisode[] | null>(null);
  // The episodes a just-completed markSeasonWatched() actually marked —
  // non-null while the room-share Sheet for them is open (see
  // handleSeasonShareRoom below).
  const [seasonShareEpisodes, setSeasonShareEpisodes] = useState<TVMazeEpisode[] | null>(null);
  const [sharing, setSharing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [addToRoomOpen, setAddToRoomOpen] = useState(false);
  const [listPickerOpen, setListPickerOpen] = useState(false);
  const [lists, setLists] = useState<ShowList[]>([]);
  const [newListName, setNewListName] = useState("");
  const [showComments, setShowComments] = useState<EnrichedComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [showFeelingCounts, setShowFeelingCounts] = useState<Record<string, number>>({});
  // Diffed against on every userShow.feeling change so the one-time sync
  // from fetchShowFeelingCounts below isn't double-counted as a toggle — same
  // pattern as app/episode/[id].tsx's lastCountedFeeling.
  const lastCountedShowFeeling = useRef<string | null>(null);
  // Only the very first load should pick the default tab based on
  // list-membership — otherwise switching to Episodes and then coming back
  // to this screen (e.g. after adding the show) would keep bouncing the
  // tab back to Info on every refocus.
  const initialTabSet = useRef(false);
  // expo-router-on-web keeps this screen mounted in the DOM underneath
  // whatever's pushed on top of it (see e2e/authenticated/episode-detail.spec.ts's
  // openFirstEpisode comment) — without this, a slow fetchUserShows()
  // resolving *after* the user has already tapped into an episode could
  // still flip this screen's tab to "about" behind the episode screen,
  // which then rendered its own now-visible-in-the-DOM CommentsSection
  // alongside the episode's, producing two "Add a comment" inputs at once.
  const isFocusedRef = useRef(true);
  // Same one-shot idea for which season starts expanded — otherwise
  // collapsing a season by hand would keep getting overridden back open on
  // every refocus-triggered reload.
  const initialSeasonSet = useRef(false);
  // True once this screen has shown real data (cached or live) at least once.
  const hasPaintedRef = useRef(false);
  const [trailerUrl, setTrailerUrl] = useState<string | null>(null);
  const [watchProviders, setWatchProviders] = useState<WatchProviders | null>(null);
  const [recommendations, setRecommendations] = useState<TMDBTvResult[]>([]);
  // Per-recommendation cache of the TVmaze id each one resolves to on tap,
  // mirroring the same resolve-on-tap pattern Explore uses for its own TMDB
  // discover cards.
  const resolvedRecommendations = useRef<Map<number, number | null>>(new Map());
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t, language, showWatchActivity } = useLanguage();
  const underlineGrow = useGrowIn(tab);
  const contentFade = useFadeIn(!loading);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const askPreviousEpisodes = usePreviousEpisodesPrompt();
  const askRewatch = useRewatchPrompt();
  const askAddToList = useAddToListPrompt();
  // Same "share with room"/feeling-reaction popup as Watch Next's own tap
  // (app/(tabs)/index.tsx) — this screen's per-episode row had no feeling
  // UI at all before rooms; see lib/useWatchedFeelingPrompt.ts.
  const feelingPrompt = useWatchedFeelingPrompt<TVMazeEpisode>();
  const roomShareToast = useRoomShareToast();
  const { gesture: swipeDownGesture, animatedStyle: swipeDownStyle } = useSwipeDownToDismiss(goBack);

  const applyCoreData = useCallback(
    (showData: TVMazeShow, episodeData: TVMazeEpisode[], watchedData: WatchedEpisode[]) => {
      setShow(showData);
      setEpisodes(episodeData);
      setWatched(watchedData);
      // Open the season the viewer has actually reached — the earliest aired
      // episode they haven't watched yet — rather than always landing
      // collapsed on Season 1. If every aired episode is already watched
      // (fully caught up), fall back to the last season instead.
      if (!initialSeasonSet.current && episodeData.length > 0) {
        initialSeasonSet.current = true;
        const watchedIdSet = new Set(watchedData.map((w) => w.tvmaze_episode_id));
        const now = Date.now();
        const nextUnwatched = episodeData
          .filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= now && !watchedIdSet.has(e.id))
          .sort((a, b) => a.season - b.season || a.number - b.number)[0];
        if (nextUnwatched) {
          setExpandedSeason(nextUnwatched.season);
        } else {
          const lastSeason = Math.max(...episodeData.map((e) => e.season));
          setExpandedSeason(lastSeason);
        }
      }
    },
    []
  );

  // onPainted fires as soon as the screen has something real to show —
  // usually from this device's cache (peekShowData) before any network call
  // returns, otherwise once the live data below lands.
  const load = useCallback(async (onPainted?: () => void) => {
    // Stale-while-revalidate: the watched list always needs a live Supabase
    // round trip on first open this session (see showDataCache's
    // mustRevalidate), and that request could sit behind whatever the app
    // was loading in the background — so the screen used to spin until a
    // manual refresh. Paint whatever this device already has right away;
    // the live fetch below replaces it silently.
    let painted = false;
    peekShowData(showId).then((snap) => {
      if (!snap || painted) return;
      painted = true;
      applyCoreData(snap.show, snap.episodes, snap.watched);
      onPainted?.();
    });

    // "high" priority — this is a direct interactive tap, so a cache miss
    // here should jump ahead of whatever background low-priority batch (Watch
    // List prefetch, Explore's discover resolution) is already queued rather
    // than wait behind it. Cache hits skip the queue entirely either way.
    // fetchUserShows() is deliberately NOT in this Promise.all — it's a live
    // Supabase call just to answer "is this show tracked," and waiting on it
    // used to hold back show/episodes/watched (all already cached, near
    // instant) every time this screen opened. See applyUserShow below.
    const [showData, episodeData, watchedData] = await Promise.all([
      getCachedShow(showId, () => getShow(showId, "high"), true),
      getCachedEpisodes(showId, () => getShowEpisodes(showId, "high"), true),
      getCachedWatchedEpisodes(showId, () => fetchWatchedEpisodes(showId)),
    ]);
    painted = true;
    applyCoreData(showData, episodeData, watchedData);
    onPainted?.();

    // A show you're not already tracking has no watch progress worth landing
    // on Episodes for — Info (overview, cast) is the more useful default
    // there, same idea as a movie's own detail page leading with its
    // overview rather than anything watch-related. Paint this from the
    // instant local cache first (near-zero latency), then correct it from
    // the live fetch below if it's gone stale — initialTabSet guards against
    // the tab flipping back once it's already been set once.
    function applyUserShow(userShows: UserShow[]) {
      const matched = userShows.find((s) => s.tvmaze_id === showId) ?? null;
      setUserShow(matched);
      if (!initialTabSet.current) {
        initialTabSet.current = true;
        if (!matched && isFocusedRef.current) setTab("about");
      }
    }
    getCachedUserShowsFast().then((cached) => cached && applyUserShow(cached));
    fetchUserShows().then(applyUserShow).catch(() => {});
    if (showWatchActivity) {
      fetchShowWatchersAmongFollowing(showId).then(setWatchersByEpisode).catch(() => {});
    }
    // Cast only ever shows on the Info tab (default tab is Episodes), and is
    // never prefetched elsewhere — no reason to make the default view wait
    // on it too.
    getShowCast(showId, "high")
      .then(setCast)
      .catch(() => {});

    // TMDB-only data (trailer, watch providers, recommendations) — needs
    // this show's TMDB tv id first, bridged via its TVmaze externals (see
    // the state comment above). Not every show has a thetvdb id on file, in
    // which case these sections just stay empty (WatchInfo/RecommendationsRow
    // both render nothing when there's nothing to show).
    const tvdbId = showData.externals?.thetvdb;
    if (tvdbId) {
      findTmdbTvFromTvdbId(tvdbId).then(async (tmdbTvId) => {
        if (!tmdbTvId) return;
        await primeTvBundle(tmdbTvId); // one TMDB request for all three
        getTvTrailerUrl(tmdbTvId).then(setTrailerUrl).catch(() => {});
        getTvWatchProviders(tmdbTvId, language).then(setWatchProviders).catch(() => {});
        getTvRecommendations(tmdbTvId).then(setRecommendations).catch(() => {});
      });
    }
  }, [showId, language, showWatchActivity, applyCoreData]);

  // Resolve-on-tap (not upfront for all ~12 recommendations at once) — same
  // pattern as Explore's own TMDB discover cards (see resolveTvmazeShow in
  // app/(tabs)/explore.tsx). A show with no TVmaze match at all (no tvdb id
  // on file for that TMDB title) surfaces a "not found" alert — this app
  // only tracks/shows real TVmaze shows.
  async function openRecommendation(rec: TMDBTvResult) {
    const cached = resolvedRecommendations.current.get(rec.id);
    if (cached) {
      router.push(`/show/${cached}`);
      return;
    }
    if (cached === null) {
      alert(t.explore.noMatchTitle, t.explore.noMatchDesc);
      return;
    }
    const resolved = await findTvmazeShowFromTmdbTv(rec.id);
    resolvedRecommendations.current.set(rec.id, resolved?.id ?? null);
    if (resolved) {
      router.push(`/show/${resolved.id}`);
    } else {
      alert(t.explore.noMatchTitle, t.explore.noMatchDesc);
    }
  }

  async function openCastMember(member: CastMember) {
    const key = `${member.person.id}-${member.character.id}`;
    setResolvingCastKey(key);
    try {
      const person = await searchPerson(member.person.name);
      if (person) {
        router.push({ pathname: "/person/[id]", params: { id: String(person.id), name: person.name } });
      } else {
        alert(t.explore.noMatchTitle, t.explore.noMatchDesc);
      }
    } finally {
      setResolvingCastKey((prev) => (prev === key ? null : prev));
    }
  }

  const recommendationItems: RecommendationItem[] = recommendations.map((r) => ({
    key: r.id,
    title: r.name,
    posterUrl: posterUrl(r.poster_path, "w200"),
    onPress: () => openRecommendation(r),
  }));

  // Watched status or tracking changed on another device (or while this
  // one was in the background) — silent refresh, no spinner. See
  // lib/liveSync.ts.
  useLiveSync(() => {
    load().catch(() => {});
  }, showId);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      isFocusedRef.current = true;
      // Coming back to a show already on screen (e.g. from one of its
      // episodes) refreshes silently instead of flashing the spinner again.
      if (!hasPaintedRef.current) setLoading(true);
      setLoadError(false);
      load(() => {
        hasPaintedRef.current = true;
        if (active) setLoading(false);
      })
        // A failed revalidation behind cached data keeps that data on
        // screen rather than swapping it for the error view.
        .catch(() => active && !hasPaintedRef.current && setLoadError(true))
        .finally(() => active && setLoading(false));
      return () => {
        active = false;
        isFocusedRef.current = false;
      };
    }, [load])
  );

  useEffect(() => {
    getCurrentUserId().then((id) => setMyUserId(id ?? null));
  }, []);

  // Comments are only ever visible on the Info tab, so there's no reason to
  // fetch them until the user actually switches there.
  useEffect(() => {
    if (tab !== "about" || !showId) return;
    let active = true;
    setCommentsLoading(true);
    fetchShowComments(showId)
      .then((data) => active && setShowComments(data))
      .finally(() => active && setCommentsLoading(false));
    return () => {
      active = false;
    };
  }, [tab, showId]);

  // Same "only fetch once the Info tab is actually visible" gating as
  // comments above.
  useEffect(() => {
    if (tab !== "about" || !showId) return;
    let active = true;
    fetchShowFeelingCounts(showId).then((counts) => {
      if (!active) return;
      lastCountedShowFeeling.current = userShow?.feeling ?? null;
      setShowFeelingCounts(counts);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, showId]);

  // Reflects the user's own feeling toggle in "How others felt" immediately
  // instead of waiting for the next full page load.
  useEffect(() => {
    const next = userShow?.feeling ?? null;
    const prev = lastCountedShowFeeling.current;
    if (prev === next) return;
    lastCountedShowFeeling.current = next;
    setShowFeelingCounts((counts) => {
      const updated = { ...counts };
      if (prev) updated[prev] = Math.max(0, (updated[prev] ?? 0) - 1);
      if (next) updated[next] = (updated[next] ?? 0) + 1;
      return updated;
    });
  }, [userShow?.feeling]);

  async function handleRateShow(value: number) {
    if (!userShow || !show) return;
    const next = userShow.rating === value ? null : value;
    const result = await rateShow(show.id, next, userShow.feeling);
    setUserShow(result);
  }

  async function handleFeelingShow(key: string) {
    if (!userShow || !show) return;
    const next = userShow.feeling === key ? null : key;
    const result = await rateShow(show.id, userShow.rating, next);
    setUserShow(result);
  }

  async function handlePostShowComment(body: string, parentId?: string) {
    await postShowComment(showId, body, parentId);
    setShowComments(await fetchShowComments(showId));
  }

  function handleDeleteShowComment(id: string) {
    setShowComments((prev) => prev.filter((c) => c.id !== id));
    deleteComment(id).catch(() => fetchShowComments(showId).then(setShowComments));
  }

  function handleToggleShowCommentReaction(id: string, currentlyReacted: boolean) {
    setShowComments((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, reactedByMe: !currentlyReacted, reactionCount: c.reactionCount + (currentlyReacted ? -1 : 1) }
          : c
      )
    );
    toggleCommentReaction(id, currentlyReacted).catch(() => fetchShowComments(showId).then(setShowComments));
  }

  const watchedIds = useMemo(() => new Set(watched.map((w) => w.tvmaze_episode_id)), [watched]);
  // O(1) times_watched lookups for the per-season rewatch-count computation
  // below — this used to be a watched.find() per episode, redone on every
  // render for every season (not just when `watched` actually changes).
  const watchedTimesById = useMemo(
    () => new Map(watched.map((w) => [w.tvmaze_episode_id, w.times_watched])),
    [watched],
  );

  const seasons = useMemo(() => {
    const bySeason = new Map<number, TVMazeEpisode[]>();
    for (const ep of episodes) {
      if (!bySeason.has(ep.season)) bySeason.set(ep.season, []);
      bySeason.get(ep.season)!.push(ep);
    }
    return [...bySeason.entries()].sort((a, b) => a[0] - b[0]);
  }, [episodes]);

  const continueTracking = useMemo(() => {
    const now = Date.now();
    return episodes
      .filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= now && !watchedIds.has(e.id))
      .sort((a, b) => a.season - b.season || a.number - b.number)
      .slice(0, 5);
  }, [episodes, watchedIds]);

  const airedEpisodes = useMemo(
    () => episodes.filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= Date.now()),
    [episodes]
  );
  const progress = airedEpisodes.length > 0 ? watched.length / airedEpisodes.length : 0;

  useEffect(() => {
    Animated.timing(progressAnim, { toValue: progress, duration: 400, useNativeDriver: false }).start();
  }, [progress, progressAnim]);

  async function toggleInList() {
    if (!show) return;
    if (userShow) {
      await removeUserShow(show.id);
      setUserShow(null);
    } else {
      const result = await upsertUserShow({
        tvmaze_id: show.id,
        show_name: show.name,
        show_image: show.image?.medium ?? null,
        status: "want_to_watch",
      });
      setUserShow(result);
    }
  }

  async function handleStop() {
    if (!show) return;
    const nextStatus = userShow?.status === "dropped" ? "watching" : "dropped";
    const result = await setShowStatus(show.id, nextStatus);
    setUserShow(result);
    setMenuOpen(false);
  }

  // Same rule Watch Next uses to keep offering the next rewatch episode (see
  // lib/rewatch.ts) — only once every aired episode has been seen at least
  // once, otherwise it's a regular first watch, not a rewatch.
  const rewatchInProgress = useMemo(() => {
    const now = Date.now();
    const aired = episodes.filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= now);
    const watchedIdSet = new Set(watched.map((w) => w.tvmaze_episode_id));
    if (aired.some((e) => !watchedIdSet.has(e.id))) return null;
    return computeRewatchNext(aired, watched, userShow?.rewatch_stopped_level);
  }, [episodes, watched, userShow?.rewatch_stopped_level]);

  // Per-show fallback for episodes TVmaze has no runtime for (see
  // lib/runtime.ts), shared by the series total below and every season row.
  const runtimeFallback = useMemo(() => averageRuntime(episodes), [episodes]);
  const seriesMinutes = useMemo(() => totalRuntime(episodes, runtimeFallback), [episodes, runtimeFallback]);

  async function handleStopRewatch() {
    if (!show || !rewatchInProgress) return;
    const result = await stopRewatch(show.id, rewatchInProgress.pilotTimes);
    setUserShow(result);
    setMenuOpen(false);
  }

  async function handlePause() {
    if (!show) return;
    const nextStatus = userShow?.status === "paused" ? "watching" : "paused";
    const result = await setShowStatus(show.id, nextStatus);
    setUserShow(result);
    setMenuOpen(false);
  }

  async function handleToggleFavorite() {
    if (!show || !userShow) return;
    const result = await setShowFavorite(show.id, !userShow.is_favorite);
    setUserShow(result);
    setMenuOpen(false);
  }

  async function handleRemoveFromList() {
    if (!show) return;
    await removeUserShow(show.id);
    setUserShow(null);
    setMenuOpen(false);
  }

  async function openListPicker() {
    setMenuOpen(false);
    const data = await fetchLists();
    setLists(data);
    setListPickerOpen(true);
  }

  // Adding to a list, or marking/unmarking an episode, resumes a
  // paused/dropped/watched show back to "watching" server-side (see
  // resumeIfNotActivelyWatching in lib/userShows.ts) — mirrored here so the
  // status pill/menu update immediately instead of only after the next full
  // reload.
  function resumeUserShowIfNeeded() {
    setUserShow((prev) =>
      prev && (prev.status === "paused" || prev.status === "dropped" || prev.status === "watched")
        ? { ...prev, status: "watching" }
        : prev,
    );
  }

  async function handleAddToList(listId: string) {
    if (!show) return;
    await addShowToList(listId, {
      tvmaze_id: show.id,
      show_name: show.name,
      show_image: show.image?.medium ?? null,
    });
    resumeUserShowIfNeeded();
    setListPickerOpen(false);
  }

  async function handleCreateList() {
    if (!show || !newListName.trim()) return;
    const list = await createList(newListName.trim());
    await addShowToList(list.id, {
      tvmaze_id: show.id,
      show_name: show.name,
      show_image: show.image?.medium ?? null,
    });
    resumeUserShowIfNeeded();
    setNewListName("");
    setListPickerOpen(false);
  }

  // Marking an episode watched for a show that isn't tracked yet (e.g.
  // opened straight from search/a recommendation) is otherwise a silent
  // dead end — the watch is recorded but never surfaces on the Shows tab.
  // Asks once per screen visit at most, since userShow flips non-null the
  // moment the user says yes.
  async function ensureInList() {
    if (userShow || !show) return;
    const choice = await askAddToList(show.name);
    if (choice !== "add") return;
    const result = await upsertUserShow({
      tvmaze_id: show.id,
      show_name: show.name,
      show_image: show.image?.medium ?? null,
      status: "watching",
    });
    setUserShow(result);
  }

  async function toggleEpisode(ep: TVMazeEpisode) {
    const isWatched = watchedIds.has(ep.id);

    if (!isWatched) {
      const earlierUnwatched = episodes.filter((e) => {
        const isEarlier = e.season < ep.season || (e.season === ep.season && e.number < ep.number);
        const aired = !!e.airstamp && new Date(e.airstamp).getTime() <= Date.now();
        return isEarlier && aired && !watchedIds.has(e.id);
      });

      if (earlierUnwatched.length > 0) {
        const choice = await askPreviousEpisodes();
        if (choice === "allPrevious") {
          const toMark = [...earlierUnwatched, ep];
          await setEpisodesWatched(
            showId,
            toMark.map((e) => ({ id: e.id, season: e.season, number: e.number }))
          );
          setWatched((prev) => [
            ...prev,
            ...toMark.map((e) => ({ tvmaze_episode_id: e.id, season: e.season, number: e.number, times_watched: 1 } as WatchedEpisode)),
          ]);
          await ensureInList();
          resumeUserShowIfNeeded();
          return;
        }
      }
    }

    await setEpisodeWatched({
      tvmaze_show_id: showId,
      tvmaze_episode_id: ep.id,
      season: ep.season,
      number: ep.number,
      watched: !isWatched,
    });
    setWatched((prev) =>
      isWatched
        ? prev.filter((w) => w.tvmaze_episode_id !== ep.id)
        : [...prev, { tvmaze_episode_id: ep.id, season: ep.season, number: ep.number, times_watched: 1 } as WatchedEpisode]
    );
    // ensureInList() only applies when marking watched (an untracked show
    // can't have a watched episode to un-mark in the first place) —
    // resumeUserShowIfNeeded() applies either way (see its own comment).
    if (!isWatched) {
      await ensureInList();
      // Only the single-episode path above, never the bulk earlierUnwatched
      // branch (which already returned) — a 10-episode bulk mark offering
      // this per episode would be noisy, see lib/useWatchedFeelingPrompt.ts.
      feelingPrompt.trigger(ep);
    }
    resumeUserShowIfNeeded();
  }

  async function handleEpisodeQuickFeeling(feelingKey: string) {
    const ep = feelingPrompt.promptItem;
    feelingPrompt.close();
    if (!ep) return;
    await rateEpisode(showId, ep.id, null, feelingKey);
  }

  async function handleEpisodeShareRoom(roomIds: string[], userIds: string[]) {
    const ep = feelingPrompt.promptItem;
    const roomNames = feelingPrompt.rooms.filter((r) => roomIds.includes(r.id)).map((r) => r.name);
    feelingPrompt.close();
    if (!ep) return;
    await markEpisodeWatchedForRoom(roomIds, userIds, showId, ep.id, ep.season, ep.number).catch(() => {});
    roomShareToast.show(roomNames);
  }

  async function rewatchEpisode(ep: TVMazeEpisode) {
    const entry = watched.find((w) => w.tvmaze_episode_id === ep.id);
    if (!entry) return;
    const result = await incrementRewatch(ep.id, entry.times_watched);
    setWatched((prev) => prev.map((w) => (w.tvmaze_episode_id === ep.id ? result : w)));
  }

  async function undoRewatchEpisode(ep: TVMazeEpisode) {
    const entry = watched.find((w) => w.tvmaze_episode_id === ep.id);
    if (!entry) return;
    const result = await decrementRewatch(ep.id, entry.times_watched);
    setWatched((prev) => prev.map((w) => (w.tvmaze_episode_id === ep.id ? result : w)));
  }

  async function markSeasonWatched(eps: TVMazeEpisode[]) {
    const unwatched = eps.filter((e) => !watchedIds.has(e.id) && !!e.airstamp && new Date(e.airstamp).getTime() <= Date.now());
    if (unwatched.length === 0) return;
    await setEpisodesWatched(
      showId,
      unwatched.map((e) => ({ id: e.id, season: e.season, number: e.number }))
    );
    setWatched((prev) => [
      ...prev,
      // times_watched: 1 is load-bearing, not cosmetic — rewatchEpisode/
      // undoRewatchEpisode do `currentTimesWatched +/- 1` on whatever's in
      // this array, and without it here that was `undefined - 1` = NaN,
      // which Supabase's PATCH serializes as JSON null and the DB's
      // not-null constraint on times_watched then rejects outright.
      ...unwatched.map(
        (e) => ({ tvmaze_episode_id: e.id, season: e.season, number: e.number, times_watched: 1 } as WatchedEpisode),
      ),
    ]);
    await ensureInList();
    resumeUserShowIfNeeded();
    // Offers the room-share choice for the whole season in one go, not once
    // per episode — see markEpisodesWatchedForRoom/mark_episodes_watched_
    // for_room, the batched sibling of the single-episode RPC used
    // elsewhere on this page. No feeling-reaction picker here (unlike
    // FeelingSheet's single-episode flow) — "how did a whole season make
    // you feel" doesn't map the same way a single episode's reaction does,
    // so this is just the room picker on its own.
    if (feelingPrompt.rooms.length > 0) setSeasonShareEpisodes(unwatched);
  }

  async function handleSeasonShareRoom(roomIds: string[], userIds: string[]) {
    const eps = seasonShareEpisodes;
    const roomNames = feelingPrompt.rooms.filter((r) => roomIds.includes(r.id)).map((r) => r.name);
    setSeasonShareEpisodes(null);
    if (!eps) return;
    await markEpisodesWatchedForRoom(
      roomIds,
      userIds,
      showId,
      eps.map((e) => ({ id: e.id, season: e.season, number: e.number })),
    ).catch(() => {});
    roomShareToast.show(roomNames);
  }

  async function unmarkSeasonWatched(eps: TVMazeEpisode[]) {
    const ids = eps.filter((e) => watchedIds.has(e.id)).map((e) => e.id);
    if (ids.length === 0) return;
    await setEpisodesUnwatched(showId, ids);
    setWatched((prev) => prev.filter((w) => !ids.includes(w.tvmaze_episode_id)));
    resumeUserShowIfNeeded();
  }

  async function rewatchSeason(eps: TVMazeEpisode[]) {
    const entries = eps
      .map((e) => watched.find((w) => w.tvmaze_episode_id === e.id))
      .filter((w): w is WatchedEpisode => !!w);
    if (entries.length === 0) return;
    await bulkIncrementRewatch(
      showId,
      entries.map((w) => ({ episodeId: w.tvmaze_episode_id, timesWatched: w.times_watched }))
    );
    setWatched((prev) =>
      prev.map((w) =>
        entries.some((e) => e.tvmaze_episode_id === w.tvmaze_episode_id)
          ? { ...w, times_watched: w.times_watched + 1 }
          : w
      )
    );
  }

  // "I didn't actually rewatch the whole season, I misclicked" — mirrors
  // rewatchSeason exactly, decrementing instead of incrementing.
  async function undoRewatchSeason(eps: TVMazeEpisode[]) {
    const entries = eps
      .map((e) => watched.find((w) => w.tvmaze_episode_id === e.id))
      .filter((w): w is WatchedEpisode => !!w);
    if (entries.length === 0) return;
    await bulkDecrementRewatch(
      showId,
      entries.map((w) => ({ episodeId: w.tvmaze_episode_id, timesWatched: w.times_watched }))
    );
    setWatched((prev) =>
      prev.map((w) =>
        entries.some((e) => e.tvmaze_episode_id === w.tvmaze_episode_id)
          ? { ...w, times_watched: Math.max(1, w.times_watched - 1) }
          : w
      )
    );
  }

  // The season checkmark handles three states: nothing watched yet (one tap
  // marks it all watched, no prompt needed), partway watched (see
  // seasonPartialConfirm above — unwatch what's there, or finish the rest),
  // and fully watched (same unwatch/rewatch choice as a single episode's
  // checkmark, just applied to every episode in the season).
  async function handleSeasonCheckPress(
    eps: TVMazeEpisode[],
    complete: boolean,
    watchedCount: number,
    seasonTimesWatched: number,
  ) {
    if (watchedCount === 0) {
      await markSeasonWatched(eps);
      return;
    }
    if (!complete) {
      setSeasonPartialConfirm(eps);
      return;
    }
    const choice = await askRewatch(seasonTimesWatched > 1);
    if (choice === "rewatch") await rewatchSeason(eps);
    else if (choice === "undoRewatch") await undoRewatchSeason(eps);
    else if (choice === "unwatch") await unmarkSeasonWatched(eps);
  }

  async function chooseSeasonPartial(choice: "unwatch" | "finish" | "cancel") {
    const eps = seasonPartialConfirm;
    setSeasonPartialConfirm(null);
    if (!eps || choice === "cancel") return;
    if (choice === "unwatch") await unmarkSeasonWatched(eps);
    else await markSeasonWatched(eps);
  }

  if (loadError) {
    return <DetailErrorState onBack={goBack} />;
  }

  if (loading || !show) {
    return (
      <View style={styles.loadingScreen}>
        {/* Without this, a slow fetch (or one queued behind other TVmaze
            traffic — see lib/tvmaze.ts's rate-limit queue) left the screen
            with nothing tappable at all until it resolved. Same position as
            the real header's back button below, just styled for a plain
            background instead of sitting over the hero image. */}
        <SkeletonShowDetail />
        <Pressable
          style={[styles.loadingBackBtn, { top: 16 + insets.top }]}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-down" size={22} color={colors.text} />
        </Pressable>
      </View>
    );
  }

  const progressPercent = Math.round(progress * 100);

  return (
    <View style={styles.screen}>
      <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
        <GestureDetector gesture={swipeDownGesture}>
          <Reanimated.View nativeID={SWIPE_DISMISS_NATIVE_ID} style={[styles.hero, swipeDownStyle]}>
            {show.image && <Image source={{ uri: show.image.original }} style={styles.heroImage} contentFit="cover" />}
            <LinearGradient colors={["transparent", colors.background]} style={[styles.heroGradient, { pointerEvents: "none" }]} />
            <View style={[styles.heroTopRow, { top: 16 + insets.top }]}>
              <Pressable
                style={styles.iconBtn}
                onPress={goBack}
                accessibilityRole="button"
                accessibilityLabel="Back"
              >
                <Ionicons name="chevron-down" size={22} color="#fff" />
              </Pressable>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Tooltip label={t.common.share}>
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => setSharing(true)}
                    accessibilityRole="button"
                    accessibilityLabel={t.common.share}
                  >
                    <Ionicons name="share-outline" size={19} color="#fff" />
                  </Pressable>
                </Tooltip>
                {userShow && (
                  <Tooltip label={userShow.is_favorite ? t.showDetail.removeFavorite : t.showDetail.addFavorite}>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={handleToggleFavorite}
                      accessibilityRole="button"
                      accessibilityLabel={userShow.is_favorite ? t.showDetail.removeFavorite : t.showDetail.addFavorite}
                    >
                      <Ionicons
                        name={userShow.is_favorite ? "star" : "star-outline"}
                        size={19}
                        color={userShow.is_favorite ? colors.accent : "#fff"}
                      />
                    </Pressable>
                  </Tooltip>
                )}
                <Tooltip label={t.common.moreOptions}>
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => setMenuOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel={t.common.moreOptions}
                  >
                    <Ionicons name="ellipsis-horizontal" size={20} color="#fff" />
                  </Pressable>
                </Tooltip>
              </View>
            </View>
          </Reanimated.View>
        </GestureDetector>

        <View style={styles.sheet}>
          <Text style={styles.heroTitle}>{show.name}</Text>
          <Text style={styles.heroMeta}>
            {show.network?.name ?? show.webChannel?.name ?? ""}
            {show.rating.average ? ` · ⭐ ${show.rating.average}` : ""}
            {episodes.length > 0 ? ` · ${t.common.duration(seriesMinutes)}` : ""}
          </Text>

          <View style={styles.progressRow}>
            <View style={styles.progressTrack}>
              <Animated.View
                style={[
                  styles.progressBar,
                  { width: progressAnim.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) },
                  userShow?.status === "dropped"
                    ? styles.progressBarDropped
                    : userShow?.status === "paused"
                      ? styles.progressBarPaused
                      : progress >= 1 &&
                        (show.status === "Ended" ? styles.progressBarEnded : styles.progressBarComplete),
                ]}
              />
            </View>
            <Text style={styles.progressLabel}>{progressPercent}%</Text>
          </View>

          {/* Two compact pills side by side, same as a movie's "Add to
              watchlist" / "Add to a room" (components/MovieDetailView.tsx). */}
          <View style={styles.pillRow}>
            <Pressable style={[styles.actionPill, userShow && styles.actionPillActive]} onPress={toggleInList} accessibilityRole="button">
              <Ionicons
                name={userShow ? "checkmark-circle" : "add"}
                size={14}
                color={userShow ? colors.green : colors.accentDark}
              />
              <Text style={[styles.actionPillText, userShow && { color: colors.text }]}>
                {userShow ? t.showDetail.inMyList : t.showDetail.addToMyList}
              </Text>
            </Pressable>
            <Pressable style={styles.actionPill} onPress={() => setAddToRoomOpen(true)} accessibilityRole="button">
              <Ionicons name="people-outline" size={14} color={colors.accentDark} />
              <Text style={styles.actionPillText}>{t.rooms.addToRoom}</Text>
            </Pressable>
          </View>

          {/* Shown right under the list toggle rather than tucked in the ⋯
              menu — someone rewatching one season shouldn't have to go
              looking for how to stop the rest of the show coming back in
              Watch Next. pilotTimes counts the first watch too, hence the
              "- 1" in rewatchingTitle. */}
          {userShow && rewatchInProgress && (
            <View style={styles.rewatchCard}>
              <Ionicons name="repeat" size={20} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rewatchTitle}>{t.showDetail.rewatchingTitle(rewatchInProgress.pilotTimes)}</Text>
                <Text style={styles.rewatchNext}>
                  {t.showDetail.rewatchingNext(
                    `S${String(rewatchInProgress.episode.season).padStart(2, "0")}E${String(rewatchInProgress.episode.number).padStart(2, "0")}`,
                  )}
                </Text>
              </View>
              <Pressable
                style={styles.rewatchStopBtn}
                onPress={handleStopRewatch}
                accessibilityRole="button"
                accessibilityLabel={t.showDetail.stopRewatch}
              >
                <Text style={styles.rewatchStopText}>{t.showDetail.stopRewatchShort}</Text>
              </Pressable>
            </View>
          )}

          <View style={styles.tabsRow}>
            <Pressable style={styles.tabBtn} onPress={() => setTab("about")}>
              <Text style={[styles.tabText, tab === "about" && styles.tabTextActive]}>{t.showDetail.infos}</Text>
              {tab === "about" && (
                <Animated.View style={[styles.tabUnderline, { transform: [{ scaleX: underlineGrow }] }]} />
              )}
            </Pressable>
            <Pressable style={styles.tabBtn} onPress={() => setTab("episodes")}>
              <Text style={[styles.tabText, tab === "episodes" && styles.tabTextActive]}>{t.showDetail.episodes}</Text>
              {tab === "episodes" && (
                <Animated.View style={[styles.tabUnderline, { transform: [{ scaleX: underlineGrow }] }]} />
              )}
            </Pressable>
          </View>

          <Animated.View style={{ opacity: contentFade }}>
            {tab === "about" ? (
              <View style={styles.section}>
                <Text style={styles.sectionHeader}>{t.showDetail.info}</Text>
                <Text style={styles.summary}>{stripHtml(show.summary)}</Text>
                <Text style={styles.meta}>{show.genres.join(", ")}</Text>
                <Text style={styles.meta}>
                  {show.premiered?.slice(0, 4)}
                  {show.ended ? ` – ${show.ended.slice(0, 4)}` : ` – ${t.showDetail.present}`}
                </Text>
                <Text style={styles.meta}>{show.status}</Text>

                <WatchInfo trailerUrl={trailerUrl} providers={watchProviders} />

                <View style={styles.divider} />
                {userShow ? (
                  <>
                    <Text style={styles.sectionLabel}>{t.episodeDetail.yourRating}</Text>
                    <View style={styles.starsRow}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <RatingStar
                          key={n}
                          index={n}
                          filled={!!(userShow.rating && userShow.rating >= n)}
                          onPress={() => handleRateShow(n)}
                          colors={colors}
                          styles={styles}
                        />
                      ))}
                    </View>

                    <Text style={styles.sectionLabel}>{t.episodeDetail.howDidYouFeel}</Text>
                    <View style={styles.feelingsRow}>
                      {FEELING_EMOJIS.map((f) => (
                        <FeelingChip
                          key={f.key}
                          emoji={f.emoji}
                          label={t.feelings[f.key]}
                          active={userShow.feeling === f.key}
                          onPress={() => handleFeelingShow(f.key)}
                          colors={colors}
                          styles={styles}
                        />
                      ))}
                    </View>
                  </>
                ) : (
                  <View style={styles.unwatchedPrompt}>
                    <Ionicons name="lock-closed-outline" size={20} color={colors.textFaint} />
                    <Text style={styles.unwatchedPromptText}>{t.showDetail.unwatchedPrompt}</Text>
                  </View>
                )}

                {Object.keys(showFeelingCounts).length > 0 && (
                  <>
                    <View style={styles.divider} />
                    <Text style={styles.sectionLabel}>{t.episodeDetail.othersFelt}</Text>
                    <View style={styles.feelingsRow}>
                      {FEELING_EMOJIS.filter((f) => showFeelingCounts[f.key] > 0).map((f) => (
                        <View key={f.key} style={styles.feelingTally}>
                          <Text style={styles.feelingEmoji}>{f.emoji}</Text>
                          <Text style={styles.feelingTallyCount}>{showFeelingCounts[f.key]}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}

                <View style={styles.divider} />
                <Text style={styles.sectionHeader}>{t.showDetail.comments}</Text>
                <CommentsSection
                  comments={showComments}
                  loading={commentsLoading}
                  myUserId={myUserId}
                  onSubmit={handlePostShowComment}
                  onDelete={handleDeleteShowComment}
                  onToggleReaction={handleToggleShowCommentReaction}
                  reportTargetType="comment"
                />

                {cast.length > 0 && (
                  <>
                    <View style={styles.divider} />
                    <Text style={styles.sectionHeader}>{t.showDetail.cast}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      {cast
                        .filter((c) => !!c.person)
                        .slice(0, 20)
                        .map((c) => {
                          // person.id alone isn't unique here — TVMaze lists
                          // the same actor once per character when they play
                          // more than one role (dual roles, recast returning
                          // under a new credit, etc.), so the pair is what's
                          // actually unique.
                          const key = `${c.person.id}-${c.character.id}`;
                          const resolving = resolvingCastKey === key;
                          return (
                            <Pressable
                              key={key}
                              style={styles.castCard}
                              onPress={() => openCastMember(c)}
                              disabled={resolvingCastKey !== null}
                            >
                              {c.person.image ? (
                                <Image source={{ uri: c.person.image.medium }} style={styles.castImage} contentFit="cover" />
                              ) : (
                                <View style={[styles.castImage, styles.castImagePlaceholder]}>
                                  <Ionicons name="person" size={24} color={colors.textFaint} />
                                </View>
                              )}
                              {resolving && (
                                <View style={[styles.castImage, styles.castResolvingOverlay]}>
                                  <ActivityIndicator color="#fff" size="small" />
                                </View>
                              )}
                              <Text style={styles.castName} numberOfLines={1}>
                                {c.person.name}
                              </Text>
                              <Text style={styles.castCharacter} numberOfLines={1}>
                                {c.character.name}
                              </Text>
                            </Pressable>
                          );
                        })}
                    </ScrollView>
                  </>
                )}

                <RecommendationsRow items={recommendationItems} />
              </View>
            ) : (
              <View style={styles.section}>
                {continueTracking.length > 0 && (
                  <>
                    <Text style={styles.sectionHeader}>{t.showDetail.toContinue}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }}>
                      {continueTracking.map((ep) => (
                        <TrackCard
                          key={ep.id}
                          episode={ep}
                          onPress={() =>
                            router.push({ pathname: "/episode/[id]", params: { id: String(ep.id), showId: String(showId) } })
                          }
                          colors={colors}
                          styles={styles}
                        />
                      ))}
                    </ScrollView>
                  </>
                )}

                <Text style={styles.sectionHeader}>{t.showDetail.allEpisodes}</Text>
                {seasons.map(([seasonNum, eps]) => {
                  const watchedCount = eps.filter((e) => watchedIds.has(e.id)).length;
                  const complete = watchedCount === eps.length;
                  // Mirrors SeasonSection's own seasonTimesWatched — needed
                  // here too so handleSeasonCheckPress knows whether to
                  // offer "undo rewatch" alongside unwatch/rewatch.
                  const seasonTimesWatched = Math.min(
                    ...eps.map((e) => watchedTimesById.get(e.id) ?? 1),
                  );
                  const expanded = expandedSeason === seasonNum;
                  return (
                    <SeasonSection
                      key={seasonNum}
                      seasonNum={seasonNum}
                      eps={eps}
                      runtimeFallback={runtimeFallback}
                      watchedCount={watchedCount}
                      complete={complete}
                      expanded={expanded}
                      watchedIds={watchedIds}
                      watched={watched}
                      watchersByEpisode={watchersByEpisode}
                      onToggleExpand={() => setExpandedSeason(expanded ? null : seasonNum)}
                      onSeasonCheckPress={() =>
                        handleSeasonCheckPress(eps, complete, watchedCount, seasonTimesWatched)
                      }
                      onToggleEpisode={toggleEpisode}
                      onUndoRewatchEpisode={undoRewatchEpisode}
                      onRewatchEpisode={rewatchEpisode}
                      onOpenEpisode={(ep) =>
                        router.push({ pathname: "/episode/[id]", params: { id: String(ep.id), showId: String(showId) } })
                      }
                      colors={colors}
                      styles={styles}
                      t={t}
                    />
                  );
                })}
              </View>
            )}
          </Animated.View>
        </View>
      </ScrollView>

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        {userShow ? (
          <>
            <Pressable style={styles.menuItem} onPress={handlePause}>
              <Ionicons
                name={userShow.status === "paused" ? "play-outline" : "pause-circle-outline"}
                size={20}
                color={colors.text}
              />
              <Text style={styles.menuItemText}>
                {userShow.status === "paused" ? t.showDetail.resumeFromPause : t.showDetail.pauseShow}
              </Text>
            </Pressable>
            <Pressable style={styles.menuItem} onPress={handleStop}>
              <Ionicons
                name={userShow.status === "dropped" ? "play-outline" : "stop-circle-outline"}
                size={20}
                color={colors.text}
              />
              <Text style={styles.menuItemText}>
                {userShow.status === "dropped" ? t.showDetail.resumeTracking : t.showDetail.stopShow}
              </Text>
            </Pressable>
            <Pressable style={styles.menuItem} onPress={handleToggleFavorite}>
              <Ionicons name={userShow.is_favorite ? "star" : "star-outline"} size={20} color={colors.text} />
              <Text style={styles.menuItemText}>
                {userShow.is_favorite ? t.showDetail.removeFavorite : t.showDetail.addFavorite}
              </Text>
            </Pressable>
            <Pressable style={styles.menuItem} onPress={openListPicker}>
              <Ionicons name="list-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.showDetail.addToAList}</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setAddToRoomOpen(true);
              }}
            >
              <Ionicons name="people-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.rooms.addToRoom}</Text>
            </Pressable>
            <Pressable style={styles.menuItem} onPress={handleRemoveFromList}>
              <Ionicons name="trash-outline" size={20} color={colors.red} />
              <Text style={[styles.menuItemText, { color: colors.red }]}>{t.showDetail.removeFromList}</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setReporting(true);
              }}
            >
              <Ionicons name="flag-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.report.reportShow}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                toggleInList();
                setMenuOpen(false);
              }}
            >
              <Ionicons name="add-circle-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.showDetail.addToMyList}</Text>
            </Pressable>
            <Pressable style={styles.menuItem} onPress={openListPicker}>
              <Ionicons name="list-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.showDetail.addToAList}</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setAddToRoomOpen(true);
              }}
            >
              <Ionicons name="people-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.rooms.addToRoom}</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setReporting(true);
              }}
            >
              <Ionicons name="flag-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.report.reportShow}</Text>
            </Pressable>
          </>
        )}
      </Sheet>

      <ReportModal
        visible={reporting}
        onClose={() => setReporting(false)}
        target={{ targetType: "show", targetTvmazeShowId: showId }}
      />
      <AddToRoomSheet visible={addToRoomOpen} onClose={() => setAddToRoomOpen(false)} target={{ kind: "show", show }} />

      <ChoiceDialog
        visible={!!seasonPartialConfirm}
        title={t.showDetail.seasonInProgressTitle}
        subtitle={t.showDetail.seasonInProgressSubtitle}
        options={[
          { value: "unwatch", label: t.showDetail.seasonUnwatch },
          { value: "finish", label: t.showDetail.seasonFinish, primary: true },
        ]}
        onChoose={chooseSeasonPartial}
        onDismiss={() => chooseSeasonPartial("cancel")}
      />

      <FeelingSheet
        visible={!!feelingPrompt.promptItem}
        onClose={feelingPrompt.close}
        onSelect={handleEpisodeQuickFeeling}
        rooms={feelingPrompt.rooms}
        onShareRoom={handleEpisodeShareRoom}
        showId={showId}
      />

      <ShareSheet
        visible={sharing}
        onClose={() => setSharing(false)}
        target={{ kind: "show", showId: show.id, showName: show.name, showImage: show.image?.medium ?? null }}
      />
      <Sheet visible={!!seasonShareEpisodes} onClose={() => setSeasonShareEpisodes(null)}>
        <RoomSharePicker rooms={feelingPrompt.rooms} onShare={handleSeasonShareRoom} defaultExpanded showId={showId} />
      </Sheet>

      <Sheet visible={listPickerOpen} onClose={() => setListPickerOpen(false)}>
        <Text style={styles.menuSheetTitle}>{t.showDetail.addToAList}</Text>
        {lists.map((list) => (
          <Pressable key={list.id} style={styles.menuItem} onPress={() => handleAddToList(list.id)}>
            <Ionicons name="list-outline" size={20} color={colors.text} />
            <Text style={styles.menuItemText}>{list.name}</Text>
          </Pressable>
        ))}
        <View style={styles.newListRow}>
          <TextInput
            style={styles.newListInput}
            placeholder={t.showDetail.newListPlaceholder}
            placeholderTextColor={colors.textFaint}
            value={newListName}
            onChangeText={setNewListName}
          />
          <Pressable
            style={styles.newListBtn}
            onPress={handleCreateList}
            accessibilityRole="button"
            accessibilityLabel={t.showDetail.createList}
          >
            <Ionicons name="add" size={20} color={colors.onAccent} />
          </Pressable>
        </View>
      </Sheet>
      {roomShareToast.visible && (
        <RoomShareToast message={roomShareToast.message} translateY={roomShareToast.translateY} />
      )}
    </View>
  );
}

type ShowStyles = ReturnType<typeof createStyles>;

function TrackCard({
  episode,
  onPress,
  colors,
  styles,
}: {
  episode: TVMazeEpisode;
  onPress: () => void;
  colors: Colors;
  styles: ShowStyles;
}) {
  const { scale, onPressIn, onPressOut } = useScalePress();
  const mountIn = useMountIn();

  return (
    <Pressable onPressIn={onPressIn} onPressOut={onPressOut} onPress={onPress}>
      <Animated.View style={[styles.trackCard, { opacity: mountIn.opacity, transform: [...mountIn.transform, { scale }] }]}>
        {episode.image ? (
          <Image source={{ uri: episode.image.medium }} style={styles.trackImage} contentFit="cover" />
        ) : (
          <View style={[styles.trackImage, { backgroundColor: colors.backgroundAlt }]} />
        )}
        <Text style={styles.trackCode}>
          S{String(episode.season).padStart(2, "0")} · E{String(episode.number).padStart(2, "0")}
        </Text>
        <Text style={styles.trackTitle} numberOfLines={1}>
          {episode.name}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

function RatingStar({
  index,
  filled,
  onPress,
  colors,
  styles,
}: {
  index: number;
  filled: boolean;
  onPress: () => void;
  colors: Colors;
  styles: ShowStyles;
}) {
  const { scale, onPressIn, onPressOut } = useScalePress(0.75);

  return (
    <Pressable
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      onPress={onPress}
      style={styles.starCol}
      accessibilityRole="button"
      accessibilityLabel={`Rate ${index} star${index > 1 ? "s" : ""}`}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={filled ? "star" : "star-outline"} size={28} color={filled ? colors.starOn : colors.starOff} />
      </Animated.View>
    </Pressable>
  );
}

function FeelingChip({
  emoji,
  label,
  active,
  onPress,
  colors,
  styles,
}: {
  emoji: string;
  label: string;
  active: boolean;
  onPress: () => void;
  colors: Colors;
  styles: ShowStyles;
}) {
  const { scale, onPressIn, onPressOut } = useScalePress(0.88);

  return (
    <Pressable onPressIn={onPressIn} onPressOut={onPressOut} onPress={onPress}>
      <Animated.View style={[styles.feelingChip, active && styles.feelingChipActive, { transform: [{ scale }] }]}>
        <Text style={styles.feelingEmoji}>{emoji}</Text>
        <Text style={[styles.feelingLabel, active && { color: colors.accent }]}>{label}</Text>
      </Animated.View>
    </Pressable>
  );
}

function SeasonSection({
  seasonNum,
  eps,
  runtimeFallback,
  watchedCount,
  complete,
  expanded,
  watchedIds,
  watched,
  watchersByEpisode,
  onToggleExpand,
  onSeasonCheckPress,
  onToggleEpisode,
  onRewatchEpisode,
  onUndoRewatchEpisode,
  onOpenEpisode,
  colors,
  styles,
  t,
}: {
  seasonNum: number;
  eps: TVMazeEpisode[];
  runtimeFallback: number;
  watchedCount: number;
  complete: boolean;
  expanded: boolean;
  watchedIds: Set<number>;
  watched: WatchedEpisode[];
  watchersByEpisode: Map<number, EpisodeWatcher[]>;
  onToggleExpand: () => void;
  onSeasonCheckPress: () => void;
  onToggleEpisode: (ep: TVMazeEpisode) => void;
  onRewatchEpisode: (ep: TVMazeEpisode) => void;
  onUndoRewatchEpisode: (ep: TVMazeEpisode) => void;
  onOpenEpisode: (ep: TVMazeEpisode) => void;
  colors: Colors;
  styles: ShowStyles;
  t: Translations;
}) {
  const { scale, onPressIn, onPressOut } = useScalePress(0.98);

  // The season checkmark's own rewatch multiplier — mirrors WatchedCheck's
  // ×N badge, but at the season level: the weakest-link (min, not max/sum)
  // times_watched across the season's episodes, so a season only reads as
  // "rewatched ×N" once every one of its episodes has actually been seen N
  // times, not just the one episode someone happened to replay on its own.
  const watchedTimesById = useMemo(
    () => new Map(watched.map((w) => [w.tvmaze_episode_id, w.times_watched])),
    [watched],
  );
  const seasonTimesWatched = Math.min(...eps.map((e) => watchedTimesById.get(e.id) ?? 1));
  const seasonRewatched = complete && seasonTimesWatched > 1;

  return (
    <View>
      <Pressable onPressIn={onPressIn} onPressOut={onPressOut} onPress={onToggleExpand}>
        <Animated.View style={[styles.seasonRow, { transform: [{ scale }] }]}>
          <View style={styles.seasonLeft}>
            <Text style={styles.seasonTitle}>{t.showDetail.season(seasonNum)}</Text>
            <Text style={styles.seasonDuration}>{t.common.duration(totalRuntime(eps, runtimeFallback))}</Text>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={colors.text} />
          </View>
          <Text style={styles.seasonCount}>
            {watchedCount}/{eps.length}
          </Text>
          <Pressable
            style={[styles.seasonCheck, complete && styles.seasonCheckComplete]}
            onPress={(e) => {
              e.stopPropagation();
              onSeasonCheckPress();
            }}
            hitSlop={8}
          >
            {seasonRewatched ? (
              <Text style={styles.seasonCheckTimesText}>×{seasonTimesWatched}</Text>
            ) : (
              <Ionicons name={complete ? "checkmark" : "add"} size={16} color={complete ? "#fff" : colors.textFaint} />
            )}
          </Pressable>
        </Animated.View>
      </Pressable>
      <View style={[styles.seasonBar, complete && styles.seasonBarComplete]} />
      {expanded &&
        eps.map((ep) => {
          const aired = !!ep.airstamp && new Date(ep.airstamp).getTime() <= Date.now();
          // Capped at 3 with no "+N" overflow badge, unlike episode detail's
          // own EpisodeWatchersRow — this row has no space to spare for one
          // (13px title + a 26px check already), so it's just a quiet "some
          // of your following have seen this" signal, not the full list.
          // Tap into the episode itself for that.
          const episodeWatchers = watchersByEpisode.get(ep.id) ?? [];
          return (
            <Pressable key={ep.id} style={styles.episodeLine} onPress={() => onOpenEpisode(ep)}>
              <Text style={styles.episodeLineText} numberOfLines={1}>
                E{ep.number} · {ep.name}
              </Text>
              {aired && (
                <View style={styles.episodeTrailing}>
                  {episodeWatchers.length > 0 && (
                    <View style={styles.episodeWatcherStack}>
                      {episodeWatchers.slice(0, 3).map((w, i) => (
                        <Tooltip key={w.user_id} label={w.username} placement="left">
                          <Pressable
                            style={[styles.episodeWatcherItem, i > 0 && styles.episodeWatcherOverlap]}
                            onPress={() => onOpenEpisode(ep)}
                            accessibilityLabel={w.username}
                          >
                            <Avatar name={w.username} imageUri={w.avatar_url} size="xs" />
                          </Pressable>
                        </Tooltip>
                      ))}
                    </View>
                  )}
                  <WatchedCheck
                    watched={watchedIds.has(ep.id)}
                    timesWatched={watchedTimesById.get(ep.id)}
                    onToggle={() => onToggleEpisode(ep)}
                    onRewatch={() => onRewatchEpisode(ep)}
                    onUndoRewatch={() => onUndoRewatchEpisode(ep)}
                    size={26}
                  />
                </View>
              )}
            </Pressable>
          );
        })}
    </View>
  );
}

function createStyles(colors: Colors) {
  return StyleSheet.create({
  screen: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  loadingScreen: { flex: 1, backgroundColor: colors.background },
  loadingBackBtn: {
    position: "absolute",
    top: 16,
    left: 16,
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.pillBg,
    alignItems: "center",
    justifyContent: "center",
  },
  hero: { height: 320, backgroundColor: "#111", position: "relative" },
  heroImage: { width: "100%", height: "100%", position: "absolute" },
  heroGradient: { position: "absolute", left: 0, right: 0, bottom: 0, height: 150 },
  heroTopRow: {
    position: "absolute",
    top: 16,
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  sheet: {
    marginTop: -28,
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: 20,
    paddingHorizontal: 16,
  },
  heroTitle: { color: colors.text, fontSize: type.display, fontWeight: "800" },
  heroMeta: { color: colors.textMuted, fontSize: 13, marginTop: 4 },
  progressRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 16 },
  progressTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.pillBg, overflow: "hidden" },
  progressBar: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
  progressBarComplete: { backgroundColor: colors.green },
  // A 5th, distinct color — every other progress-bar state already has one
  // (accent/purple = watching, green = caught up & still airing, yellow =
  // paused, red = dropped), so "fully watched and the series is over" needs
  // its own rather than doubling up on any of those.
  progressBarEnded: { backgroundColor: colors.blue },
  progressBarDropped: { backgroundColor: colors.red },
  progressBarPaused: { backgroundColor: colors.yellow },
  progressLabel: { fontSize: 12, fontWeight: "800", color: colors.textMuted, width: 36, textAlign: "right" },
  pillRow: { flexDirection: "row", gap: 8, marginTop: 16 },
  // Same box as <Pill size="md" tone="accent">, with an icon.
  // Half the row each.
  actionPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  // Already in my list: green instead of the accent, readable at a glance.
  actionPillActive: { backgroundColor: colors.green + "26" },
  actionPillText: { fontWeight: "800", fontSize: type.caption, color: colors.accentDark },
  rewatchCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  rewatchTitle: { fontWeight: "800", fontSize: 13, color: colors.text },
  rewatchNext: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  rewatchStopBtn: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rewatchStopText: { fontWeight: "700", fontSize: 13, color: colors.text },
  tabsRow: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, marginTop: 16 },
  tabBtn: { flex: 1, alignItems: "center", paddingVertical: 14 },
  tabText: { fontWeight: "800", fontSize: 13, color: colors.textFaint, letterSpacing: 0.4 },
  tabTextActive: { color: colors.accent },
  tabUnderline: { height: 2, backgroundColor: colors.accent, width: "50%", marginTop: 8 },
  section: { paddingVertical: 16 },
  sectionHeader: { fontSize: type.subtitle, fontWeight: "800", color: colors.text, marginBottom: 12 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 20 },
  summary: { color: colors.text, fontSize: 14, lineHeight: 21, marginBottom: 12 },
  meta: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  sectionLabel: {
    textAlign: "center",
    fontWeight: "800",
    fontSize: 12,
    color: colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  unwatchedPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.backgroundAlt,
    borderRadius: radius.md,
    padding: 16,
  },
  unwatchedPromptText: { flex: 1, color: colors.textFaint, fontSize: 13, lineHeight: 18 },
  starsRow: { flexDirection: "row", justifyContent: "center", gap: 12, marginBottom: 20 },
  starCol: { alignItems: "center" },
  feelingsRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 4 },
  feelingChip: { alignItems: "center", gap: 4, padding: 8, borderRadius: radius.sm },
  feelingChipActive: { backgroundColor: colors.accentSoft },
  feelingEmoji: { fontSize: 26 },
  feelingLabel: { fontSize: type.micro, fontWeight: "700", color: colors.textMuted },
  feelingTally: { alignItems: "center", gap: 4, padding: 8 },
  feelingTallyCount: { fontSize: 12, fontWeight: "700", color: colors.textMuted },
  castCard: { width: 84, marginRight: 12 },
  castImage: {
    width: 84,
    height: 84,
    borderRadius: radius.md,
    backgroundColor: colors.backgroundAlt,
    ...dropShadow({ opacity: 0.12, radius: 6, offsetY: 2, elevation: 2 }),
  },
  castImagePlaceholder: { alignItems: "center", justifyContent: "center" },
  castResolvingOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  castName: { fontWeight: "700", fontSize: 12, color: colors.text, marginTop: 6 },
  castCharacter: { fontSize: 11, color: colors.textMuted },
  trackCard: { width: 130, marginRight: 12 },
  trackImage: {
    width: 130,
    height: 80,
    borderRadius: radius.sm,
    ...dropShadow({ opacity: 0.12, radius: 6, offsetY: 2, elevation: 2 }),
  },
  trackCode: { fontWeight: "800", fontSize: 12, color: colors.text, marginTop: 6 },
  trackTitle: { fontSize: 12, color: colors.textMuted },
  seasonRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14 },
  seasonLeft: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  seasonTitle: { fontWeight: "800", fontSize: type.body, color: colors.text },
  seasonCount: { color: colors.textMuted, fontSize: 13, marginRight: 10 },
  seasonDuration: { color: colors.textFaint, fontSize: 12, fontWeight: "600" },
  seasonCheck: {
    width: 26,
    height: 26,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  seasonCheckComplete: { backgroundColor: colors.green, borderColor: colors.green },
  seasonCheckTimesText: { color: "#fff", fontWeight: "800", fontSize: 11 },
  seasonBar: { height: 2, backgroundColor: colors.accent, marginBottom: 4 },
  seasonBarComplete: { backgroundColor: colors.green },
  episodeLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    paddingLeft: 8,
  },
  episodeLineText: { flex: 1, color: colors.text, fontSize: 13, marginRight: 10 },
  episodeTrailing: { flexDirection: "row", alignItems: "center", gap: 6 },
  episodeWatcherStack: { flexDirection: "row" },
  episodeWatcherItem: { borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.background },
  episodeWatcherOverlap: { marginLeft: -8 },
  menuSheetTitle: { fontSize: type.subtitle, fontWeight: "800", color: colors.text, marginBottom: 8 },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  menuItemText: { fontSize: type.body, fontWeight: "600", color: colors.text },
  newListRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 },
  newListInput: {
    flex: 1,
    backgroundColor: colors.backgroundAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: colors.text,
    // 16px, not type.body's 14 — anything smaller makes iOS Safari
    // auto-zoom the whole page on focus.
    fontSize: type.input,
  },
  newListBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  });
}
