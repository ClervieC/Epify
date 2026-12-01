import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, View, Text, TextInput, FlatList, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { fetchFollowingActivity, enrichActivityItemsChunked, ActivityItem } from "../../lib/activity";
import {
  fetchFollowingIdsCached,
  fetchSuggestedBuddies,
  fetchSuggestedMovieBuddies,
  SuggestedBuddy,
  followUser,
  unfollowUser,
} from "../../lib/follows";
import { fetchProfiles, searchProfiles, Profile } from "../../lib/profiles";
import { getCurrentUserId } from "../../lib/supabase";
import { posterUrl } from "../../lib/tmdb";
import { shortDate, localDateKey } from "../../lib/dates";
import { FEELING_EMOJIS } from "../../lib/feelings";
import { useColors, radius, type, Colors } from "../../lib/theme";
import { useLanguage, Translations } from "../../lib/i18n";
import { useScrollToTopOnTabPress } from "../../lib/useScrollToTopOnTabPress";
import { useActivityUnseen } from "../../context/ActivityContext";
import { useMountIn, useGrowIn } from "../../lib/animations";
import { Avatar } from "../../components/Avatar";
import { EmptyState } from "../../components/EmptyState";
import { SkeletonListRows } from "../../components/Skeleton";
import { UserRow } from "../../components/UserRow";
import { FollowButton } from "../../components/FollowButton";

function feelingEmoji(key: string | null): string | null {
  return FEELING_EMOJIS.find((f) => f.key === key)?.emoji ?? null;
}

// Small glyph badge on the avatar corner, one per activity kind — gives the
// feed visual rhythm to scan (comments vs. watches) instead of every row
// looking identical until you read the sentence.
type IoniconName = keyof typeof Ionicons.glyphMap;
function kindIcon(kind: ActivityItem["kind"]): IoniconName {
  switch (kind) {
    case "episode_watched":
    case "movie_watched":
      return "eye";
    default:
      return "chatbubble-ellipses";
  }
}

// One feed row for any ActivityItem kind — image/title/verb/meta vary by
// kind (see lib/activity.ts), but the avatar+username+timestamp shell and
// tap-to-open behavior are identical either way.
function ActivityRow({
  item,
  index,
  t,
  colors,
  styles,
}: {
  item: ActivityItem;
  index: number;
  t: Translations;
  colors: Colors;
  styles: Styles;
}) {
  const router = useRouter();
  const username = item.user?.username ?? "?";
  // Only the first screenful staggers — capped so a long feed doesn't leave
  // rows 30+ waiting on a multi-second delay chain before they ever appear.
  const mountIn = useMountIn(Math.min(index, 8) * 45);

  let image: string | null = null;
  let title = "";
  let verb = "";
  let rating: number | null = null;
  let feeling: string | null = null;
  let body: string | null = null;
  let onPress = () => {};
  // Set only for show-backed kinds (episode watched/commented, show
  // commented) — lets the title/cover jump straight to the show instead of
  // wherever the row itself points (an episode, for the watched/commented-
  // on-episode kinds). Movie kinds already point their whole row at the
  // movie itself, so there's no separate "show" destination to carve out.
  let showId: number | null = null;

  switch (item.kind) {
    case "episode_watched":
      image = item.showImage;
      title = item.showName;
      verb = t.activity.watchedEpisode(item.season, item.number);
      rating = item.rating;
      feeling = item.feeling;
      showId = item.showId;
      onPress = () => router.push({ pathname: "/episode/[id]", params: { id: String(item.episodeId), showId: String(item.showId) } });
      break;
    case "movie_watched":
      image = posterUrl(item.moviePosterPath, "w200");
      title = item.movieTitle;
      verb = t.activity.watchedMovie;
      rating = item.rating;
      feeling = item.feeling;
      onPress = () => item.movieTmdbId != null && router.push(`/movie/tmdb/${item.movieTmdbId}`);
      break;
    case "show_comment":
      image = item.showImage;
      title = item.showName;
      verb = t.activity.commentedOnShow;
      body = item.body;
      showId = item.showId;
      onPress = () => router.push(`/show/${item.showId}`);
      break;
    case "episode_comment":
      image = item.showImage;
      title = item.showName;
      verb = t.activity.commentedOnEpisode;
      body = item.body;
      showId = item.showId;
      onPress = () =>
        item.episodeId != null &&
        router.push({ pathname: "/episode/[id]", params: { id: String(item.episodeId), showId: String(item.showId) } });
      break;
    case "movie_comment":
      image = posterUrl(item.moviePosterPath, "w200");
      title = item.movieTitle;
      verb = t.activity.commentedOnMovie;
      body = item.body;
      onPress = () => router.push(`/movie/tmdb/${item.movieTmdbId}`);
      break;
  }

  function goToShow(e: { stopPropagation: () => void }) {
    e.stopPropagation();
    if (showId != null) router.push(`/show/${showId}`);
  }

  return (
    <Animated.View style={{ opacity: mountIn.opacity, transform: mountIn.transform }}>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={onPress}
      >
        {/* Its own Pressable + stopPropagation, same idea as the show
            thumbnail in components/EpisodeRow.tsx — the row's own tap opens
            the show/episode/movie, this one opens the person instead. */}
        <Pressable
          style={styles.avatarWrap}
          onPress={(e) => {
            e.stopPropagation();
            if (item.user) router.push({ pathname: "/users/[id]", params: { id: item.user.user_id } });
          }}
        >
          <Avatar name={username} imageUri={item.user?.avatar_url} size="sm" />
          <View style={[styles.kindBadge, { backgroundColor: rating != null || feeling ? colors.accent : colors.blue }]}>
            <Ionicons name={kindIcon(item.kind)} size={11} color={colors.onAccent} />
          </View>
        </Pressable>
        <View style={styles.rowContent}>
          <Text style={styles.rowText}>
            <Text
              style={styles.username}
              onPress={
                item.user
                  ? (e) => {
                      e.stopPropagation();
                      router.push({ pathname: "/users/[id]", params: { id: item.user!.user_id } });
                    }
                  : undefined
              }
            >
              {username}
            </Text>
            <Text style={styles.verb}> {verb} </Text>
            <Text style={styles.title} onPress={showId != null ? goToShow : undefined}>
              {title}
            </Text>
          </Text>
          {body && (
            <Text style={styles.body} numberOfLines={2}>
              {body}
            </Text>
          )}
          <View style={styles.metaRow}>
            {rating != null && (
              <View style={styles.metaChip}>
                <Text style={styles.metaChipText}>⭐ {rating}</Text>
              </View>
            )}
            {feeling && (
              <View style={styles.metaChip}>
                <Text style={styles.metaChipText}>{feelingEmoji(feeling)}</Text>
              </View>
            )}
            <Text style={styles.metaTime}>{shortDate(item.createdAt)}</Text>
          </View>
        </View>
        {showId != null ? (
          <Pressable onPress={goToShow}>
            {image ? (
              <Image source={{ uri: image }} style={styles.thumb} contentFit="cover" />
            ) : (
              <View style={[styles.thumb, styles.thumbPlaceholder]}>
                <Ionicons name="film-outline" size={18} color={colors.textFaint} />
              </View>
            )}
          </Pressable>
        ) : image ? (
          <Image source={{ uri: image }} style={styles.thumb} contentFit="cover" />
        ) : (
          <View style={[styles.thumb, styles.thumbPlaceholder]}>
            <Ionicons name="film-outline" size={18} color={colors.textFaint} />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

type EpisodeWatchedItem = Extract<ActivityItem, { kind: "episode_watched" }>;

// A group's own header row — mirrors ActivityRow's shell (avatar/username/
// verb/title/thumb) but the tap toggles an inline expanded list of the
// individual episodes instead of navigating anywhere, since there's no
// single episode/show pairing left to open once several are collapsed
// together. Manages its own expanded state locally (not lifted to
// ActivityScreen) — nothing else on screen needs to know or react to it.
function EpisodeGroupRow({
  items,
  bulk,
  index,
  t,
  colors,
  styles,
}: {
  items: EpisodeWatchedItem[];
  // Past BULK_MARK_HIDE_THRESHOLD, that many episodes in one day essentially
  // always means catching up a backlog (or a bulk "mark season watched"),
  // not really watching them one by one — so there's no useful per-episode
  // detail to expand into. The row just states the flat threshold ("25+")
  // instead of the real count and drops the chevron/expand entirely; tapping
  // it goes straight to the show, same as tapping its title/thumbnail would.
  bulk: boolean;
  index: number;
  t: Translations;
  colors: Colors;
  styles: Styles;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const mountIn = useMountIn(Math.min(index, 8) * 45);
  const first = items[0];
  const username = first.user?.username ?? "?";
  const sortedEpisodes = useMemo(
    () => [...items].sort((a, b) => a.season - b.season || a.number - b.number),
    [items],
  );

  function goToShow() {
    router.push(`/show/${first.showId}`);
  }

  function goToUser() {
    if (first.user) router.push({ pathname: "/users/[id]", params: { id: first.user.user_id } });
  }

  // The episodes open inside the card itself, one line each (like a show's
  // episodes on the room screen), instead of a loose list under it.
  return (
    <Animated.View style={[styles.groupCard, { opacity: mountIn.opacity, transform: mountIn.transform }]}>
      {/* Same header as a single-episode row (ActivityRow): avatar left,
          sentence, poster right — only the accordion below is specific.
          Siblings rather than nested Pressables (a button inside a button
          is invalid on web). */}
      <View style={styles.groupHeader}>
        <Pressable style={styles.avatarWrap} onPress={goToUser}>
          <Avatar name={username} imageUri={first.user?.avatar_url} size="sm" />
          <View style={[styles.kindBadge, { backgroundColor: colors.blue }]}>
            <Ionicons name="eye" size={11} color={colors.onAccent} />
          </View>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.rowContent, pressed && styles.rowPressed]}
          onPress={bulk ? goToShow : () => setExpanded((e) => !e)}
          accessibilityRole="button"
        >
          <Text style={styles.rowText}>
            <Text style={styles.username} onPress={goToUser}>
              {username}
            </Text>
            <Text style={styles.verb}>
              {" "}
              {bulk ? t.activity.watchedManyEpisodes(BULK_MARK_HIDE_THRESHOLD) : t.activity.watchedEpisodes(items.length)}{" "}
            </Text>
            <Text style={styles.title} onPress={goToShow}>
              {first.showName}
            </Text>
          </Text>
          <View style={styles.metaRow}>
            <Text style={styles.metaTime}>{shortDate(first.createdAt)}</Text>
          </View>
        </Pressable>
        {!bulk && (
          <Pressable style={styles.groupChevron} onPress={() => setExpanded((e) => !e)} accessibilityRole="button" hitSlop={8}>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={colors.textFaint} />
          </Pressable>
        )}
        <Pressable onPress={goToShow} accessibilityLabel={first.showName}>
          {first.showImage ? (
            <Image source={{ uri: first.showImage }} style={styles.thumb} contentFit="cover" />
          ) : (
            <View style={[styles.thumb, styles.thumbPlaceholder]}>
              <Ionicons name="film-outline" size={18} color={colors.textFaint} />
            </View>
          )}
        </Pressable>
      </View>
      {!bulk && expanded && (
        <View style={styles.groupChildren}>
          {sortedEpisodes.map((ep, i) => (
            <Pressable
              key={ep.id}
              style={({ pressed }) => [
                styles.groupChildRow,
                i === sortedEpisodes.length - 1 && { borderBottomWidth: 0 },
                pressed && styles.rowPressed,
              ]}
              onPress={() =>
                router.push({ pathname: "/episode/[id]", params: { id: String(ep.episodeId), showId: String(ep.showId) } })
              }
            >
              <Text style={styles.groupChildCode}>
                S{String(ep.season).padStart(2, "0")} · E{String(ep.number).padStart(2, "0")}
              </Text>
              <View style={styles.groupChildMeta}>
                {ep.rating != null && <Text style={styles.metaChipText}>⭐ {ep.rating}</Text>}
                {ep.feeling && <Text style={styles.metaChipText}>{feelingEmoji(ep.feeling)}</Text>}
                <Ionicons name="chevron-forward" size={14} color={colors.textFaint} />
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </Animated.View>
  );
}

type FeedRow =
  | { type: "item"; item: ActivityItem }
  | { type: "episodeGroup"; key: string; items: EpisodeWatchedItem[]; bulk: boolean };

// Collapses same-user/same-show/same-day "watched episode" activity into one
// row — without this, adding a show you'd already finished (or any binge
// session) flooded the feed with a run of near-identical lines. Grouped by
// calendar day rather than a tighter time window: a bulk "mark season
// watched" gives every row in that action the exact same timestamp anyway
// (see lib/userShows.ts), and a real multi-hour binge session should still
// read as one thing, not fragment back apart just because of the gaps
// between episodes. Only episode_watched groups — movies and comments stay
// as individual rows, since those don't tend to arrive in the same bursts.
// Above this threshold, that many episodes of one show in one day almost
// always means the person had already seen it before (a backlog catch-up
// or a bulk "mark season watched"), not real per-episode activity — the
// row still shows (see EpisodeGroupRow's `bulk` prop), just as a flat "25+"
// count with no episode-by-episode detail to expand into.
const BULK_MARK_HIDE_THRESHOLD = 25;

function groupActivityItems(items: ActivityItem[]): FeedRow[] {
  const groups = new Map<string, EpisodeWatchedItem[]>();
  for (const item of items) {
    if (item.kind !== "episode_watched") continue;
    const key = `${item.user?.user_id ?? "?"}__${item.showId}__${localDateKey(item.createdAt)}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }

  const rows: FeedRow[] = [];
  const consumed = new Set<string>();
  for (const item of items) {
    if (consumed.has(item.id)) continue;
    if (item.kind === "episode_watched") {
      const key = `${item.user?.user_id ?? "?"}__${item.showId}__${localDateKey(item.createdAt)}`;
      const group = groups.get(key)!;
      if (group.length > 1) {
        for (const g of group) consumed.add(g.id);
        rows.push({ type: "episodeGroup", key, items: group, bulk: group.length > BULK_MARK_HIDE_THRESHOLD });
        continue;
      }
    }
    rows.push({ type: "item", item });
  }
  return rows;
}

// Belt and braces on top of loadMore's in-flight guard: an item id is
// unique per underlying row (see fetchFollowingActivity), so never let the
// same one into the list twice, whatever order pages/chunks arrive in.
function appendNewItems(prev: ActivityItem[], chunk: ActivityItem[]): ActivityItem[] {
  const seen = new Set(prev.map((i) => i.id));
  return [...prev, ...chunk.filter((i) => !seen.has(i.id))];
}

type ActivityTab = "activity" | "suggested";
type SuggestedRow = {
  user_id: string;
  profile: Profile;
  showMatch: SuggestedBuddy | null;
  movieMatch: SuggestedBuddy | null;
};

export default function ActivityScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<ActivityTab>("activity");
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasFollows, setHasFollows] = useState(true);
  // null (not []) while unloaded so the tab shows a spinner instead of a
  // flash of "no matches" before the RPC round trip resolves.
  const [suggested, setSuggested] = useState<SuggestedRow[] | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [userSearchResults, setUserSearchResults] = useState<Profile[]>([]);
  const [userSearching, setUserSearching] = useState(false);
  const userSearchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Every row starts as "not following" — suggested_show_buddies() already
  // excludes people the caller follows (see supabase/schema.sql), so there's
  // no existing-follow state to prefetch, same assumption app/users/search.tsx
  // makes for its own results.
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t } = useLanguage();
  const underlineGrow = useGrowIn(tab);
  const feedRows = useMemo(() => groupActivityItems(items), [items]);
  const listRef = useRef<FlatList<FeedRow>>(null);
  const suggestedListRef = useRef<FlatList<SuggestedRow>>(null);
  const { markSeen } = useActivityUnseen();
  // Whether another (older) page exists beyond what's currently loaded, and
  // whether one is being fetched right now — the latter guards onEndReached
  // against firing several times over for the same page while its request
  // is still in flight (FlatList can call it repeatedly during a fast
  // scroll).
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // The actual in-flight guard for loadMore — `loadingMore` state alone let
  // duplicates through (found live: a followed user's whole season showing
  // every episode 2-3 times in their group row). Two onEndReached calls
  // before React re-rendered both saw loadingMore === false and fetched the
  // same page; and loadingMore flips back to false on a page's FIRST
  // enriched chunk, so a new loadMore could start while the rest of that
  // page was still arriving, with a cursor from the partial list. This ref
  // is set synchronously and only cleared once the whole page has landed.
  const loadingMoreRef = useRef(false);

  // Bumped on every load()/loadMore() — an enrich pass (see below) that's
  // still in flight when a newer one starts (fast re-focus, pull-to-refresh
  // mid-enrich) must not patch stale items over whatever the newer call
  // already painted.
  const loadVersionRef = useRef(0);

  const load = useCallback(async () => {
    const myVersion = ++loadVersionRef.current;
    setLoading(true);
    setItems([]);
    try {
      // Fast pass first — the 4 underlying queries plus a synchronous cache
      // peek for show names, no TVmaze/TMDB/profile round trips (see
      // fetchFollowingActivity's own comment).
      const page = await fetchFollowingActivity();
      if (loadVersionRef.current !== myVersion) return;
      setHasMore(page.hasMore);
      // fetchFollowingActivity() returns [] both when you follow nobody and
      // when everyone you follow simply has no activity yet — the empty
      // state should say something different for each (see below), so this
      // needs its own check rather than inferring it from items.length.

      // Marks seen using the timestamp of the item actually on screen (the
      // list is sorted newest-first), not ActivityContext's own `latestAt` —
      // that one is only refreshed by the Stack-level focus effect, which
      // doesn't fire on a plain tab switch to Activity, so it could still be
      // pointing at an older "latest" than what just loaded here.
      markSeen(page.items[0]?.createdAt);

      if (page.items.length === 0) {
        setLoading(false);
        return;
      }

      // Reveals items in small newest-first batches once each batch's show
      // name/profile/movie title has actually resolved, instead of painting
      // every row immediately with a raw "#12345" show id and a "?" avatar
      // (there's no local profile cache to peek, so literally every row
      // needed this) and patching them a moment later — that flash read as
      // broken, not "fast." The list only ever shows fully-resolved rows;
      // the spinner just stays up a beat longer for the first handful.
      let first = true;
      await enrichActivityItemsChunked(
        page.items,
        { showIds: page.pendingShowIds, movieCommentTmdbIds: page.pendingMovieCommentTmdbIds, userIds: page.pendingUserIds },
        (chunk) => {
          if (loadVersionRef.current !== myVersion) return;
          if (first) {
            setLoading(false);
            first = false;
          }
          setItems((prev) => appendNewItems(prev, chunk));
        }
      );
    } finally {
      if (loadVersionRef.current === myVersion) setLoading(false);
    }
  }, [markSeen]);

  // Deliberately not in the load()/useFocusEffect dependency chain — this
  // only ever fires from the user actually scrolling near the bottom, never
  // from a focus/refresh, so it reads its cursor off the current `items`
  // state directly rather than needing it threaded through as a parameter.
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || items.length === 0) return;
    loadingMoreRef.current = true;
    const myVersion = loadVersionRef.current;
    setLoadingMore(true);
    try {
      const cursor = items[items.length - 1].createdAt;
      const page = await fetchFollowingActivity(cursor);
      if (loadVersionRef.current !== myVersion) return;
      setHasMore(page.hasMore);

      if (page.items.length === 0) {
        setLoadingMore(false);
        return;
      }

      let first = true;
      await enrichActivityItemsChunked(
        page.items,
        { showIds: page.pendingShowIds, movieCommentTmdbIds: page.pendingMovieCommentTmdbIds, userIds: page.pendingUserIds },
        (chunk) => {
          if (loadVersionRef.current !== myVersion) return;
          if (first) {
            setLoadingMore(false);
            first = false;
          }
          setItems((prev) => appendNewItems(prev, chunk));
        }
      );
    } finally {
      loadingMoreRef.current = false;
      if (loadVersionRef.current === myVersion) setLoadingMore(false);
    }
  }, [hasMore, items]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      load();
      getCurrentUserId().then(async (myId) => {
        if (!active || !myId) return;
        const following = await fetchFollowingIdsCached(myId);
        if (active) {
          setHasFollows(following.length > 0);
          setFollowingIds(new Set(following));
        }
      });
      return () => {
        active = false;
      };
    }, [load])
  );

  // Lazy-loads on first visit to the tab, same reasoning as Movies' To
  // Watch/Upcoming tabs (see app/(tabs)/movies.tsx) — no reason to make
  // every Activity focus pay for the RPC + profile lookups when the user
  // might never open this tab at all.
  useEffect(() => {
    if (tab !== "suggested" || suggested !== null) return;
    let active = true;
    // Shows and movies are ranked independently (see fetchSuggestedBuddies/
    // fetchSuggestedMovieBuddies) and merged here by user_id, rather than
    // blended into one score server-side — someone can qualify on either
    // axis alone, and the two percentages stay visible as two separate
    // stats instead of hiding which kind of taste actually overlaps.
    Promise.all([fetchSuggestedBuddies(), fetchSuggestedMovieBuddies()])
      .then(async ([showBuddies, movieBuddies]) => {
        const showById = new Map(showBuddies.map((b) => [b.user_id, b]));
        const movieById = new Map(movieBuddies.map((b) => [b.user_id, b]));
        const userIds = [...new Set([...showById.keys(), ...movieById.keys()])];
        const profiles = await fetchProfiles(userIds);
        const profileById = new Map(profiles.map((p) => [p.user_id, p]));
        if (!active) return;
        const rows = userIds.flatMap((id) => {
          const profile = profileById.get(id);
          if (!profile) return [];
          return [{ user_id: id, profile, showMatch: showById.get(id) ?? null, movieMatch: movieById.get(id) ?? null }];
        });
        rows.sort(
          (a, b) =>
            Math.max(b.showMatch?.match_percent ?? 0, b.movieMatch?.match_percent ?? 0) -
            Math.max(a.showMatch?.match_percent ?? 0, a.movieMatch?.match_percent ?? 0)
        );
        setSuggested(rows);
      })
      .catch(() => active && setSuggested([]));
    return () => {
      active = false;
    };
  }, [tab, suggested]);

  useScrollToTopOnTabPress(() => {
    const ref = tab === "activity" ? listRef : suggestedListRef;
    ref.current?.scrollToOffset({ offset: 0, animated: true });
  });

  function onChangeUserQuery(text: string) {
    setUserQuery(text);
    clearTimeout(userSearchTimer.current);
    if (!text.trim()) {
      setUserSearching(false);
      setUserSearchResults([]);
      return;
    }
    setUserSearching(true);
    userSearchTimer.current = setTimeout(async () => {
      const data = await searchProfiles(text.trim());
      setUserSearchResults(data);
      setUserSearching(false);
    }, 300);
  }

  async function toggleFollow(userId: string) {
    const isFollowing = followingIds.has(userId);
    setBusyIds((prev) => new Set(prev).add(userId));
    try {
      if (isFollowing) {
        await unfollowUser(userId);
        setFollowingIds((prev) => {
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      } else {
        await followUser(userId);
        setFollowingIds((prev) => new Set(prev).add(userId));
      }
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  }

  return (
    <View style={styles.container}>
      <LinearGradient colors={[colors.headerGlow, "transparent"]} style={styles.headerGlow} />
      <View style={styles.headerBlock}>
        <View style={styles.headerTitleRow}>
          <Text style={styles.header}>{t.activity.title}</Text>
          <Pressable
            onPress={() => router.push("/rooms")}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.rooms.title}
          >
            <Ionicons name="people-circle-outline" size={28} color={colors.accent} />
          </Pressable>
        </View>
        {tab === "activity" && !loading && items.length > 0 && <Text style={styles.subtitle}>{t.activity.subtitle}</Text>}
        {tab === "suggested" && <Text style={styles.subtitle}>{t.activity.suggestedSubtitle}</Text>}
      </View>

      <View style={styles.tabsRow}>
        <Pressable style={styles.tabBtn} onPress={() => setTab("activity")}>
          <Text style={[styles.tabText, tab === "activity" && styles.tabTextActive]}>{t.activity.tabActivity}</Text>
          {tab === "activity" && <Animated.View style={[styles.tabUnderline, { transform: [{ scaleX: underlineGrow }] }]} />}
        </Pressable>
        <Pressable style={styles.tabBtn} onPress={() => setTab("suggested")}>
          <Text style={[styles.tabText, tab === "suggested" && styles.tabTextActive]}>{t.activity.tabSuggested}</Text>
          {tab === "suggested" && <Animated.View style={[styles.tabUnderline, { transform: [{ scaleX: underlineGrow }] }]} />}
        </Pressable>
      </View>

      {/* Lives here rather than on Profile (see its own comment there) —
          "what your friends are watching" and "what you watched this
          month" both read as activity/social content, and Month mode has
          no window of its own to gate this on (unlike Profile's Year
          "Wrapped" banner), so it's always shown. Activity-tab only, not
          Suggested — that tab is about finding people, not watch stats. */}
      {tab === "activity" && (
        <Pressable
          style={styles.recapBanner}
          onPress={() => router.push({ pathname: "/recap", params: { mode: "month", back: "social" } })}
        >
          <View style={styles.recapBannerIcon}>
            <Ionicons name="sparkles" size={20} color={colors.onAccent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.recapBannerTitle}>{t.profile.recapMonthlyTitle}</Text>
            <Text style={styles.recapBannerSubtitle}>{t.profile.recapMonthlySubtitle}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onAccent} />
        </Pressable>
      )}

      {tab === "activity" ? (
        loading ? (
          <SkeletonListRows count={7} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="pulse-outline"
            title={hasFollows ? t.activity.empty : t.activity.emptyNoFollows}
          />
        ) : (
          <FlatList
            ref={listRef}
            data={feedRows}
            keyExtractor={(row) => (row.type === "item" ? row.item.id : row.key)}
            renderItem={({ item: row, index }) =>
              row.type === "item" ? (
                <ActivityRow item={row.item} index={index} t={t} colors={colors} styles={styles} />
              ) : (
                <EpisodeGroupRow items={row.items} bulk={row.bulk} index={index} t={t} colors={colors} styles={styles} />
              )
            }
            ItemSeparatorComponent={() => <View style={styles.separator} />}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              loadingMore ? <ActivityIndicator color={colors.black} style={styles.loadMoreSpinner} /> : null
            }
          />
        )
      ) : (
        <>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={18} color={colors.textFaint} />
            <TextInput
              style={styles.searchInput}
              placeholder={t.social.searchPlaceholder}
              placeholderTextColor={colors.textFaint}
              autoCapitalize="none"
              value={userQuery}
              onChangeText={onChangeUserQuery}
            />
            {!!userQuery.trim() && (
              <Pressable
                onPress={() => onChangeUserQuery("")}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons name="close-circle" size={18} color={colors.textFaint} />
              </Pressable>
            )}
          </View>

          {userQuery.trim() ? (
            userSearching && userSearchResults.length === 0 ? (
              <SkeletonListRows count={5} />
            ) : (
              <FlatList
                data={userSearchResults}
                keyExtractor={(item) => item.user_id}
                renderItem={({ item }) => (
                  <UserRow
                    username={item.username}
                    imageUri={item.avatar_url}
                    onPress={() => router.push({ pathname: "/users/[id]", params: { id: item.user_id } })}
                    trailing={
                      <FollowButton
                        following={followingIds.has(item.user_id)}
                        loading={busyIds.has(item.user_id)}
                        onPress={() => toggleFollow(item.user_id)}
                      />
                    }
                  />
                )}
                ListEmptyComponent={
                  <EmptyState icon="people-outline" title={t.social.noUsersFound(userQuery.trim())} />
                }
                contentContainerStyle={styles.suggestedList}
                showsVerticalScrollIndicator={false}
              />
            )
          ) : suggested === null ? (
            <SkeletonListRows count={6} />
          ) : suggested.length === 0 ? (
            <EmptyState icon="people-outline" title={t.activity.suggestedEmpty} />
          ) : (
            <FlatList
              ref={suggestedListRef}
              data={suggested}
              keyExtractor={(item) => item.user_id}
              renderItem={({ item }) => (
                <UserRow
                  username={item.profile.username}
                  imageUri={item.profile.avatar_url}
                  subtitleLines={[
                    ...(item.showMatch ? [t.activity.sharedShows(item.showMatch.shared_count, item.showMatch.match_percent)] : []),
                    ...(item.movieMatch
                      ? [t.activity.sharedMovies(item.movieMatch.shared_count, item.movieMatch.match_percent)]
                      : []),
                  ]}
                  onPress={() => router.push({ pathname: "/users/[id]", params: { id: item.user_id } })}
                  trailing={
                    <FollowButton
                      following={followingIds.has(item.user_id)}
                      loading={busyIds.has(item.user_id)}
                      onPress={() => toggleFollow(item.user_id)}
                    />
                  }
                />
              )}
              contentContainerStyle={styles.suggestedList}
              showsVerticalScrollIndicator={false}
            />
          )}
        </>
      )}

      {tab === "activity" && !hasFollows && !loading && (
        <Pressable style={styles.findPeopleBtn} onPress={() => router.push("/users/search")}>
          <Text style={styles.findPeopleBtnText}>{t.activity.findPeople}</Text>
        </Pressable>
      )}
    </View>
  );
}

type Styles = ReturnType<typeof createStyles>;

function createStyles(colors: Colors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    headerGlow: { position: "absolute", top: 0, left: 0, right: 0, height: 140, pointerEvents: "none" },
    headerBlock: { padding: 16, paddingBottom: 12 },
    headerTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    header: { fontSize: type.title, fontWeight: "800", color: colors.text },
    subtitle: { fontSize: type.bodySm, color: colors.textMuted, marginTop: 2 },
    tabsRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      marginTop: 4,
    },
    tabBtn: { flex: 1, alignItems: "center", paddingVertical: 12 },
    tabText: { fontWeight: "800", fontSize: 13, color: colors.textFaint, letterSpacing: 0.4 },
    tabTextActive: { color: colors.accent },
    tabUnderline: { height: 2, backgroundColor: colors.accent, width: "60%", marginTop: 6 },
    // Mirrors app/(tabs)/profile.tsx's own recapBanner styles exactly — same
    // banner, just relocated (see its own comment above for why).
    recapBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: 16,
      marginTop: 14,
      marginBottom: 14,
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
    recapBannerTitle: { color: colors.onAccent, fontWeight: "800", fontSize: 14 },
    recapBannerSubtitle: { color: colors.onAccent, opacity: 0.85, fontSize: 12, marginTop: 2 },
    searchBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 4,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.sm,
    },
    searchInput: { flex: 1, fontSize: type.input, color: colors.text },
    list: { paddingHorizontal: 16, paddingBottom: 32 },
    // No horizontal padding here — unlike ActivityRow, UserRow already pads
    // itself horizontally (see components/UserRow.tsx), same as how
    // app/users/search.tsx lists its own results.
    suggestedList: { paddingBottom: 32 },
    separator: { height: 10 },
    loadMoreSpinner: { marginTop: 16, marginBottom: 8 },
    row: {
      flexDirection: "row",
      gap: 12,
      alignItems: "flex-start",
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
    },
    rowPressed: { opacity: 0.7 },
    avatarWrap: { position: "relative" },
    kindBadge: {
      position: "absolute",
      bottom: -2,
      right: -2,
      width: 18,
      height: 18,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.surface,
    },
    rowContent: { flex: 1, gap: 2 },
    rowText: { fontSize: type.bodySm, lineHeight: 19 },
    username: { fontWeight: "800", color: colors.text },
    verb: { color: colors.textMuted },
    title: { fontWeight: "700", color: colors.text },
    body: {
      fontSize: type.caption,
      color: colors.textMuted,
      marginTop: 2,
      backgroundColor: colors.backgroundAlt,
      borderRadius: radius.sm,
      padding: 8,
    },
    metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
    metaChip: {
      backgroundColor: colors.accentSoft,
      borderRadius: radius.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    metaChipText: { fontSize: type.caption, color: colors.accentDark, fontWeight: "700" },
    metaTime: { fontSize: type.micro, color: colors.textFaint, marginLeft: "auto" },
    thumb: {
      width: 46,
      height: 66,
      borderRadius: radius.sm,
      backgroundColor: colors.backgroundAlt,
    },
    thumbPlaceholder: { alignItems: "center", justifyContent: "center" },
    groupCard: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
    },
    groupHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 12 },
    groupChevron: { alignSelf: "center" },
    groupChildren: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: 12 },
    groupChildRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 10,
      paddingLeft: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    groupChildCode: { fontSize: type.bodySm, fontWeight: "800", color: colors.accent },
    groupChildMeta: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" },
    findPeopleBtn: {
      alignSelf: "center",
      backgroundColor: colors.accent,
      borderRadius: radius.pill,
      paddingVertical: 10,
      paddingHorizontal: 20,
      marginBottom: 24,
    },
    findPeopleBtnText: { color: colors.onAccent, fontWeight: "700" },
  });
}
