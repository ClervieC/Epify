import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Animated,
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  TextInput,
  ActivityIndicator,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useMountIn } from "../../lib/animations";
import { pickImages, PickedImageFile } from "../../lib/pickImages";
import { useAuth } from "../../context/AuthContext";
import {
  createList,
  deleteList,
  fetchAllListItems,
  fetchEpisodeCount,
  fetchFavoriteEpisodes,
  fetchFavorites,
  fetchLists,
  fetchUserShows,
  fetchWatchTimeMinutes,
  getUserShowsVersion,
  moveListItemsAndDeleteList,
  removeShowFromList,
  ListItem,
  ShowList,
  UserShow,
  WatchedEpisode,
} from "../../lib/userShows";
import { getCachedShow } from "../../lib/showDataCache";
import { getShow } from "../../lib/tvmaze";
import {
  fetchUserMovies,
  fetchFavoriteMovies,
  UserMovie,
} from "../../lib/userMovies";
import { posterUrl } from "../../lib/tmdb";
import { useColors, radius, type, Colors } from "../../lib/theme";
import { useLanguage } from "../../lib/i18n";
import { fetchMyProfile, uploadAvatar, removeAvatar, fetchAvatarOriginalUrl, Profile } from "../../lib/profiles";
import { fetchFollowCounts } from "../../lib/follows";
import { fetchOpenReportCount } from "../../lib/reports";
import { fetchSupportNeedsResponseCount } from "../../lib/support";
import { isRecapAvailable, maxViewableYear } from "../../lib/recap";
import {
  computeStreakData,
  loadLocalStreakData,
  runGenreBadgeBackfillIfNeeded,
  StreakData,
  badgeIcon,
  categoryColor,
} from "../../lib/streaks";
import { useBadgeUnlockToast } from "../../context/BadgeUnlockContext";
import {
  loadProfileSnapshot,
  saveProfileSnapshot,
} from "../../lib/profileSnapshot";
import { alert } from "../../lib/alert";
import { useScrollToTopOnTabPress } from "../../lib/useScrollToTopOnTabPress";
import { useNotifications } from "../../context/NotificationsContext";
import { Sheet } from "../../components/Sheet";
import { loadCollapsedProfileState, saveCollapsedProfileState } from "../../lib/profileSections";
import { ShowCard } from "../../components/ShowCard";
import { HorizontalScrollRow } from "../../components/HorizontalScrollRow";
import { Avatar } from "../../components/Avatar";
import { AvatarCropper } from "../../components/AvatarCropper";
import { ChoiceDialog } from "../../components/ChoiceDialog";
import { EmptyState } from "../../components/EmptyState";
import { SkeletonProfileBody } from "../../components/Skeleton";

// TMDB runtime per movie isn't fetched in bulk here (that's up to 700+ calls
// just for a stat), so movies stay a flat feature-length estimate — unlike
// show watch time, which sums each episode's real runtime server-side
// (fetchWatchTimeMinutes).
const AVG_MOVIE_MINUTES = 110;

// Mirrors app/(tabs)/_layout.tsx's own refetch throttle — this screen's
// useFocusEffect fires on every return to the Profile tab (including
// quick in-and-out navigation, e.g. opening and closing a list), and load()
// is nine separate Supabase round trips (shows, movies, favorite movies,
// favorites, lists, every list item across every list, episode count,
// unread count, profile+follow counts), unconditionally. This bounds that
// to at most once per interval; the explicit post-import load() call below
// still always runs immediately regardless.
const MIN_RELOAD_INTERVAL_MS = 10_000;

function formatTvTime(totalMinutes: number) {
  const totalHours = Math.floor(totalMinutes / 60);
  const months = Math.floor(totalHours / (24 * 30));
  const days = Math.floor((totalHours % (24 * 30)) / 24);
  const hours = totalHours % 24;
  return { months, days, hours };
}

export default function ProfileScreen() {
  const { session } = useAuth();
  const router = useRouter();
  const myId = session?.user.id;
  // Every Favorites/Shows/Movies/Paused/Dropped section, plus each custom
  // list below, opens into the same scrollable grid
  // (app/users/[id]/list.tsx) the other-profile viewer's own "View all"
  // links already use — reused rather than duplicated, it already has the
  // click-into-detail-then-back scroll restoration this needs.
  // back=profile is what tells that screen's own back button to return here
  // (the Profile tab) instead of falling back to /users/{myId} (the
  // "viewing someone else" reading of my own profile) — see its own comment.
  function openViewAll(type: string, title: string, listId?: string) {
    const params = new URLSearchParams({ type, title, back: "profile" });
    if (listId) params.set("listId", listId);
    // expo-router's typed routes can't validate a dynamically-built query
    // string against its generated href union (see useGoBack.ts's identical
    // cast, and app/users/[id]/index.tsx's own equivalent pushes, which only
    // pass typecheck because they're written as one literal template
    // instead of going through a shared helper like this one).
    router.push(`/users/${myId}/list?${params.toString()}` as Parameters<typeof router.push>[0]);
  }
  const [shows, setShows] = useState<UserShow[]>([]);
  const [movies, setMovies] = useState<UserMovie[]>([]);
  const [favorites, setFavorites] = useState<UserShow[]>([]);
  const [favoriteMovies, setFavoriteMovies] = useState<UserMovie[]>([]);
  const [lists, setLists] = useState<ShowList[]>([]);
  const [listItems, setListItems] = useState<ListItem[]>([]);
  const [episodeCount, setEpisodeCount] = useState(0);
  const [watchMinutes, setWatchMinutes] = useState(0);
  const [creatingList, setCreatingList] = useState(false);
  const [newListName, setNewListName] = useState("");
  // The list currently targeted by the "..." menu (rename/delete) — see
  // openListMenu/the lists section below, which now renders each custom
  // list inline (a SectionHeader + horizontal ShowCard row) the same way
  // Paused/Dropped already do, instead of a single row linking out to
  // app/list/[id].tsx.
  const [listMenuTarget, setListMenuTarget] = useState<ShowList | null>(null);
  // Which custom lists are collapsed (see the lists card below) — a list
  // starts expanded the first time it's seen; toggling just flips membership
  // in this set rather than tracking every list's state individually.
  const [collapsedListIds, setCollapsedListIds] = useState<Set<string>>(
    new Set(),
  );
  // Same idea as collapsedListIds but for the fixed sections (Favorites,
  // Shows, Movies, Paused, Dropped, ...) — keyed by a static string id per
  // section rather than a list's own id.
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    new Set(),
  );
  const [profile, setProfile] = useState<Profile | null>(null);
  const [followCounts, setFollowCounts] = useState({
    followers: 0,
    following: 0,
  });
  const [favoriteEpisodes, setFavoriteEpisodes] = useState<
    (WatchedEpisode & { showName: string; showImage: string | null })[]
  >([]);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [removePhotoConfirmOpen, setRemovePhotoConfirmOpen] = useState(false);
  // What the cropper is showing; `original` is the freshly picked file to
  // store alongside the crop (null when re-cropping the stored one).
  const [cropSource, setCropSource] = useState<{ uri: string; original: PickedImageFile | null } | null>(null);
  const [streakData, setStreakData] = useState<StreakData | null>(null);
  // False until the screen has real numbers to show (the on-disk snapshot or
  // the first live load) — skeleton until then instead of a profile full of
  // zeros and empty shelves.
  const [dataReady, setDataReady] = useState(false);
  const [hasAdminAlerts, setHasAdminAlerts] = useState(false);
  const { unreadCount, refresh: refreshNotifications } = useNotifications();
  const announceBadges = useBadgeUnlockToast();
  const colors = useColors();
  // Same "short screen" threshold onboarding.tsx uses — below it the header's
  // full-size 64px avatar + padding ate a disproportionate share of the
  // viewport on small phones, pushing the follow counts and everything below
  // further down than the header's own actual content warranted.
  const { height: windowHeight } = useWindowDimensions();
  const isSmallScreen = windowHeight < 700;
  const styles = useMemo(
    () => createStyles(colors, isSmallScreen),
    [colors, isSmallScreen],
  );
  const { t } = useLanguage();

  const lastLoadedAt = useRef(0);
  const loadedShowsVersion = useRef(0);
  // Bumped at the start of every load() run and by every mutation handler
  // below (list rename/delete, avatar change, movie unwatch/rewatch, ...) —
  // load()'s own several Supabase round trips can still be in flight when
  // one of those mutations lands (e.g. right after this tab refocuses), and
  // without this, load()'s eventual setShows/setLists/setProfile/... would
  // silently overwrite the mutation with the pre-mutation snapshot it
  // fetched before the mutation happened. No loadGeneration-style guard
  // existed here before — app/(tabs)/index.tsx is the only screen that had
  // one, and this mirrors it.
  const profileVersionRef = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTopOnTabPress(() =>
    scrollRef.current?.scrollTo({ y: 0, animated: true }),
  );
  // Seeds every list/count from the last on-disk snapshot (see
  // lib/profileSnapshot.ts) so the screen paints instantly on open instead of
  // sitting blank until the nine Supabase round trips below land — mirrors
  // the Shows tab's own watchingSnapshot pattern. Runs once, before the first
  // load() below overwrites it with fresh data.
  useEffect(() => {
    let active = true;
    loadProfileSnapshot().then((snapshot) => {
      if (!active || !snapshot) return;
      setDataReady(true);
      setShows(snapshot.shows);
      setMovies(snapshot.movies);
      setFavoriteMovies(snapshot.favoriteMovies);
      setFavorites(snapshot.favorites);
      setLists(snapshot.lists);
      setListItems(snapshot.listItems);
      setEpisodeCount(snapshot.episodeCount);
      if (snapshot.watchMinutes != null) setWatchMinutes(snapshot.watchMinutes);
    });
    return () => {
      active = false;
    };
  }, []);

  // Restores which sections/custom lists were collapsed last time — without
  // this, every one of the toggles added above reset back open on every
  // fresh mount of this screen (a tab switch away and back, or a cold
  // start), which felt broken rather than like a saved preference.
  useEffect(() => {
    let active = true;
    loadCollapsedProfileState().then(({ sections, lists }) => {
      if (!active) return;
      setCollapsedSections(sections);
      setCollapsedListIds(lists);
    });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(() => {
    lastLoadedAt.current = Date.now();
    loadedShowsVersion.current = getUserShowsVersion();
    const myVersion = ++profileVersionRef.current;
    const stillCurrent = () => profileVersionRef.current === myVersion;
    Promise.all([
      fetchUserShows(),
      fetchUserMovies(),
      fetchFavoriteMovies(),
      fetchFavorites(),
      fetchLists(),
      fetchAllListItems(),
      fetchEpisodeCount(),
      fetchWatchTimeMinutes(),
    ]).then(
      ([
        shows,
        movies,
        favoriteMovies,
        favorites,
        lists,
        listItems,
        episodeCount,
        watchMinutes,
      ]) => {
        // Snapshotting still happens even if a newer load/mutation has since
        // landed — it's just disk persistence for next launch's instant
        // paint, not visible state, so there's no harm writing what was
        // actually fetched.
        saveProfileSnapshot({
          shows,
          movies,
          favoriteMovies,
          favorites,
          lists,
          listItems,
          episodeCount,
          watchMinutes: watchMinutes ?? undefined,
        });
        if (!stillCurrent()) return;
        setShows(shows);
        setMovies(movies);
        setFavoriteMovies(favoriteMovies);
        setFavorites(favorites);
        setLists(lists);
        setListItems(listItems);
        setEpisodeCount(episodeCount);
        // Null = the RPC failed; keep the snapshot's value instead of 0.
        if (watchMinutes != null) setWatchMinutes(watchMinutes);
        setDataReady(true);
      },
      // Show whatever we have rather than skeletons forever.
      () => setDataReady(true),
    );
    fetchMyProfile().then((p) => {
      if (!stillCurrent()) return;
      setProfile(p);
      if (p) fetchFollowCounts(p.user_id).then((c) => stillCurrent() && setFollowCounts(c));
      if (p?.is_admin) {
        Promise.all([fetchOpenReportCount(), fetchSupportNeedsResponseCount()])
          .then(
            ([reports, support]) =>
              stillCurrent() && setHasAdminAlerts(reports + support > 0),
          )
          .catch(() => {});
      }
    });
    // watched_episodes only stores a tvmaze_show_id, not the show's own
    // name/image (that lives on user_shows, a separate row) — same
    // enrichment lib/activity.ts already does for the same reason, backed
    // by the same on-disk show cache every other screen warms.
    fetchFavoriteEpisodes().then(async (episodes) => {
      const showIds = [...new Set(episodes.map((e) => e.tvmaze_show_id))];
      const showById = new Map<
        number,
        { name: string; image: string | null }
      >();
      await Promise.allSettled(
        showIds.map(async (id) => {
          const show = await getCachedShow(id, () => getShow(id));
          showById.set(id, {
            name: show.name,
            image: show.image?.medium ?? null,
          });
        }),
      );
      if (!stillCurrent()) return;
      setFavoriteEpisodes(
        episodes.map((e) => ({
          ...e,
          showName:
            showById.get(e.tvmaze_show_id)?.name ?? `#${e.tvmaze_show_id}`,
          showImage: showById.get(e.tvmaze_show_id)?.image ?? null,
        })),
      );
    });
    // Local IndexedDB read first — instant, no network round trip — then a
    // fresh compute reconciles it in the background. Without this the streak
    // banner stayed blank until the full computation (a watched_episodes
    // scan plus several count queries) finished on every single Profile
    // visit.
    loadLocalStreakData().then((local) => {
      if (local && stillCurrent()) setStreakData(local);
    });
    // Genre badges (see lib/streaks.ts) only ever counted titles already
    // cached on this exact device — for a show/movie watched a while ago
    // and never reopened since, that undercounts what should already be
    // unlocked. runGenreBadgeBackfillIfNeeded runs the real, network-aware
    // scan exactly once per account (an instant no-op flag check every
    // visit after that), so this only needs to fall through to the normal
    // cheap computeStreakData call when the backfill didn't already cover
    // this visit — never both, which would double the network work and
    // could double-fire announceBadges for the same newly-unlocked badges.
    runGenreBadgeBackfillIfNeeded(announceBadges)
      .then((backfilled) => {
        if (backfilled) {
          if (stillCurrent()) setStreakData(backfilled);
          return;
        }
        return computeStreakData(announceBadges).then((d) => stillCurrent() && setStreakData(d));
      })
      .catch(() => {});
  }, [announceBadges]);

  useFocusEffect(
    useCallback(() => {
      // Unconditional (unlike load() below) — app/(tabs)/_layout.tsx's own
      // refresh is Stack-level and deliberately doesn't fire on a same-group
      // tab switch into Profile, so this is what catches a notification that
      // arrived while the user was on another tab. Cheap enough (one count
      // query) not to need its own throttle.
      refreshNotifications();
      // The throttle only skips a reload when nothing changed — a show added
      // or removed elsewhere (see getUserShowsVersion) always reloads.
      const showsChanged = loadedShowsVersion.current !== getUserShowsVersion();
      if (!showsChanged && Date.now() - lastLoadedAt.current < MIN_RELOAD_INTERVAL_MS) return;
      load();
    }, [load, refreshNotifications]),
  );

  async function handleCreateList() {
    if (!newListName.trim()) return;
    await createList(newListName.trim());
    setNewListName("");
    setCreatingList(false);
    profileVersionRef.current++;
    fetchLists().then(setLists);
  }

  // Optimistic — the card disappears immediately, rolled back with a
  // re-fetch if the delete actually failed (offline, etc). Only touches
  // this one list's items, same as app/list/[id].tsx's own removal.
  function handleRemoveFromList(item: ListItem) {
    profileVersionRef.current++;
    setListItems((prev) => prev.filter((i) => i.id !== item.id));
    removeShowFromList(item.list_id, item.tvmaze_id).catch(() => {
      fetchAllListItems().then(setListItems);
    });
  }

  function openListMenu(list: ShowList) {
    setListMenuTarget(list);
  }

  function toggleListCollapsed(listId: string) {
    setCollapsedListIds((prev) => {
      const next = new Set(prev);
      if (next.has(listId)) next.delete(listId);
      else next.add(listId);
      saveCollapsedProfileState(collapsedSections, next);
      return next;
    });
  }

  function toggleSection(key: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveCollapsedProfileState(next, collapsedListIds);
      return next;
    });
  }

  function confirmDeleteEmptyList(list: ShowList) {
    setListMenuTarget(null);
    alert(
      t.listDetail.deleteEmptyTitle(list.name),
      t.listDetail.deleteEmptyBody,
      [
        { text: t.listDetail.cancel, style: "cancel" },
        {
          text: t.listDetail.deleteList,
          style: "destructive",
          onPress: () =>
            deleteList(list.id).then(() => {
              profileVersionRef.current++;
              setLists((prev) => prev.filter((l) => l.id !== list.id));
            }),
        },
      ],
    );
  }

  function deleteListAnyway(list: ShowList) {
    setListMenuTarget(null);
    alert(t.listDetail.deleteEmptyTitle(list.name), undefined, [
      { text: t.listDetail.cancel, style: "cancel" },
      {
        text: t.listDetail.deleteList,
        style: "destructive",
        onPress: () =>
          deleteList(list.id).then(() => {
            profileVersionRef.current++;
            setLists((prev) => prev.filter((l) => l.id !== list.id));
            setListItems((prev) => prev.filter((i) => i.list_id !== list.id));
          }),
      },
    ]);
  }

  function moveListAndDelete(fromList: ShowList, toListId: string) {
    setListMenuTarget(null);
    moveListItemsAndDeleteList(fromList.id, toListId).then(() => {
      profileVersionRef.current++;
      setLists((prev) => prev.filter((l) => l.id !== fromList.id));
      fetchAllListItems().then(setListItems);
    });
  }

  function handleAvatarPress() {
    // No photo yet — nothing to reposition or remove, straight to the picker.
    if (profile?.avatar_url) setPhotoMenuOpen(true);
    else pickNewAvatar();
  }

  async function pickNewAvatar() {
    setPhotoMenuOpen(false);
    const picked = await pickImages(1);
    if (picked.length === 0) return;
    setCropSource({ uri: picked[0].uri, original: picked[0] });
  }

  async function adjustAvatar() {
    setPhotoMenuOpen(false);
    // Re-crop from the full original when there is one (so zooming back out
    // works); avatars from before it was stored only have the crop itself.
    const originalUrl = await fetchAvatarOriginalUrl().catch(() => null);
    const uri = originalUrl ?? profile?.avatar_url;
    if (uri) setCropSource({ uri, original: null });
  }

  async function saveCroppedAvatar(cropped: PickedImageFile) {
    const source = cropSource;
    setCropSource(null);
    setUploadingAvatar(true);
    try {
      const avatarUrl = await uploadAvatar(cropped.uri, cropped.mimeType, source?.original ?? undefined);
      profileVersionRef.current++;
      setProfile((prev) => (prev ? { ...prev, avatar_url: avatarUrl } : prev));
    } catch {
      alert(t.profile.changePhoto, t.profile.changePhotoFailed);
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveAvatar() {
    setRemovePhotoConfirmOpen(false);
    setUploadingAvatar(true);
    try {
      await removeAvatar();
      profileVersionRef.current++;
      setProfile((prev) => (prev ? { ...prev, avatar_url: null } : prev));
    } catch {
      alert(t.profile.removePhoto, t.profile.removePhotoFailed);
    } finally {
      setUploadingAvatar(false);
    }
  }

  const pausedShows = useMemo(
    () => shows.filter((s) => s.status === "paused"),
    [shows],
  );
  const droppedShows = useMemo(
    () => shows.filter((s) => s.status === "dropped"),
    [shows],
  );

  const email = session?.user.email ?? "";
  const displayName = profile?.username ?? email.split("@")[0] ?? "Moi";
  const tvTime = formatTvTime(watchMinutes);
  const movieWatchCount = useMemo(
    () => movies.reduce((sum, m) => sum + m.times_watched, 0),
    [movies],
  );
  const movieTime = formatTvTime(movieWatchCount * AVG_MOVIE_MINUTES);

  const headerIn = useMountIn();

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <LinearGradient
          colors={[colors.headerGlow, "transparent"]}
          style={styles.headerGlow}
        />
        <Animated.View
          style={[
            styles.header,
            { opacity: headerIn.opacity, transform: headerIn.transform },
          ]}
        >
          <Pressable
            onPress={handleAvatarPress}
            disabled={uploadingAvatar}
            accessibilityRole="button"
            accessibilityLabel={t.profile.changePhoto}
          >
            <Avatar
              name={displayName}
              imageUri={profile?.avatar_url}
              size={isSmallScreen ? "sm" : "md"}
            />
            <View style={styles.avatarEditBadge}>
              {uploadingAvatar ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <Ionicons
                  name="camera"
                  size={isSmallScreen ? 11 : 13}
                  color={colors.onAccent}
                />
              )}
            </View>
          </Pressable>
          <View style={styles.headerInfo}>
            <Text style={styles.username}>{displayName}</Text>
            {!!email && (
              <Text style={styles.userEmail} numberOfLines={1}>
                {email}
              </Text>
            )}
          </View>
          <Pressable
            style={styles.bellBtn}
            onPress={() => router.push("/notifications")}
            accessibilityRole="button"
            accessibilityLabel={t.social.notifications}
          >
            <Ionicons
              name="notifications-outline"
              size={isSmallScreen ? 18 : 20}
              color={colors.text}
            />
            {unreadCount > 0 && <View style={styles.bellBadge} />}
          </Pressable>
          <Pressable
            style={styles.bellBtn}
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel={t.profile.settings}
          >
            <Ionicons
              name="settings-outline"
              size={isSmallScreen ? 18 : 20}
              color={colors.text}
            />
            {hasAdminAlerts && <View style={styles.bellBadge} />}
          </Pressable>
        </Animated.View>

        {!dataReady ? (
          <SkeletonProfileBody />
        ) : (
        <>
        {profile && (
          <View style={styles.followRow}>
            <Pressable
              style={styles.followStat}
              onPress={() =>
                router.push({
                  pathname: "/connections/[id]",
                  params: { id: profile.user_id, type: "followers" },
                })
              }
            >
              <Text style={styles.followNumber}>{followCounts.followers}</Text>
              <Text style={styles.followLabel}>{t.profile.followers}</Text>
            </Pressable>
            <Pressable
              style={[styles.followStat, styles.followStatBorder]}
              onPress={() =>
                router.push({
                  pathname: "/connections/[id]",
                  params: { id: profile.user_id, type: "following" },
                })
              }
            >
              <Text style={styles.followNumber}>{followCounts.following}</Text>
              <Text style={styles.followLabel}>{t.profile.following}</Text>
            </Pressable>
          </View>
        )}

        <Pressable
          style={styles.importRow}
          onPress={() => router.push("/users/search")}
        >
          <Ionicons name="people-outline" size={20} color={colors.text} />
          <Text style={[styles.importRowTitle, { flex: 1 }]}>
            {t.social.findPeople}
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Pressable>

        {/* Year "Wrapped" only, shown just during its own seasonal window
            (isRecapAvailable) — the always-available Monthly recap now has
            its own entry point on the Social tab instead (see
            app/(tabs)/activity.tsx) rather than living here too. */}
        {isRecapAvailable() && (
          <Pressable
            style={styles.recapBanner}
            onPress={() => router.push({ pathname: "/recap", params: { mode: "year" } })}
          >
            <View style={styles.recapBannerIcon}>
              <Ionicons name="sparkles" size={20} color={colors.onAccent} />
            </View>
            <View style={{ flex: 1 }}>
              {/* maxViewableYear, not literally new Date().getFullYear() —
                  during the Jan 1-14 stretch of this same window, the
                  recap being celebrated is still last calendar year's,
                  not this one's (see lib/recap.ts's own comment). */}
              <Text style={styles.recapBannerTitle}>{t.profile.recapTitle(maxViewableYear())}</Text>
              <Text style={styles.recapBannerSubtitle}>{t.profile.recapSubtitle}</Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.onAccent}
            />
          </Pressable>
        )}

        {streakData && (
          <Pressable
            style={[
              styles.streakBanner,
              streakData.streakAtRisk && styles.streakBannerAtRisk,
            ]}
            onPress={() => router.push("/streaks")}
          >
            <View
              style={[
                styles.streakBannerIcon,
                streakData.streakAtRisk && styles.streakBannerIconAtRisk,
              ]}
            >
              <Ionicons
                name="flame"
                size={20}
                color={streakData.streakAtRisk ? colors.red : colors.streakFlame}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.streakBannerTitle}>
                {t.profile.streaksTitle}
              </Text>
              <Text
                style={[
                  styles.streakBannerSubtitle,
                  streakData.streakAtRisk && styles.streakBannerSubtitleAtRisk,
                ]}
              >
                {streakData.streakAtRisk
                  ? t.profile.streakBannerAtRisk(streakData.currentStreak)
                  : streakData.currentStreak > 0
                    ? t.profile.streakBannerActive(streakData.currentStreak)
                    : t.profile.streakBannerInactive}
              </Text>
              {(() => {
                const achieved = streakData.badges.filter((b) => b.achieved);
                if (achieved.length === 0) return null;
                const recent = [...achieved]
                  .sort((a, b) => (b.earnedAt ?? "").localeCompare(a.earnedAt ?? ""))
                  .slice(0, 5);
                return (
                  <View style={styles.badgeMiniRow}>
                    {recent.map((b) => (
                      <View
                        key={b.id}
                        style={[styles.badgeMiniIcon, { backgroundColor: `${categoryColor(colors, b.category)}22` }]}
                      >
                        <Ionicons name={badgeIcon(b)} size={12} color={categoryColor(colors, b.category)} />
                      </View>
                    ))}
                    <Text style={styles.badgeMiniCount}>
                      {t.profile.badgeCollected(achieved.length, streakData.badges.length)}
                    </Text>
                  </View>
                );
              })()}
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={streakData.streakAtRisk ? colors.red : colors.textFaint}
            />
          </Pressable>
        )}

        <SectionHeader title={t.profile.statistics} styles={styles} />
        {/* The 4 cards below don't fit a narrow phone width, and
            showsHorizontalScrollIndicator is off (native scrollbars read as
            visual noise on a stat row) — without this fade, nothing on
            screen hints there's a 4th card past the edge. */}
        <View style={{ position: "relative" }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.statsRow}
          >
            <StatCard
              icon="time-outline"
              color={colors.blue}
              label={t.profile.watchTime}
              value={`${tvTime.months}${t.profile.months[0]} ${tvTime.days}${t.profile.days[0]} ${tvTime.hours}${t.profile.hours[0]}`}
              colors={colors}
              styles={styles}
              onPress={() => router.push("/stats/shows")}
            />
            <StatCard
              icon="checkmark-circle-outline"
              color={colors.green}
              label={t.profile.episodesWatched}
              value={episodeCount.toLocaleString()}
              colors={colors}
              styles={styles}
              onPress={() => router.push("/stats/shows")}
            />
            <StatCard
              icon="time-outline"
              color={colors.red}
              label={t.profile.movieWatchTime}
              value={`${movieTime.months}${t.profile.months[0]} ${movieTime.days}${t.profile.days[0]} ${movieTime.hours}${t.profile.hours[0]}`}
              colors={colors}
              styles={styles}
              onPress={() => router.push("/stats/shows?tab=movies")}
            />
            <StatCard
              icon="checkmark-circle-outline"
              color={colors.yellow}
              label={t.profile.moviesWatched}
              value={movies.length.toLocaleString()}
              colors={colors}
              styles={styles}
              onPress={() => router.push("/stats/shows?tab=movies")}
            />
          </ScrollView>
          <LinearGradient
            colors={["transparent", colors.background]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            pointerEvents="none"
            style={styles.statsRowFade}
          />
        </View>

        <SectionHeader
          title={t.profile.favorites}
          count={favorites.length}
          collapsed={collapsedSections.has("favorites")}
          onToggle={() => toggleSection("favorites")}
          onViewAll={myId ? () => openViewAll("favorites", t.profile.favorites) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("favorites") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {favorites.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noFavorites}</Text>
            ) : (
              favorites.map((s) => (
                <ShowCard
                  key={s.id}
                  id={s.tvmaze_id}
                  name={s.show_name}
                  imageUrl={s.show_image}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        {favoriteEpisodes.length > 0 && (
          <>
            <SectionHeader
              title={t.profile.favoriteEpisodes}
              count={favoriteEpisodes.length}
              collapsed={collapsedSections.has("favoriteEpisodes")}
              onToggle={() => toggleSection("favoriteEpisodes")}
              colors={colors}
              styles={styles}
            />
            {!collapsedSections.has("favoriteEpisodes") && (
              <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
                {favoriteEpisodes.map((e) => (
                  <ShowCard
                    key={e.id}
                    id={e.tvmaze_episode_id}
                    name={e.showName}
                    imageUrl={e.showImage}
                    subtitle={`S${String(e.season).padStart(2, "0")}E${String(e.number).padStart(2, "0")}`}
                    onPress={() =>
                      router.push({
                        pathname: "/episode/[id]",
                        params: {
                          id: String(e.tvmaze_episode_id),
                          showId: String(e.tvmaze_show_id),
                        },
                      })
                    }
                  />
                ))}
              </HorizontalScrollRow>
            )}
          </>
        )}

        <SectionHeader
          title={t.profile.shows}
          count={shows.length}
          collapsed={collapsedSections.has("shows")}
          onToggle={() => toggleSection("shows")}
          onViewAll={myId ? () => openViewAll("shows", t.profile.shows) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("shows") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {shows.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noShows}</Text>
            ) : (
              shows.map((s) => (
                <ShowCard
                  key={s.id}
                  id={s.tvmaze_id}
                  name={s.show_name}
                  imageUrl={s.show_image}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        <SectionHeader
          title={t.profile.favoriteMovies}
          count={favoriteMovies.length}
          collapsed={collapsedSections.has("favoriteMovies")}
          onToggle={() => toggleSection("favoriteMovies")}
          onViewAll={myId ? () => openViewAll("favoriteMovies", t.profile.favoriteMovies) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("favoriteMovies") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {favoriteMovies.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noFavoriteMovies}</Text>
            ) : (
              favoriteMovies.map((m) => (
                <ShowCard
                  key={m.id}
                  // ShowCard's `id` is only ever used for its *default*
                  // navigation (/show/{id}) — onPress below replaces that
                  // entirely, so this placeholder is never actually read.
                  // A movie's own id (m.id) is a uuid, not the number this
                  // prop expects.
                  id={0}
                  name={m.title}
                  imageUrl={posterUrl(m.poster_path, "w200")}
                  onPress={() => router.push(`/movie/${m.id}`)}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        <SectionHeader
          title={t.profile.movies}
          count={movies.length}
          collapsed={collapsedSections.has("movies")}
          onToggle={() => toggleSection("movies")}
          onViewAll={myId ? () => openViewAll("movies", t.profile.movies) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("movies") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {movies.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noMovies}</Text>
            ) : (
              movies.slice(0, 20).map((m) => (
                <ShowCard
                  key={m.id}
                  id={0} // see the identical favoriteMovies row above
                  name={m.title}
                  imageUrl={posterUrl(m.poster_path, "w200")}
                  onPress={() => router.push(`/movie/${m.id}`)}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        <SectionHeader
          title={t.profile.paused}
          count={pausedShows.length}
          collapsed={collapsedSections.has("paused")}
          onToggle={() => toggleSection("paused")}
          onViewAll={myId ? () => openViewAll("paused", t.profile.paused) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("paused") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {pausedShows.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noPaused}</Text>
            ) : (
              pausedShows.map((s) => (
                <ShowCard
                  key={s.id}
                  id={s.tvmaze_id}
                  name={s.show_name}
                  imageUrl={s.show_image}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        <SectionHeader
          title={t.profile.dropped}
          count={droppedShows.length}
          collapsed={collapsedSections.has("dropped")}
          onToggle={() => toggleSection("dropped")}
          onViewAll={myId ? () => openViewAll("dropped", t.profile.dropped) : undefined}
          colors={colors}
          styles={styles}
        />
        {!collapsedSections.has("dropped") && (
          <HorizontalScrollRow contentContainerStyle={styles.showsRow}>
            {droppedShows.length === 0 ? (
              <Text style={styles.empty}>{t.profile.noDropped}</Text>
            ) : (
              droppedShows.map((s) => (
                <ShowCard
                  key={s.id}
                  id={s.tvmaze_id}
                  name={s.show_name}
                  imageUrl={s.show_image}
                />
              ))
            )}
          </HorizontalScrollRow>
        )}

        <View style={styles.listsCard}>
          <View style={styles.listsCardHeader}>
            <View style={styles.listsCardHeaderLeft}>
              <Ionicons name="albums" size={18} color={colors.accent} />
              <Text style={styles.listsCardTitle}>{t.profile.lists}</Text>
              {lists.length > 0 && (
                <View style={styles.sectionCountPill}>
                  <Text style={styles.sectionCountText}>{lists.length}</Text>
                </View>
              )}
            </View>
            <Pressable
              onPress={() => setCreatingList(true)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t.profile.createList}
            >
              <Ionicons name="add-circle" size={24} color={colors.accent} />
            </Pressable>
          </View>

          {creatingList && (
            <View style={styles.newListRow}>
              <TextInput
                style={styles.newListInput}
                placeholder={t.profile.newListPlaceholder}
                placeholderTextColor={colors.textFaint}
                value={newListName}
                onChangeText={setNewListName}
                autoFocus
              />
              <Pressable
                style={styles.newListBtn}
                onPress={handleCreateList}
                accessibilityRole="button"
                accessibilityLabel={t.profile.createList}
              >
                <Ionicons name="checkmark" size={20} color={colors.onAccent} />
              </Pressable>
            </View>
          )}

          {lists.length === 0
            ? !creatingList && (
                <Text style={styles.listsCardEmpty}>{t.profile.noLists}</Text>
              )
            : lists.map((list) => {
                const items = listItems.filter((i) => i.list_id === list.id);
                const collapsed = collapsedListIds.has(list.id);
                return (
                  <View key={list.id} style={styles.listsCardItem}>
                    <Pressable
                      style={styles.listsCardItemHeader}
                      onPress={() => toggleListCollapsed(list.id)}
                      // No accessibilityRole="button" here — on web that
                      // renders as a literal <button>, and this row already
                      // contains two of its own (the "view all" link and the
                      // "..." menu below), which is invalid HTML (a <button>
                      // can't contain another <button>) and was breaking
                      // with a console error. accessibilityState alone still
                      // carries the expanded/collapsed state for assistive
                      // tech that reads it off the element regardless of
                      // role.
                      accessibilityState={{ expanded: !collapsed }}
                    >
                      <Ionicons
                        name={collapsed ? "chevron-forward" : "chevron-down"}
                        size={14}
                        color={colors.textFaint}
                      />
                      <Text style={styles.listsCardItemName} numberOfLines={1}>
                        {list.name}
                      </Text>
                      <Text style={styles.listsCardItemCount}>
                        {t.profile.seriesCount(items.length)}
                      </Text>
                      {myId && items.length > 0 && (
                        <Pressable
                          onPress={(e) => {
                            // Without this, the tap can bubble up into this
                            // row's own onPress (toggleListCollapsed) on web
                            // and collapse the row right as it navigates.
                            e.stopPropagation();
                            openViewAll("list", list.name, list.id);
                          }}
                          hitSlop={8}
                        >
                          <Text style={styles.listsCardViewAllText}>{t.explore.viewAll}</Text>
                        </Pressable>
                      )}
                      <Pressable
                        onPress={() => openListMenu(list)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={t.listDetail.deleteList}
                      >
                        <Ionicons
                          name="ellipsis-horizontal"
                          size={16}
                          color={colors.textFaint}
                        />
                      </Pressable>
                    </Pressable>
                    {!collapsed && (
                      <HorizontalScrollRow contentContainerStyle={styles.listsCardRow}>
                        {items.length === 0 ? (
                          <Text style={styles.empty}>{t.listDetail.empty}</Text>
                        ) : (
                          items.map((i) => (
                            <ShowCard
                              key={i.id}
                              id={i.tvmaze_id}
                              name={i.show_name}
                              imageUrl={i.show_image}
                              onRemove={() => handleRemoveFromList(i)}
                            />
                          ))
                        )}
                      </HorizontalScrollRow>
                    )}
                  </View>
                );
              })}
        </View>
        </>
        )}
      </ScrollView>

      <Sheet visible={photoMenuOpen} onClose={() => setPhotoMenuOpen(false)}>
        <Pressable style={styles.menuItem} onPress={pickNewAvatar}>
          <Ionicons name="image-outline" size={20} color={colors.text} />
          <Text style={styles.menuItemText}>{t.profile.choosePhoto}</Text>
        </Pressable>
        <Pressable style={styles.menuItem} onPress={adjustAvatar}>
          <Ionicons name="crop-outline" size={20} color={colors.text} />
          <Text style={styles.menuItemText}>{t.profile.adjustPhoto}</Text>
        </Pressable>
        <Pressable
          style={styles.menuItem}
          onPress={() => {
            setPhotoMenuOpen(false);
            setRemovePhotoConfirmOpen(true);
          }}
        >
          <Ionicons name="trash-outline" size={20} color={colors.red} />
          <Text style={[styles.menuItemText, { color: colors.red }]}>{t.profile.removePhoto}</Text>
        </Pressable>
      </Sheet>
      <ChoiceDialog
        visible={removePhotoConfirmOpen}
        title={t.profile.removePhoto}
        subtitle={t.profile.removePhotoConfirm}
        options={[
          { value: "cancel", label: t.common.cancel },
          { value: "remove", label: t.profile.removePhoto, primary: true },
        ]}
        onChoose={(v) => (v === "remove" ? handleRemoveAvatar() : setRemovePhotoConfirmOpen(false))}
        onDismiss={() => setRemovePhotoConfirmOpen(false)}
      />
      <AvatarCropper uri={cropSource?.uri ?? null} onCancel={() => setCropSource(null)} onConfirm={saveCroppedAvatar} />

      <Sheet visible={!!listMenuTarget} onClose={() => setListMenuTarget(null)}>
        {listMenuTarget &&
          (() => {
            const target = listMenuTarget;
            const items = listItems.filter((i) => i.list_id === target.id);
            const otherLists = lists.filter((l) => l.id !== target.id);
            if (items.length === 0) {
              return (
                <Pressable
                  style={styles.menuItem}
                  onPress={() => confirmDeleteEmptyList(target)}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.red} />
                  <Text style={[styles.menuItemText, { color: colors.red }]}>
                    {t.listDetail.deleteList}
                  </Text>
                </Pressable>
              );
            }
            return (
              <>
                <Text style={styles.menuSheetTitle}>
                  {t.listDetail.deleteNonEmptyTitle(target.name, items.length)}
                </Text>
                <Text style={styles.menuSheetSubtitle}>
                  {t.listDetail.deleteNonEmptyBody}
                </Text>
                {otherLists.length > 0 ? (
                  <>
                    <Text style={styles.menuSectionLabel}>
                      {t.listDetail.moveTo}
                    </Text>
                    {otherLists.map((l) => (
                      <Pressable
                        key={l.id}
                        style={styles.menuItem}
                        onPress={() => moveListAndDelete(target, l.id)}
                      >
                        <Ionicons
                          name="list-outline"
                          size={20}
                          color={colors.text}
                        />
                        <Text style={styles.menuItemText}>{l.name}</Text>
                      </Pressable>
                    ))}
                  </>
                ) : (
                  <Text style={styles.menuSheetSubtitle}>
                    {t.listDetail.noOtherLists}
                  </Text>
                )}
                <Pressable
                  style={styles.menuItem}
                  onPress={() => deleteListAnyway(target)}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.red} />
                  <Text style={[styles.menuItemText, { color: colors.red }]}>
                    {t.listDetail.deleteAnyway}
                  </Text>
                </Pressable>
              </>
            );
          })()}
      </Sheet>
    </View>
  );
}

type ProfileStyles = ReturnType<typeof createStyles>;

function SectionHeader({
  title,
  count,
  action,
  onViewAll,
  collapsed,
  onToggle,
  colors,
  styles,
}: {
  title: string;
  count?: number;
  // Escape hatch for the one section that needs its own control next to the
  // title/count (a custom list's "..." menu — see the lists section below);
  // every other section header is just a label + count.
  action?: ReactNode;
  // Opens this section's own scrollable grid (app/users/[id]/list.tsx, same
  // screen the other-profile viewer's "View all" already uses) — a nested
  // Pressable inside the header's own onToggle Pressable below, same pattern
  // already proven by the custom-list "..." menu button further down this
  // file (RN's responder system targets the innermost Pressable, it doesn't
  // bubble like a raw DOM click would, so this doesn't also fire onToggle).
  onViewAll?: () => void;
  // When set, the whole header becomes pressable and shows a chevron — every
  // one of Profile's horizontal rows (Favorites, Shows, Movies, Paused,
  // Dropped, ...) is collapsible now, not just custom lists.
  collapsed?: boolean;
  onToggle?: () => void;
  colors?: Colors;
  styles: ProfileStyles;
}) {
  const { t } = useLanguage();
  const content = (
    <>
      {onToggle && (
        <Ionicons name={collapsed ? "chevron-forward" : "chevron-down"} size={14} color={colors?.textFaint} />
      )}
      <Text style={styles.sectionTitle}>{title}</Text>
      {count !== undefined && count > 0 && (
        <View style={styles.sectionCountPill}>
          <Text style={styles.sectionCountText}>{count}</Text>
        </View>
      )}
      {onViewAll && count !== undefined && count > 0 && (
        <Pressable
          onPress={(e) => {
            // Without this, the tap can bubble up into the header's own
            // onPress (the collapse toggle) on web and collapse the section
            // right as it navigates.
            e.stopPropagation();
            onViewAll();
          }}
          hitSlop={8}
          style={styles.sectionHeaderAction}
        >
          <Text style={styles.sectionViewAllText}>{t.explore.viewAll}</Text>
        </Pressable>
      )}
      {action && <View style={styles.sectionHeaderAction}>{action}</View>}
    </>
  );

  if (!onToggle) return <View style={styles.sectionHeader}>{content}</View>;

  return (
    <Pressable style={styles.sectionHeader} onPress={onToggle}>
      {content}
    </Pressable>
  );
}

// Compact enough that show + movie stats fit on one horizontally-scrolling
// row instead of two full-width stacked cards — same information, a lot
// less vertical space.
function StatCard({
  icon,
  color,
  label,
  value,
  colors,
  styles,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  value: string;
  colors: Colors;
  styles: ProfileStyles;
  onPress?: () => void;
}) {
  const Wrapper = onPress ? Pressable : View;
  return (
    <Wrapper style={styles.statCard} onPress={onPress}>
      <View style={[styles.statCardIcon, { backgroundColor: `${color}22` }]}>
        <Ionicons name={icon} size={16} color={color} />
      </View>
      <Text style={styles.statCardLabel}>{label}</Text>
      <Text style={styles.statCardValue}>{value}</Text>
      {onPress && (
        <Ionicons
          name="chevron-forward"
          size={14}
          color={colors.textFaint}
          style={styles.statCardChevron}
        />
      )}
    </Wrapper>
  );
}

function createStyles(colors: Colors, isSmallScreen: boolean) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    headerGlow: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 160,
      pointerEvents: "none",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: isSmallScreen ? 10 : 14,
      padding: isSmallScreen ? 12 : 16,
      paddingTop: isSmallScreen ? 16 : 24,
    },
    headerInfo: { flex: 1 },
    avatarEditBadge: {
      position: "absolute",
      bottom: -2,
      right: -2,
      width: isSmallScreen ? 18 : 22,
      height: isSmallScreen ? 18 : 22,
      borderRadius: radius.pill,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.background,
    },
    username: {
      fontSize: isSmallScreen ? 17 : 20,
      fontWeight: "800",
      color: colors.text,
    },
    userEmail: {
      fontSize: isSmallScreen ? 12 : 13,
      color: colors.textMuted,
      marginTop: 2,
    },
    bellBtn: {
      width: isSmallScreen ? 32 : 36,
      height: isSmallScreen ? 32 : 36,
      alignItems: "center",
      justifyContent: "center",
    },
    bellBadge: {
      position: "absolute",
      top: 8,
      right: 8,
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.red,
    },
    adminBadge: {
      position: "absolute",
      top: -2,
      right: -2,
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.red,
      borderWidth: 1.5,
      borderColor: colors.surface,
    },
    adminCountPill: {
      backgroundColor: colors.red,
      borderRadius: radius.pill,
      paddingHorizontal: 7,
      paddingVertical: 2,
      marginRight: 4,
    },
    adminCountPillText: { color: "#ffffff", fontSize: 11, fontWeight: "800" },
    followRow: {
      flexDirection: "row",
      marginHorizontal: 16,
      marginTop: 4,
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    followStat: { flex: 1, alignItems: "center" },
    followStatBorder: { borderLeftWidth: 1, borderLeftColor: colors.border },
    followNumber: {
      fontSize: type.title,
      fontWeight: "800",
      color: colors.text,
    },
    followLabel: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 24,
      paddingBottom: 12,
    },
    sectionTitle: {
      fontSize: type.subtitle,
      fontWeight: "800",
      color: colors.text,
    },
    sectionCountPill: {
      backgroundColor: colors.pillBg,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    sectionCountText: {
      fontSize: type.micro,
      fontWeight: "800",
      color: colors.textMuted,
    },
    sectionHeaderAction: { marginLeft: "auto" },
    sectionViewAllText: { fontSize: 13, fontWeight: "700", color: colors.accent },
    recapBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 16,
      marginTop: 20,
      padding: 14,
      borderRadius: radius.lg,
      backgroundColor: colors.accent,
    },
    recapBannerIcon: {
      width: 36,
      height: 36,
      borderRadius: radius.pill,
      backgroundColor: "rgba(255,255,255,0.2)",
      alignItems: "center",
      justifyContent: "center",
    },
    recapBannerTitle: {
      color: colors.onAccent,
      fontWeight: "800",
      fontSize: 14,
    },
    recapBannerSubtitle: {
      color: colors.onAccent,
      opacity: 0.85,
      fontSize: 12,
      marginTop: 2,
    },
    streakBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 16,
      marginTop: 12,
      padding: 14,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    streakBannerIcon: {
      width: 36,
      height: 36,
      borderRadius: radius.pill,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    streakBannerTitle: { color: colors.text, fontWeight: "800", fontSize: 14 },
    streakBannerSubtitle: {
      color: colors.textMuted,
      fontSize: 12,
      marginTop: 2,
    },
    streakBannerAtRisk: {
      borderColor: colors.red,
      backgroundColor: `${colors.red}11`,
    },
    streakBannerIconAtRisk: { backgroundColor: `${colors.red}22` },
    streakBannerSubtitleAtRisk: { color: colors.red, fontWeight: "700" },
    badgeMiniRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
    badgeMiniIcon: {
      width: 20,
      height: 20,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeMiniCount: { fontSize: 11, fontWeight: "700", color: colors.textFaint, marginLeft: 4 },
    statsRow: { paddingHorizontal: 16, gap: 10 },
    statsRowFade: {
      position: "absolute",
      right: 0,
      top: 0,
      bottom: 0,
      width: 32,
    },
    statCard: {
      width: 140,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      padding: 12,
    },
    statCardChevron: { position: "absolute", top: 12, right: 12 },
    statCardIcon: {
      width: 26,
      height: 26,
      borderRadius: radius.pill,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    statCardLabel: { fontSize: 12, color: colors.textMuted, marginTop: 8 },
    statCardValue: {
      fontSize: type.title,
      fontWeight: "800",
      color: colors.text,
      marginTop: 2,
    },
    // A bordered, accent-tinted card wrapping every custom list together —
    // previously these were plain SectionHeader rows sandwiched between Movies
    // and Paused, indistinguishable from the built-in status sections and easy
    // to miss scrolling past. Grouping them in their own card (like the
    // recap/streak banners above) gives them a visual identity of their own.
    listsCard: {
      marginHorizontal: 16,
      marginTop: 24,
      marginBottom: 24,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: `${colors.accent}40`,
      backgroundColor: `${colors.accent}0d`,
      padding: 14,
      gap: 10,
    },
    listsCardHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    listsCardHeaderLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
    listsCardTitle: {
      fontSize: type.subtitle,
      fontWeight: "800",
      color: colors.text,
    },
    listsCardEmpty: { fontSize: 13, color: colors.textMuted, lineHeight: 19 },
    listsCardItem: { gap: 6 },
    listsCardItemHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
    listsCardItemName: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text,
      flexShrink: 1,
    },
    listsCardItemCount: {
      fontSize: 12,
      color: colors.textMuted,
      marginLeft: "auto",
    },
    listsCardViewAllText: { fontSize: 12, fontWeight: "700", color: colors.accent },
    // Nested inside listsCard's own 14px padding, unlike the page-level
    // showsRow (16px) every other section's horizontal row uses — stacking
    // both would double up the inset on a card that's already narrower than
    // the full-width sections above/below it.
    listsCardRow: { paddingBottom: 4 },
    menuItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
    },
    menuItemText: {
      fontSize: type.body,
      fontWeight: "600",
      color: colors.text,
    },
    menuSheetTitle: {
      fontSize: type.body,
      fontWeight: "800",
      color: colors.text,
      marginBottom: 4,
    },
    menuSheetSubtitle: {
      fontSize: type.bodySm,
      color: colors.textMuted,
      marginBottom: 8,
      lineHeight: 19,
    },
    menuSectionLabel: {
      fontSize: type.caption,
      fontWeight: "800",
      color: colors.textFaint,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginTop: 4,
      marginBottom: 2,
    },
    newListRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginHorizontal: 16,
      marginTop: 12,
    },
    newListInput: {
      flex: 1,
      backgroundColor: colors.backgroundAlt,
      borderRadius: radius.sm,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: colors.text,
      // 16px, not type.body's 14 — anything smaller makes iOS Safari
      // auto-zoom the whole page on focus (see the other TextInputs in the
      // app, which already use type.input for exactly this reason).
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
    modalSubmitBtn: {
      backgroundColor: colors.accent,
      borderRadius: radius.sm,
      padding: 14,
      alignItems: "center",
      marginTop: 4,
    },
    modalSubmitBtnText: {
      color: colors.onAccent,
      fontWeight: "700",
      fontSize: 15,
    },
    createList: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginHorizontal: 16,
      marginTop: 12,
      paddingVertical: 12,
    },
    createListText: { fontWeight: "700", fontSize: 14, color: colors.accent },
    showsRow: { paddingHorizontal: 16, paddingBottom: 24 },
    empty: { color: colors.textMuted },
    importRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    importRowTitle: { fontWeight: "700", fontSize: 14, color: colors.text },
    importRowSubtitle: { fontSize: 12, color: colors.textMuted, marginTop: 1 },
    importProgress: { marginHorizontal: 16, marginTop: 10 },
    importProgressText: { fontSize: 12, fontWeight: "700", color: colors.text },
    importProgressLabel: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    settingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    languageSwitch: {
      flexDirection: "row",
      backgroundColor: colors.pillBg,
      borderRadius: radius.sm,
      padding: 3,
      gap: 2,
    },
    signOut: { alignItems: "center", paddingVertical: 24 },
    signOutText: { color: colors.red, fontWeight: "600" },
  });
}
