import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View, Text, TextInput, ScrollView, Pressable, Animated, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors, radius, type, dropShadow, hueForTitle, Colors } from "../../lib/theme";
import { useLanguage } from "../../lib/i18n";
import { useGrowIn } from "../../lib/animations";
import {
  fetchRoom,
  inviteToRoom,
  leaveRoom,
  deleteRoom,
  updateRoom,
  removeMember,
  fetchGroupedRoomWatchLog,
  fetchRoomShowsProgress,
  fetchRoomWatchlist,
  removeFromRoomWatchlist,
  unmarkWatchGroupForRoom,
  unmarkEpisodeFromRoom,
  RoomWithMembers,
  RoomWatchGroup,
  RoomWatchLogEntry,
  RoomWatchlistEntry,
  LinkedShowProgress,
  RoomExpiry,
} from "../../lib/rooms";
import { posterUrl } from "../../lib/tmdb";
import { getShowEpisodes, TVMazeEpisode } from "../../lib/tvmaze";
import { fetchWatchedEpisodes, setEpisodeWatched, markEpisodeWatchedForRoom, incrementRewatch, WatchedEpisode } from "../../lib/userShows";
import { RoomShareToast, useRoomShareToast } from "../../components/RoomShareToast";
import { setMovieWatched, markMovieWatchedForRoom } from "../../lib/userMovies";
import { getMovieDetails } from "../../lib/tmdb";
import { WatchedCheck } from "../../components/WatchedCheck";
import { getCachedEpisodes, getCachedWatchedEpisodes } from "../../lib/showDataCache";
import { searchProfiles, Profile } from "../../lib/profiles";
import { getCurrentUserId, supabase } from "../../lib/supabase";
import { UserRow } from "../../components/UserRow";
import { Avatar } from "../../components/Avatar";
import { AvatarStack } from "../../components/AvatarStack";
import { Pill } from "../../components/Pill";
import { RoomBadge } from "../../components/RoomBadge";
import { RoomFormFields, ExpiryChoice, LinkedShowChoice } from "../../components/RoomFormFields";
import { AddWatchTogetherSheet } from "../../components/AddWatchTogetherSheet";
import { AddToWatchlistSheet } from "../../components/AddToWatchlistSheet";
import { ReportModal } from "../../components/ReportModal";
import { Sheet } from "../../components/Sheet";
import { ChoiceDialog } from "../../components/ChoiceDialog";
import { SkeletonRoomDetail } from "../../components/Skeleton";
import { useGoBack } from "../../lib/useGoBack";

type RoomTab = "toWatch" | "watched" | "members";

// Same window as mark_episodes_watched_for_room in supabase/schema.sql (and
// AddWatchTogetherSheet): seen more recently than this is the same viewing.
const SAME_VIEWING_MS = 12 * 60 * 60 * 1000;

// TVmaze's "medium" poster is ~210px wide — fine in a list row, blurry
// stretched across the hero. Same image at full size (the show page's own
// hero uses `image.original`).
function heroSizedImage(url: string | null): string | null {
  if (!url) return null;
  return url.replace("/medium_portrait/", "/original_untouched/");
}

export default function RoomDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack("/rooms");
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t, language } = useLanguage();
  const [room, setRoom] = useState<RoomWithMembers | null>(null);
  const [watchLog, setWatchLog] = useState<RoomWatchGroup[]>([]);
  const [watchlist, setWatchlist] = useState<RoomWatchlistEntry[]>([]);
  const [addToWatchlistOpen, setAddToWatchlistOpen] = useState(false);
  const [showsProgress, setShowsProgress] = useState<LinkedShowProgress[]>([]);
  const [reporting, setReporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<RoomTab>("toWatch");
  const underlineGrow = useGrowIn(tab);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteResults, setInviteResults] = useState<Profile[]>([]);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ user_id: string; username: string } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmoji, setEditEmoji] = useState<string | null>(null);
  const [editExpiryChoice, setEditExpiryChoice] = useState<ExpiryChoice>("none");
  const [editDays, setEditDays] = useState("");
  const [editShowQuery, setEditShowQuery] = useState("");
  const [editSelectedShow, setEditSelectedShow] = useState<LinkedShowChoice | null>(null);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // Movies have no sub-items to expand into (no "episodes"), so they keep
  // the simple whole-group undo. Shows expand inline into their individual
  // episodes instead (expandedGroups), like a season on the show page —
  // unwatchTarget is only ever a movie group; see unwatchEntryTarget for a
  // show's per-episode undo.
  const [unwatchTarget, setUnwatchTarget] = useState<RoomWatchGroup | null>(null);
  const [unwatchEntryTarget, setUnwatchEntryTarget] = useState<RoomWatchLogEntry | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [inviteOpen, setInviteOpen] = useState(false);
  // The viewer's next aired-but-unwatched episode for each show on the
  // room's screen (null = caught up), so it can be marked watched together
  // right here instead of going through the "Watched together" sheet.
  const [nextByShow, setNextByShow] = useState<Map<number, TVMazeEpisode | null>>(new Map());
  const [markingEpisodeId, setMarkingEpisodeId] = useState<number | null>(null);
  const [markingMovieEntryId, setMarkingMovieEntryId] = useState<string | null>(null);
  const [nextVersion, setNextVersion] = useState(0);
  const roomShareToast = useRoomShareToast();

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getCurrentUserId().then((uid) => active && setMyUserId(uid ?? null));
      fetchRoom(id).then((data) => {
        if (!active) return;
        setRoom(data);
        if (data) fetchRoomShowsProgress(data).then((p) => active && setShowsProgress(p));
      });
      fetchGroupedRoomWatchLog(id).then((data) => active && setWatchLog(data));
      fetchRoomWatchlist(id).then((data) => active && setWatchlist(data));
      return () => {
        active = false;
      };
    }, [id])
  );

  function refreshWatchlist() {
    fetchRoomWatchlist(id).then(setWatchlist);
  }

  // Live updates from the other members: something added to / removed from
  // "Want to watch together", something marked watched for the room, or
  // someone joining/leaving shows up without reopening the room. The three
  // tables are in the supabase_realtime publication (supabase/schema.sql).
  // A DELETE arrives with only its primary key and can't be filtered by
  // room server-side, so it's matched against what's on screen (refs, so
  // the subscription doesn't restart on every list change).
  const watchlistRef = useRef(watchlist);
  watchlistRef.current = watchlist;
  const watchLogRef = useRef(watchLog);
  watchLogRef.current = watchLog;
  const roomRef = useRef(room);
  roomRef.current = room;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending = { watchlist: false, log: false, members: false };
    // Coalesces a burst (a whole season shared at once = one row each).
    function schedule(part: keyof typeof pending) {
      pending[part] = true;
      if (timer) return;
      timer = setTimeout(async () => {
        timer = null;
        const todo = pending;
        pending = { watchlist: false, log: false, members: false };
        if (todo.watchlist) fetchRoomWatchlist(id).then(setWatchlist).catch(() => {});
        let fresh = roomRef.current;
        if (todo.members) {
          fresh = await fetchRoom(id).catch(() => fresh);
          setRoom(fresh);
        }
        if (todo.log) fetchGroupedRoomWatchLog(id).then(setWatchLog).catch(() => {});
        if ((todo.log || todo.members) && fresh) fetchRoomShowsProgress(fresh).then(setShowsProgress).catch(() => {});
      }, 400);
    }
    type Payload = { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> };
    const filter = `room_id=eq.${id}`;
    const channel = supabase
      .channel(`room:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "room_watchlist", filter }, (p: Payload) => {
        if (p.eventType === "DELETE" && !watchlistRef.current.some((e) => e.id === p.old?.id)) return;
        schedule("watchlist");
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "room_watch_log", filter }, (p: Payload) => {
        if (p.eventType === "DELETE" && !watchLogRef.current.some((g) => g.entries.some((e) => e.id === p.old?.id))) return;
        schedule("log");
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "room_members", filter }, (p: Payload) => {
        // room_members' primary key is (room_id, user_id), so even a
        // DELETE says which room it was.
        if ((p.new?.room_id ?? p.old?.room_id) !== id) return;
        schedule("members");
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [id]);

  async function handleRemoveFromWatchlist(entryId: string) {
    setWatchlist((prev) => prev.filter((e) => e.id !== entryId));
    await removeFromRoomWatchlist(entryId).catch(() => refreshWatchlist());
  }

  async function handleUnwatchGroup() {
    if (!unwatchTarget) return;
    const target = unwatchTarget;
    setUnwatchTarget(null);
    setWatchLog((prev) => prev.filter((g) => g.key !== target.key));
    await unmarkWatchGroupForRoom(id, target).catch(() => fetchGroupedRoomWatchLog(id).then(setWatchLog));
    // Progress shown in "Currently watching" reads from watched_episodes
    // too — stale otherwise if the undone show is one of the ones listed.
    if (room) fetchRoomShowsProgress(room).then(setShowsProgress);
  }

  async function handleUnwatchEntry() {
    if (!unwatchEntryTarget) return;
    const entry = unwatchEntryTarget;
    setUnwatchEntryTarget(null);
    setWatchLog((prev) =>
      prev
        .map((g) => (g.key === `show:${entry.tvmaze_show_id}` ? { ...g, entries: g.entries.filter((e) => e.id !== entry.id), episodeCount: g.episodeCount - 1 } : g))
        .filter((g) => g.episodeCount > 0)
    );
    await unmarkEpisodeFromRoom(id, entry.tvmaze_episode_id!).catch(() => fetchGroupedRoomWatchLog(id).then(setWatchLog));
    if (room) fetchRoomShowsProgress(room).then(setShowsProgress);
  }

  function onInviteQueryChange(text: string) {
    setInviteQuery(text);
    if (!text.trim()) {
      setInviteResults([]);
      return;
    }
    searchProfiles(text.trim()).then((results) => {
      const memberIds = new Set((room?.members ?? []).map((m) => m.user_id));
      setInviteResults(results.filter((p) => !memberIds.has(p.user_id)));
    });
  }

  async function handleInvite(profile: Profile) {
    await inviteToRoom(id, profile.user_id);
    setInviteQuery("");
    setInviteResults([]);
    const fresh = await fetchRoom(id);
    setRoom(fresh);
  }

  async function handleLeave() {
    setLeaveConfirm(false);
    await leaveRoom(id);
    router.replace("/rooms");
  }

  async function handleDelete() {
    setDeleteConfirm(false);
    await deleteRoom(id);
    router.replace("/rooms");
  }

  function openEdit() {
    if (!room) return;
    setEditName(room.name);
    setEditEmoji(room.emoji);
    setEditExpiryChoice(room.expires_at ? "days" : "none");
    setEditDays(
      room.expires_at ? String(Math.max(1, Math.ceil((new Date(room.expires_at).getTime() - Date.now()) / 86400000))) : "",
    );
    const linked = showsProgress.find((p) => p.show.id === room.linked_tvmaze_show_id);
    setEditSelectedShow(linked ? { id: linked.show.id, name: linked.show.name, imageUrl: linked.show.imageUrl } : null);
    setEditShowQuery(linked?.show.name ?? "");
    setEditOpen(true);
  }

  const canSaveEdit = editName.trim().length > 0 && (editExpiryChoice !== "days" || /^\d+$/.test(editDays.trim()));

  async function handleSaveEdit() {
    if (!canSaveEdit) return;
    setSaving(true);
    try {
      const expiry: RoomExpiry = editExpiryChoice === "days" ? { kind: "days", days: Number(editDays.trim()) } : { kind: "none" };
      await updateRoom(id, editName.trim(), expiry, editEmoji, editSelectedShow?.id ?? null);
      setEditOpen(false);
      const fresh = await fetchRoom(id);
      setRoom(fresh);
      if (fresh) fetchRoomShowsProgress(fresh).then(setShowsProgress);
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveMember() {
    if (!removeTarget) return;
    const target = removeTarget;
    setRemoveTarget(null);
    await removeMember(id, target.user_id);
    const fresh = await fetchRoom(id);
    setRoom(fresh);
    // Otherwise "Currently watching" kept showing the removed member's
    // progress row — it's derived from room.members at the time it was
    // fetched, not live, same as handleSaveEdit already has to re-fetch it.
    if (fresh) fetchRoomShowsProgress(fresh).then(setShowsProgress);
  }

  // After AddWatchTogetherSheet marks something watched for the room — room
  // membership itself didn't change, just what's been watched together, so
  // only the log (and the linked show's progress, if this touched it) need
  // a fresh fetch, not the room/members.
  function refreshAfterAdd() {
    fetchGroupedRoomWatchLog(id).then(setWatchLog);
    if (room) fetchRoomShowsProgress(room).then(setShowsProgress);
  }

  const roomShowIds = useMemo(() => {
    const ids = new Set<number>();
    for (const p of showsProgress) if (!p.finished) ids.add(p.show.id);
    for (const e of watchlist) if (e.content_type === "show" && e.tvmaze_show_id != null) ids.add(e.tvmaze_show_id);
    return [...ids].sort((a, b) => a - b);
  }, [showsProgress, watchlist]);
  const roomShowIdsKey = roomShowIds.join(",");
  // Last episode the room watched together, per show — what "Next" is
  // counted from, so it's the group's next episode rather than whatever the
  // viewer alone happens to be up to.
  const lastTogetherByShow = useMemo(() => {
    const map = new Map<number, { season: number; number: number }>();
    for (const g of watchLog) {
      if (g.kind !== "show" || g.tvmazeShowId == null) continue;
      for (const e of g.entries) {
        if (e.season == null || e.number == null) continue;
        const cur = map.get(g.tvmazeShowId);
        if (!cur || e.season > cur.season || (e.season === cur.season && e.number > cur.number)) {
          map.set(g.tvmazeShowId, { season: e.season, number: e.number });
        }
      }
    }
    return map;
  }, [watchLog]);
  const lastTogetherKey = [...lastTogetherByShow].map(([k, v]) => `${k}:${v.season}.${v.number}`).join(",");
  const myWatchedByEpisode = useRef(new Map<number, WatchedEpisode>());

  useEffect(() => {
    if (roomShowIds.length === 0) return;
    let active = true;
    // Episodes and the viewer's own watched list both come from the shared
    // caches the show page already fills (lib/showDataCache.ts).
    Promise.all(
      roomShowIds.map(async (showId) => {
        const [episodes, watched] = await Promise.all([
          getCachedEpisodes(showId, () => getShowEpisodes(showId)),
          getCachedWatchedEpisodes(showId, () => fetchWatchedEpisodes(showId)),
        ]);
        for (const w of watched) myWatchedByEpisode.current.set(w.tvmaze_episode_id, w);
        const now = Date.now();
        const aired = episodes
          .filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= now)
          .sort((a, b) => a.season - b.season || a.number - b.number);
        const last = lastTogetherByShow.get(showId);
        let next: TVMazeEpisode | null;
        if (last) {
          // The episode right after the last one watched together.
          next = aired.find((e) => e.season > last.season || (e.season === last.season && e.number > last.number)) ?? null;
        } else {
          // Nothing watched together yet: the viewer's own next episode is
          // the best guess for where the group starts.
          const seen = new Set(watched.map((w) => w.tvmaze_episode_id));
          next = aired.find((e) => !seen.has(e.id)) ?? null;
        }
        return [showId, next] as const;
      }),
    )
      .then((entries) => active && setNextByShow(new Map(entries)))
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomShowIdsKey, lastTogetherKey, nextVersion]);

  // Marks it watched for the viewer (like the show page does) and for every
  // other member of this room (like AddWatchTogetherSheet does).
  async function handleMarkNext(showId: number, ep: TVMazeEpisode) {
    if (markingEpisodeId || !room) return;
    setMarkingEpisodeId(ep.id);
    try {
      // The group's next episode can be one the viewer already saw alone —
      // then it's a rewatch for them, same rule as AddWatchTogetherSheet.
      const mine = myWatchedByEpisode.current.get(ep.id);
      if (mine?.watched && Date.now() - new Date(mine.watched_at).getTime() > SAME_VIEWING_MS) {
        await incrementRewatch(ep.id, mine.times_watched);
      } else if (!mine?.watched) {
        await setEpisodeWatched({
          tvmaze_show_id: showId,
          tvmaze_episode_id: ep.id,
          season: ep.season,
          number: ep.number,
          watched: true,
        });
      }
      const others = room.members.filter((m) => m.status === "accepted" && m.user_id !== myUserId).map((m) => m.user_id);
      if (others.length > 0) await markEpisodeWatchedForRoom([id], others, showId, ep.id, ep.season, ep.number);
      roomShareToast.show([room.name]);
      refreshAfterAdd();
      setNextVersion((v) => v + 1);
    } finally {
      setMarkingEpisodeId(null);
    }
  }

  // A movie on "Want to watch together" marked watched right from its row —
  // same two writes as AddWatchTogetherSheet's addMovie. room_watchlist
  // doesn't store the year that user_movies is keyed on, so it comes from
  // TMDB (cached).
  async function handleMarkMovie(entry: RoomWatchlistEntry) {
    if (markingMovieEntryId || !room || entry.tmdb_id == null) return;
    setMarkingMovieEntryId(entry.id);
    try {
      const details = await getMovieDetails(entry.tmdb_id).catch(() => null);
      const year = details?.release_date ? Number(details.release_date.slice(0, 4)) : null;
      const posterPath = details?.poster_path ?? entry.image_url;
      await setMovieWatched(entry.title, year, true, entry.tmdb_id, posterPath);
      const others = room.members.filter((m) => m.status === "accepted" && m.user_id !== myUserId).map((m) => m.user_id);
      if (others.length > 0) await markMovieWatchedForRoom([id], others, entry.tmdb_id, entry.title, year, posterPath);
      roomShareToast.show([room.name]);
      refreshAfterAdd();
    } finally {
      setMarkingMovieEntryId(null);
    }
  }

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (!room) {
    return (
      <View style={styles.container}>
        <SkeletonRoomDetail />
        <Pressable
          style={[styles.loadingBackBtn, { top: 16 + insets.top }]}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
      </View>
    );
  }

  const isOwner = myUserId === room.owner_id;
  const accepted = room.members.filter((m) => m.status === "accepted");
  const pending = room.members.filter((m) => m.status === "invited");
  const expired = !!room.expires_at && new Date(room.expires_at).getTime() <= Date.now();
  const expiryText = room.expires_at
    ? expired
      ? t.rooms.expired
      : t.rooms.expiresIn(
          new Date(room.expires_at).toLocaleDateString(language === "fr" ? "fr-FR" : "en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          }),
        )
    : null;

  const heroHue = colors[hueForTitle(room.name)];

  // Finished shows (everyone has seen every aired episode) drop out — they
  // already live on in "Watched" below.
  const inProgress = showsProgress.filter((p) => !p.finished);

  // Anything the room has started watching together is no longer "to watch"
  // — it's in "Currently watching"/"Watched" now. Filtered here rather than
  // deleted from room_watchlist, so an undo of the share brings the entry
  // straight back.
  const watchedKeys = new Set(watchLog.map((g) => g.key));
  const toWatch = watchlist.filter((e) =>
    e.content_type === "show" ? !watchedKeys.has(`show:${e.tvmaze_show_id}`) : !watchedKeys.has(`movie:${e.tmdb_id}`),
  );

  // The room has no picture of its own — its hero borrows the show it's on
  // right now (the linked one first), like the show page's own backdrop.
  // Falls back to the room's color when nothing has been watched yet.
  const linkedProgress = showsProgress.find((p) => p.show.id === room.linked_tvmaze_show_id && !p.finished);
  const heroImage = heroSizedImage(
    linkedProgress?.show.imageUrl ??
      inProgress[0]?.show.imageUrl ??
      watchLog.find((g) => g.kind === "show" && g.imageUrl)?.imageUrl ??
      toWatch.find((e) => e.content_type === "show" && e.image_url)?.image_url ??
      null,
  );

  const membersById = new Map(room.members.map((m) => [m.user_id, m.profile]));
  const watchlistShowIds = new Set(watchlist.filter((e) => e.tvmaze_show_id != null).map((e) => e.tvmaze_show_id!));
  const watchlistMovieIds = new Set(watchlist.filter((e) => e.tmdb_id != null).map((e) => e.tmdb_id!));

  // Same card as every other list row in the app (components/EpisodeRow.tsx):
  // surface background, poster flush left at full height, text, one action
  // on the right.
  function renderMediaRow({
    key,
    image,
    title,
    kind,
    subtitle,
    onPress,
    onPosterPress,
    trailing,
    showId,
    children,
  }: {
    key: string;
    image: string | null;
    title: string;
    kind: "show" | "movie";
    subtitle?: ReactNode;
    onPress: () => void;
    onPosterPress?: () => void;
    trailing?: ReactNode;
    // Set for a show row that should offer its next episode below.
    showId?: number;
    children?: ReactNode;
  }) {
    const next = showId != null ? nextByShow.get(showId) : undefined;
    return (
      <View key={key} style={styles.mediaCard}>
        {/* Siblings rather than nested Pressables — a button inside a
            button is invalid on web. */}
        <View style={styles.mediaRow}>
          <Pressable style={styles.mediaThumbWrap} onPress={onPosterPress ?? onPress} accessibilityLabel={title}>
            {image ? (
              <Image source={{ uri: image }} style={styles.mediaThumb} contentFit="cover" />
            ) : (
              <View style={[styles.mediaThumb, styles.thumbPlaceholder]}>
                <Ionicons name={kind === "show" ? "tv-outline" : "film-outline"} size={20} color={colors.textFaint} />
              </View>
            )}
          </Pressable>
          <Pressable style={styles.mediaInfo} onPress={onPress} accessibilityRole="button" accessibilityLabel={title}>
            <Text style={styles.mediaTitle} numberOfLines={1}>
              {title}
            </Text>
            <Text style={styles.mediaKind}>{kind === "show" ? t.rooms.kindShow : t.rooms.kindMovie}</Text>
            {subtitle}
          </Pressable>
          {trailing && <View style={styles.mediaTrailing}>{trailing}</View>}
        </View>
        {next && showId != null && (
          <View style={styles.nextStrip}>
            <Pressable
              style={styles.nextInfo}
              onPress={() =>
                router.push({ pathname: "/episode/[id]", params: { id: String(next.id), showId: String(showId) } })
              }
              accessibilityRole="button"
            >
              <Text style={styles.nextLabel}>{t.rooms.nextEpisode}</Text>
              <Text style={styles.nextCode}>
                S{String(next.season).padStart(2, "0")} · E{String(next.number).padStart(2, "0")}
              </Text>
              <Text style={styles.nextTitle} numberOfLines={1}>
                {next.name}
              </Text>
            </Pressable>
            <View style={markingEpisodeId === next.id && { opacity: 0.6 }} accessibilityLabel={t.rooms.markWatchedTogether}>
              <WatchedCheck
                watched={false}
                onToggle={() => handleMarkNext(showId, next)}
                disabled={markingEpisodeId != null}
                size={28}
              />
            </View>
          </View>
        )}
        {children}
      </View>
    );
  }

  function renderProgressCard(p: LinkedShowProgress) {
    const myWatchedCount = p.memberProgress.find((m) => m.user_id === myUserId)?.watchedCount ?? 0;
    return renderMediaRow({
      key: `progress:${p.show.id}`,
      image: p.show.imageUrl,
      title: p.show.name,
      kind: "show",
      showId: p.show.id,
      onPress: () => router.push(`/show/${p.show.id}`),
      subtitle: (
        <View style={styles.progressList}>
          {p.memberProgress.map((m) => {
            const pct = p.totalEpisodes > 0 ? Math.min(100, (m.watchedCount / p.totalEpisodes) * 100) : 0;
            // Flagged once someone's at least 2 episodes past where the
            // viewer is — a 1-episode gap is just normal pacing, not worth
            // calling out, but a bigger one is the "they're bingeing ahead
            // of us" moment worth surfacing.
            const aheadCount = m.user_id !== myUserId ? m.watchedCount - myWatchedCount : 0;
            return (
              <View key={m.user_id} style={styles.progressRow}>
                <Avatar name={m.username} imageUri={m.avatar_url} size="xs" />
                <View style={{ flex: 1 }}>
                  <View style={styles.progressNameRow}>
                    <Text style={styles.progressName} numberOfLines={1}>
                      {m.username}
                    </Text>
                    {aheadCount >= 2 && (
                      <View style={styles.aheadBadge}>
                        <Ionicons name="play-skip-forward" size={10} color={colors.yellow} />
                        <Text style={styles.aheadBadgeText}>{t.rooms.aheadBadge(aheadCount)}</Text>
                      </View>
                    )}
                    <View style={{ flex: 1 }} />
                    <Text style={styles.progressCount}>
                      {m.watchedCount}/{p.totalEpisodes}
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${pct}%` }]} />
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      ),
    });
  }

  function renderSectionHeader(label: string, count?: number) {
    return (
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionHeader}>{label}</Text>
        {!!count && <Text style={styles.sectionCount}>{count}</Text>}
      </View>
    );
  }

  function renderEmpty(icon: keyof typeof Ionicons.glyphMap, text: string, onPress: () => void) {
    return (
      <Pressable style={styles.emptyPrompt} onPress={onPress} accessibilityRole="button">
        <Ionicons name={icon} size={20} color={colors.textFaint} />
        <Text style={styles.emptyPromptText}>{text}</Text>
        <Ionicons name="add" size={20} color={colors.accent} />
      </Pressable>
    );
  }

  const tabs: { key: RoomTab; label: string }[] = [
    { key: "toWatch", label: t.rooms.statToWatch },
    { key: "watched", label: t.rooms.statWatched },
    { key: "members", label: t.rooms.members },
  ];

  return (
    <View style={styles.container}>
      <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          {heroImage ? (
            <Image source={{ uri: heroImage }} style={styles.heroImage} contentFit="cover" />
          ) : (
            <LinearGradient colors={[heroHue, `${heroHue}55`]} style={styles.heroImage} />
          )}
          <LinearGradient colors={["transparent", colors.background]} style={[styles.heroGradient, { pointerEvents: "none" }]} />
          <View style={[styles.heroTopRow, { top: 16 + insets.top }]}>
            <Pressable style={styles.iconBtn} onPress={goBack} accessibilityRole="button" accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={22} color="#fff" />
            </Pressable>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {isOwner && (
                <Pressable style={styles.iconBtn} onPress={openEdit} accessibilityRole="button" accessibilityLabel={t.rooms.editRoom}>
                  <Ionicons name="pencil" size={17} color="#fff" />
                </Pressable>
              )}
              <Pressable
                style={styles.iconBtn}
                onPress={() => setMenuOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={t.common.moreOptions}
              >
                <Ionicons name="ellipsis-horizontal" size={20} color="#fff" />
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.sheet}>
          <View style={styles.badgeRing}>
            <RoomBadge name={room.name} emoji={room.emoji} size={64} />
          </View>
          <Text style={styles.heroTitle} numberOfLines={2}>
            {room.name}
          </Text>
          <View style={styles.heroMetaRow}>
            {accepted.length > 0 && (
              <AvatarStack
                members={accepted.map((m) => ({ name: m.profile?.username, imageUri: m.profile?.avatar_url }))}
                size="sm"
                max={4}
                ringColor={colors.background}
              />
            )}
            {expiryText && (
              <Text style={styles.heroMeta} numberOfLines={1}>
                {expiryText}
              </Text>
            )}
          </View>

          <View style={styles.actionsRow}>
            <Pressable style={[styles.addRow, styles.addRowPrimary]} onPress={() => setAddToWatchlistOpen(true)} accessibilityRole="button">
              <Ionicons name="bookmark-outline" size={18} color={colors.accent} />
              <Text style={styles.addLabel} numberOfLines={1}>
                {t.rooms.actionAddToWatch}
              </Text>
            </Pressable>
            <Pressable style={styles.addRow} onPress={() => setAddOpen(true)} accessibilityRole="button">
              <Ionicons name="checkmark-circle-outline" size={18} color={colors.green} />
              <Text style={styles.addLabel} numberOfLines={1}>
                {t.rooms.actionAddWatched}
              </Text>
            </Pressable>
          </View>

          <View style={styles.tabsRow}>
            {tabs.map((tb) => (
              <Pressable key={tb.key} style={styles.tabBtn} onPress={() => setTab(tb.key)} accessibilityRole="tab">
                <Text style={[styles.tabText, tab === tb.key && styles.tabTextActive]} numberOfLines={1}>
                  {tb.label}
                </Text>
                {tab === tb.key && <Animated.View style={[styles.tabUnderline, { transform: [{ scaleX: underlineGrow }] }]} />}
              </Pressable>
            ))}
          </View>

          {tab === "toWatch" && (
            <View style={styles.section}>
              {inProgress.length > 0 && (
                <>
                  {renderSectionHeader(t.rooms.currentlyWatching)}
                  {inProgress.map(renderProgressCard)}
                  <View style={{ height: 12 }} />
                </>
              )}
              {renderSectionHeader(t.rooms.wantToWatch, toWatch.length)}
              {toWatch.length === 0
                ? renderEmpty("bookmark-outline", t.rooms.noWantToWatch, () => setAddToWatchlistOpen(true))
                : toWatch.map((entry) => {
                    const adder = membersById.get(entry.added_by);
                    // Only whoever added it or the room's owner can remove
                    // it (the delete policy on room_watchlist).
                    const canRemove = entry.added_by === myUserId || isOwner;
                    return renderMediaRow({
                      key: entry.id,
                      image: entry.content_type === "movie" ? posterUrl(entry.image_url, "w200") : entry.image_url,
                      title: entry.title,
                      kind: entry.content_type,
                      showId: entry.content_type === "show" ? entry.tvmaze_show_id ?? undefined : undefined,
                      onPress: () =>
                        router.push(entry.content_type === "show" ? `/show/${entry.tvmaze_show_id}` : `/movie/tmdb/${entry.tmdb_id}`),
                      subtitle: adder ? (
                        <View style={styles.adderRow}>
                          <Avatar name={adder.username} imageUri={adder.avatar_url} size="xs" />
                          <Text style={styles.mediaSubtitle} numberOfLines={1}>
                            {t.rooms.addedBy(adder.username)}
                          </Text>
                        </View>
                      ) : undefined,
                      trailing: (
                        <View style={styles.trailingRow}>
                          {canRemove ? (
                            <Pressable
                              style={styles.trailingBtn}
                              onPress={() => handleRemoveFromWatchlist(entry.id)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={t.rooms.removeFromWatchlist}
                            >
                              <Ionicons name="close" size={16} color={colors.textMuted} />
                            </Pressable>
                          ) : entry.content_type === "show" ? (
                            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                          ) : null}
                          {/* A movie has no "next episode" strip — its check
                              sits right here, like a row's check elsewhere. */}
                          {entry.content_type === "movie" && entry.tmdb_id != null && (
                            <View
                              style={markingMovieEntryId === entry.id && { opacity: 0.6 }}
                              accessibilityLabel={t.rooms.markWatchedTogether}
                            >
                              <WatchedCheck
                                watched={false}
                                onToggle={() => handleMarkMovie(entry)}
                                disabled={markingMovieEntryId != null}
                                size={32}
                              />
                            </View>
                          )}
                        </View>
                      ),
                    });
                  })}
            </View>
          )}

          {tab === "watched" && (
            <View style={styles.section}>
              {renderSectionHeader(t.rooms.watchedTogether, watchLog.length)}
              {watchLog.length === 0
                ? renderEmpty("checkmark-done", t.rooms.noWatchedTogether, () => setAddOpen(true))
                : watchLog.map((g) => {
                    const open = () =>
                      router.push(g.kind === "show" ? `/show/${g.tvmazeShowId}` : `/movie/tmdb/${g.tmdbId}`);
                    const expanded = g.kind === "show" && expandedGroups.has(g.key);
                    return renderMediaRow({
                      key: g.key,
                      image: g.imageUrl,
                      title: g.title,
                      kind: g.kind,
                      onPress: g.kind === "show" ? () => toggleGroup(g.key) : open,
                      onPosterPress: open,
                      subtitle: (
                        <Text style={styles.mediaSubtitleAccent}>
                          {g.kind === "show" ? t.rooms.episodesTogetherCount(g.episodeCount) : t.rooms.movieTogetherCount(g.episodeCount)}
                        </Text>
                      ),
                      trailing:
                        g.kind === "show" ? (
                          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
                        ) : (
                          <Pressable
                            style={styles.trailingBtn}
                            onPress={() => setUnwatchTarget(g)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={t.rooms.unwatchTogether}
                          >
                            <Ionicons name="arrow-undo-outline" size={16} color={colors.textMuted} />
                          </Pressable>
                        ),
                      children: expanded ? (
                        <View style={styles.episodeList}>
                          {g.entries.map((e) => (
                            <View key={e.id} style={styles.episodeLine}>
                              <Pressable
                                style={{ flex: 1 }}
                                onPress={() =>
                                  router.push({
                                    pathname: "/episode/[id]",
                                    params: { id: String(e.tvmaze_episode_id), showId: String(e.tvmaze_show_id) },
                                  })
                                }
                              >
                                <Text style={styles.episodeCode}>
                                  S{String(e.season).padStart(2, "0")} · E{String(e.number).padStart(2, "0")}
                                </Text>
                              </Pressable>
                              <Pressable
                                onPress={() => setUnwatchEntryTarget(e)}
                                hitSlop={10}
                                accessibilityRole="button"
                                accessibilityLabel={t.rooms.unwatchTogether}
                              >
                                <Ionicons name="arrow-undo-outline" size={16} color={colors.textFaint} />
                              </Pressable>
                            </View>
                          ))}
                          <Pressable style={styles.episodeLine} onPress={open} accessibilityRole="button">
                            <Text style={styles.openShowText}>{t.rooms.openShow}</Text>
                            <Ionicons name="chevron-forward" size={16} color={colors.accent} />
                          </Pressable>
                        </View>
                      ) : undefined,
                    });
                  })}
            </View>
          )}

          {tab === "members" && (
            <View style={styles.section}>
              {renderSectionHeader(t.rooms.members, accepted.length)}
              {[...accepted, ...pending].map((m) => {
                const isPending = m.status === "invited";
                const username = m.profile?.username ?? "?";
                const isRoomOwner = m.user_id === room.owner_id;
                return (
                  <View key={m.user_id} style={[styles.memberRow, isPending && styles.memberRowPending]}>
                    <Pressable
                      style={styles.memberMain}
                      onPress={() => router.push({ pathname: "/users/[id]", params: { id: m.user_id } })}
                      accessibilityRole="button"
                      accessibilityLabel={username}
                    >
                      <Avatar name={username} imageUri={m.profile?.avatar_url} size="sm" />
                      <Text style={styles.memberName} numberOfLines={1}>
                        {username}
                      </Text>
                    </Pressable>
                    {isRoomOwner && (
                      <Pill size="sm" tone="accent" style={styles.memberPill}>
                        {t.rooms.owner}
                      </Pill>
                    )}
                    {isPending && (
                      <Pill size="sm" style={styles.memberPill}>
                        {t.rooms.invited}
                      </Pill>
                    )}
                    {isOwner && !isRoomOwner && !isPending && (
                      <Pressable
                        style={styles.trailingBtn}
                        onPress={() => setRemoveTarget({ user_id: m.user_id, username })}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={t.rooms.removeMember}
                      >
                        <Ionicons name="close" size={16} color={colors.textMuted} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
              {isOwner && (
                <Pressable style={styles.memberRow} onPress={() => setInviteOpen(true)} accessibilityRole="button">
                  <View style={styles.inviteCircle}>
                    <Ionicons name="person-add-outline" size={16} color={colors.accent} />
                  </View>
                  <Text style={[styles.memberName, { color: colors.accent }]}>{t.rooms.invite}</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        {isOwner && (
          <>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                openEdit();
              }}
            >
              <Ionicons name="pencil-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.rooms.editRoom}</Text>
            </Pressable>
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                setInviteOpen(true);
              }}
            >
              <Ionicons name="person-add-outline" size={20} color={colors.text} />
              <Text style={styles.menuItemText}>{t.rooms.invite}</Text>
            </Pressable>
          </>
        )}
        <Pressable
          style={styles.menuItem}
          onPress={() => {
            setMenuOpen(false);
            setReporting(true);
          }}
        >
          <Ionicons name="flag-outline" size={20} color={colors.text} />
          <Text style={styles.menuItemText}>{t.rooms.reportProblem}</Text>
        </Pressable>
        <Pressable
          style={styles.menuItem}
          onPress={() => {
            setMenuOpen(false);
            if (isOwner) setDeleteConfirm(true);
            else setLeaveConfirm(true);
          }}
        >
          <Ionicons name={isOwner ? "trash-outline" : "exit-outline"} size={20} color={colors.red} />
          <Text style={[styles.menuItemText, { color: colors.red }]}>{isOwner ? t.rooms.deleteRoom : t.rooms.leaveRoom}</Text>
        </Pressable>
      </Sheet>

      <ReportModal
        visible={reporting}
        onClose={() => setReporting(false)}
        target={{ targetType: "room", targetRoomId: room.id, targetRoomName: room.name }}
      />

      <Sheet visible={inviteOpen} onClose={() => setInviteOpen(false)}>
        <Text style={styles.sheetTitle}>{t.rooms.invite}</Text>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.textFaint} />
          <TextInput
            style={styles.searchInput}
            placeholder={t.rooms.inviteUsernamePlaceholder}
            placeholderTextColor={colors.textFaint}
            autoCapitalize="none"
            textContentType="none"
            autoComplete="off"
            importantForAutofill="no"
            value={inviteQuery}
            onChangeText={onInviteQueryChange}
          />
        </View>
        {inviteResults.map((p) => (
          <UserRow
            key={p.user_id}
            username={p.username}
            imageUri={p.avatar_url}
            onPress={() => handleInvite(p)}
            trailing={
              <Pressable
                style={styles.inviteBtn}
                onPress={() => handleInvite(p)}
                accessibilityRole="button"
                accessibilityLabel={t.rooms.invite}
              >
                <Text style={styles.inviteBtnText}>{t.rooms.invite}</Text>
              </Pressable>
            }
          />
        ))}
      </Sheet>

      <ChoiceDialog
        visible={leaveConfirm}
        title={t.rooms.leaveRoom}
        subtitle={t.rooms.leaveRoomConfirm}
        options={[
          { value: "cancel", label: t.rooms.decline },
          { value: "leave", label: t.rooms.leaveRoom, primary: true },
        ]}
        onChoose={(v) => (v === "leave" ? handleLeave() : setLeaveConfirm(false))}
        onDismiss={() => setLeaveConfirm(false)}
      />
      <ChoiceDialog
        visible={deleteConfirm}
        title={t.rooms.deleteRoom}
        subtitle={t.rooms.deleteRoomConfirm}
        options={[
          { value: "cancel", label: t.rooms.decline },
          { value: "delete", label: t.rooms.deleteRoom, primary: true },
        ]}
        onChoose={(v) => (v === "delete" ? handleDelete() : setDeleteConfirm(false))}
        onDismiss={() => setDeleteConfirm(false)}
      />
      <ChoiceDialog
        visible={!!removeTarget}
        title={t.rooms.removeMember}
        subtitle={t.rooms.removeMemberConfirm(removeTarget?.username ?? "")}
        options={[
          { value: "cancel", label: t.rooms.decline },
          { value: "remove", label: t.rooms.removeMember, primary: true },
        ]}
        onChoose={(v) => (v === "remove" ? handleRemoveMember() : setRemoveTarget(null))}
        onDismiss={() => setRemoveTarget(null)}
      />
      <ChoiceDialog
        visible={!!unwatchTarget}
        title={t.rooms.unwatchTogether}
        subtitle={t.rooms.unwatchTogetherConfirm(unwatchTarget?.title ?? "")}
        options={[
          { value: "cancel", label: t.rooms.decline },
          { value: "unwatch", label: t.rooms.unwatchTogether, primary: true },
        ]}
        onChoose={(v) => (v === "unwatch" ? handleUnwatchGroup() : setUnwatchTarget(null))}
        onDismiss={() => setUnwatchTarget(null)}
      />
      <ChoiceDialog
        visible={!!unwatchEntryTarget}
        title={t.rooms.unwatchTogether}
        subtitle={t.rooms.unwatchTogetherConfirm(
          unwatchEntryTarget ? `S${unwatchEntryTarget.season}E${unwatchEntryTarget.number}` : ""
        )}
        options={[
          { value: "cancel", label: t.rooms.decline },
          { value: "unwatch", label: t.rooms.unwatchTogether, primary: true },
        ]}
        onChoose={(v) => (v === "unwatch" ? handleUnwatchEntry() : setUnwatchEntryTarget(null))}
        onDismiss={() => setUnwatchEntryTarget(null)}
      />

      <Sheet visible={editOpen} onClose={() => setEditOpen(false)}>
        <Text style={styles.sheetTitle}>{t.rooms.editRoom}</Text>
        <RoomFormFields
          name={editName}
          onNameChange={setEditName}
          emoji={editEmoji}
          onEmojiChange={setEditEmoji}
          expiryChoice={editExpiryChoice}
          onExpiryChoiceChange={setEditExpiryChoice}
          days={editDays}
          onDaysChange={setEditDays}
          showQuery={editShowQuery}
          onShowQueryChange={setEditShowQuery}
          selectedShow={editSelectedShow}
          onSelectShow={(show) => {
            setEditSelectedShow(show);
            setEditShowQuery(show.name);
          }}
          onClearShow={() => {
            setEditSelectedShow(null);
            setEditShowQuery("");
          }}
        />
        <Pressable
          style={[styles.saveBtn, !canSaveEdit && styles.saveBtnDisabled]}
          disabled={!canSaveEdit || saving}
          onPress={handleSaveEdit}
          accessibilityRole="button"
          accessibilityLabel={t.rooms.saveChanges}
        >
          <Text style={styles.saveBtnText}>{t.rooms.saveChanges}</Text>
        </Pressable>
      </Sheet>

      <Sheet visible={addOpen} onClose={() => setAddOpen(false)}>
        <AddWatchTogetherSheet
          roomId={id}
          otherMemberUserIds={accepted.filter((m) => m.user_id !== myUserId).map((m) => m.user_id)}
          onAdded={refreshAfterAdd}
          onClose={() => setAddOpen(false)}
        />
      </Sheet>

      <Sheet visible={addToWatchlistOpen} onClose={() => setAddToWatchlistOpen(false)}>
        <AddToWatchlistSheet
          roomId={id}
          existingShowIds={watchlistShowIds}
          existingMovieIds={watchlistMovieIds}
          onAdded={refreshWatchlist}
          onClose={() => setAddToWatchlistOpen(false)}
        />
      </Sheet>
      {roomShareToast.visible && (
        <RoomShareToast message={roomShareToast.message} translateY={roomShareToast.translateY} />
      )}
    </View>
  );
}

// Layout and type scale follow app/show/[id].tsx (hero, overlapping sheet,
// underlined tabs, ⋯ menu) and list rows follow components/EpisodeRow.tsx.
function createStyles(colors: Colors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: { paddingBottom: 32 },
    loadingBackBtn: {
      position: "absolute",
      left: 16,
      width: 36,
      height: 36,
      borderRadius: radius.pill,
      backgroundColor: colors.pillBg,
      alignItems: "center",
      justifyContent: "center",
    },
    hero: { height: 240, backgroundColor: "#111", position: "relative" },
    heroImage: { width: "100%", height: "100%", position: "absolute" },
    heroGradient: { position: "absolute", left: 0, right: 0, bottom: 0, height: 150 },
    heroTopRow: {
      position: "absolute",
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
      paddingHorizontal: 16,
    },
    badgeRing: {
      alignSelf: "flex-start",
      marginTop: -36,
      marginBottom: 10,
      padding: 4,
      borderRadius: radius.pill,
      backgroundColor: colors.background,
    },
    heroTitle: { color: colors.text, fontSize: type.display, fontWeight: "800" },
    heroMetaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
    heroMeta: { flexShrink: 1, color: colors.textMuted, fontSize: type.bodySm },
    actionsRow: { flexDirection: "row", gap: 10, marginTop: 16 },
    addRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: radius.md,
      backgroundColor: colors.backgroundAlt,
    },
    addRowPrimary: { backgroundColor: colors.accentSoft },
    addLabel: { flexShrink: 1, fontWeight: "700", fontSize: type.bodySm, color: colors.text },
    tabsRow: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, marginTop: 16 },
    tabBtn: { flex: 1, alignItems: "center", paddingVertical: 14 },
    tabText: { fontWeight: "800", fontSize: type.bodySm, color: colors.textFaint, letterSpacing: 0.4 },
    tabTextActive: { color: colors.accent },
    tabUnderline: { height: 2, backgroundColor: colors.accent, width: "50%", marginTop: 8 },
    section: { paddingVertical: 16 },
    sectionHeaderRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 12 },
    sectionHeader: { fontSize: type.subtitle, fontWeight: "800", color: colors.text },
    sectionCount: { fontSize: type.bodySm, fontWeight: "700", color: colors.textMuted },
    emptyPrompt: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: colors.backgroundAlt,
      borderRadius: radius.md,
      padding: 16,
    },
    emptyPromptText: { flex: 1, color: colors.textFaint, fontSize: type.bodySm, lineHeight: 18 },
    mediaCard: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      overflow: "hidden",
      marginBottom: 12,
      ...dropShadow({ opacity: 0.06, radius: 6, offsetY: 2, elevation: 1 }),
    },
    mediaRow: { flexDirection: "row", minHeight: 96 },
    mediaThumbWrap: { width: 68, alignSelf: "stretch" },
    mediaThumb: { width: "100%", height: "100%", backgroundColor: colors.backgroundAlt },
    thumbPlaceholder: { alignItems: "center", justifyContent: "center" },
    mediaInfo: { flex: 1, gap: 2, padding: 12, justifyContent: "center" },
    mediaTitle: { color: colors.text, fontSize: type.body, fontWeight: "800" },
    mediaKind: { color: colors.textFaint, fontSize: type.micro, fontWeight: "700" },
    mediaSubtitle: { flexShrink: 1, color: colors.textMuted, fontSize: type.caption },
    mediaSubtitleAccent: { color: colors.accent, fontSize: type.bodySm, fontWeight: "800", marginTop: 2 },
    mediaTrailing: { justifyContent: "center", paddingRight: 12 },
    trailingBtn: {
      width: 28,
      height: 28,
      borderRadius: radius.pill,
      borderWidth: 1.5,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    nextStrip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      paddingLeft: 12,
      paddingRight: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    nextInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
    nextLabel: { fontSize: type.micro, fontWeight: "800", color: colors.textFaint, textTransform: "uppercase" },
    nextCode: { fontSize: type.bodySm, fontWeight: "800", color: colors.accent },
    nextTitle: { flex: 1, fontSize: type.caption, color: colors.textMuted },
    trailingRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    adderRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
    progressList: { gap: 8, marginTop: 8 },
    progressRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    progressNameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    progressName: { flexShrink: 1, fontWeight: "700", fontSize: type.caption, color: colors.text },
    aheadBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: radius.pill,
      backgroundColor: colors.yellow + "26",
    },
    aheadBadgeText: { fontSize: 10, fontWeight: "800", color: colors.yellow },
    progressCount: { fontSize: type.caption, fontWeight: "700", color: colors.textMuted },
    progressTrack: { height: 5, borderRadius: 3, backgroundColor: colors.pillBg, marginTop: 4, overflow: "hidden" },
    progressFill: { height: "100%", borderRadius: 3, backgroundColor: colors.accent },
    episodeList: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: 12 },
    episodeLine: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 10,
      paddingLeft: 8,
    },
    episodeCode: { color: colors.text, fontSize: type.bodySm, fontWeight: "700" },
    openShowText: { color: colors.accent, fontSize: type.bodySm, fontWeight: "800" },
    memberRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
    memberRowPending: { opacity: 0.55 },
    memberMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 },
    memberPill: { alignSelf: "center" },
    memberName: { flex: 1, fontWeight: "700", fontSize: type.body, color: colors.text },
    inviteCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: colors.accent,
    },
    menuItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
    menuItemText: { fontSize: type.body, fontWeight: "600", color: colors.text },
    searchBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: colors.backgroundAlt,
      borderRadius: radius.sm,
      marginBottom: 4,
    },
    searchInput: { flex: 1, fontSize: type.input, color: colors.text },
    inviteBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.accent },
    inviteBtnText: { fontSize: type.caption, fontWeight: "700", color: colors.onAccent },
    sheetTitle: { fontSize: type.subtitle, fontWeight: "800", color: colors.text, marginBottom: 12 },
    saveBtn: {
      backgroundColor: colors.accent,
      borderRadius: radius.pill,
      paddingVertical: 15,
      alignItems: "center",
      marginTop: 8,
    },
    saveBtnDisabled: { opacity: 0.5 },
    saveBtnText: { color: colors.onAccent, fontWeight: "800", fontSize: type.body },
  });
}
