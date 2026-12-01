import { supabase, getCurrentUserId } from "./supabase";
import { fetchProfiles, Profile } from "./profiles";
import { getShow, getShowEpisodes, TVMazeShow } from "./tvmaze";
import { getCachedShow } from "./showDataCache";
import { posterUrl, TMDBSearchResult } from "./tmdb";
import { createShortCache } from "./shortCache";

export interface Room {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  expires_at: string | null;
  linked_tvmaze_show_id: number | null;
  // One emoji, picked from ROOM_EMOJIS below at creation — null falls back
  // to the room name's first letter, same as a person's Avatar falls back
  // to an initial when there's no photo.
  emoji: string | null;
}

// A small curated set rather than a full emoji keyboard — picking a room's
// identity is a once-at-creation, low-stakes choice, not something worth a
// native emoji picker integration for.
export const ROOM_EMOJIS = ["🎬", "🍿", "📺", "🎉", "🔥", "❤️", "👯", "🛋️", "🌙", "⭐"];

export interface RoomMember {
  room_id: string;
  user_id: string;
  status: "invited" | "accepted";
  invited_at: string;
  joined_at: string | null;
}

export interface RoomWithMembers extends Room {
  members: (RoomMember & { profile: Profile | null })[];
}

// What components/RoomSharePicker.tsx actually offers a choice between —
// one row per room, not per person (see its own comment for why: the
// picker used to flatten every room's members into one person-by-person
// list, which lost which room a target even belonged to).
export interface ShareableRoom {
  id: string;
  name: string;
  emoji: string | null;
  // Every other accepted member (self excluded) — what gets passed to
  // mark_episode_watched_for_room/mark_movie_watched_for_room when this
  // room is checked.
  memberUserIds: string[];
  // Every show/movie on any of this room's lists — the linked "Currently
  // watching" show, the "Want to watch together" queue, and what's already
  // been "Watched together" (room_watch_log). RoomSharePicker pre-checks a
  // room whose lists contain what was just marked watched.
  showIds: number[];
  movieTmdbIds: number[];
}

// Two ways to set a room's expires_at at creation time. Linking a room to a
// show (for the "Currently watching" progress section — see
// fetchRoomShowsProgress below) is a separate, independent choice from
// this — it used to also drive expires_at (the room would expire the moment
// an already-ended show's latest known episode air date was in the past,
// which meant a room linked to a finished show was "Ended" the instant it
// was created), so linking a show no longer touches expiry at all.
export type RoomExpiry = { kind: "none" } | { kind: "days"; days: number };

function resolveExpiresAt(expiry: RoomExpiry): string | null {
  if (expiry.kind === "days") {
    return new Date(Date.now() + expiry.days * 24 * 60 * 60 * 1000).toISOString();
  }
  return null;
}

export async function fetchMyRooms(): Promise<RoomWithMembers[]> {
  const userId = await getCurrentUserId();
  if (!userId) return [];

  const { data: memberRows, error: memberError } = await supabase
    .from("room_members")
    .select("room_id")
    .eq("user_id", userId);
  if (memberError) throw memberError;
  const roomIds = [...new Set(memberRows.map((r) => r.room_id))];
  if (roomIds.length === 0) return [];

  // Same independent-queries-run-in-series issue as fetchRoom above — both
  // of these only need roomIds, already known at this point.
  const [{ data: rooms, error: roomsError }, { data: allMembers, error: allMembersError }] = await Promise.all([
    supabase.from("rooms").select("*").in("id", roomIds).order("created_at", { ascending: false }),
    supabase.from("room_members").select("*").in("room_id", roomIds),
  ]);
  if (roomsError) throw roomsError;
  if (allMembersError) throw allMembersError;

  const profiles = await fetchProfiles([...new Set((allMembers as RoomMember[]).map((m) => m.user_id))]);
  const profileById = new Map(profiles.map((p) => [p.user_id, p]));

  return (rooms as Room[]).map((room) => ({
    ...room,
    members: (allMembers as RoomMember[])
      .filter((m) => m.room_id === room.id)
      .map((m) => ({ ...m, profile: profileById.get(m.user_id) ?? null })),
  }));
}

export async function fetchRoom(roomId: string): Promise<RoomWithMembers | null> {
  // The room row and its members don't depend on each other (both only
  // need roomId) — run in parallel instead of in series. Found as the
  // dominant cost of a slow room load: this was 3 round trips to the VPS
  // back to back (room, then members, then profiles once member ids were
  // known), when only the last one genuinely has to wait on the one before
  // it.
  const [{ data: room, error: roomError }, { data: members, error: membersError }] = await Promise.all([
    supabase.from("rooms").select("*").eq("id", roomId).maybeSingle(),
    supabase.from("room_members").select("*").eq("room_id", roomId),
  ]);
  if (roomError) throw roomError;
  if (!room) return null;
  if (membersError) throw membersError;

  const profiles = await fetchProfiles((members as RoomMember[]).map((m) => m.user_id));
  const profileById = new Map(profiles.map((p) => [p.user_id, p]));

  return {
    ...(room as Room),
    members: (members as RoomMember[]).map((m) => ({ ...m, profile: profileById.get(m.user_id) ?? null })),
  };
}

export async function createRoom(
  name: string,
  expiry: RoomExpiry,
  emoji: string | null,
  linkedShowId: number | null,
): Promise<Room> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const expiresAt = resolveExpiresAt(expiry);
  const { data, error } = await supabase
    .from("rooms")
    .insert({ name, owner_id: userId, expires_at: expiresAt, linked_tvmaze_show_id: linkedShowId, emoji })
    .select()
    .single();
  if (error) throw error;
  shareableRoomsCache.invalidate();
  return data as Room;
}

// Owner-only (enforced by the "Owners update or delete their rooms" RLS
// policy on public.rooms, already in place for the delete half of that same
// policy) — the same fields createRoom sets at creation, now editable
// afterward so picking the wrong emoji or linking the wrong show doesn't
// mean recreating the room from scratch.
export async function updateRoom(
  roomId: string,
  name: string,
  expiry: RoomExpiry,
  emoji: string | null,
  linkedShowId: number | null,
): Promise<Room> {
  const expiresAt = resolveExpiresAt(expiry);
  const { data, error } = await supabase
    .from("rooms")
    .update({ name, expires_at: expiresAt, linked_tvmaze_show_id: linkedShowId, emoji })
    .eq("id", roomId)
    .select()
    .single();
  if (error) throw error;
  shareableRoomsCache.invalidate();
  return data as Room;
}

export async function inviteToRoom(roomId: string, userId: string) {
  const { error } = await supabase.from("room_members").insert({ room_id: roomId, user_id: userId });
  if (error) throw error;
}

export async function acceptRoomInvite(roomId: string) {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const { error } = await supabase
    .from("room_members")
    .update({ status: "accepted", joined_at: new Date().toISOString() })
    .eq("room_id", roomId)
    .eq("user_id", userId);
  if (error) throw error;
  shareableRoomsCache.invalidate();
}

export async function declineRoomInvite(roomId: string) {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const { error } = await supabase.from("room_members").delete().eq("room_id", roomId).eq("user_id", userId);
  if (error) throw error;
}

export async function leaveRoom(roomId: string) {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const { error } = await supabase.from("room_members").delete().eq("room_id", roomId).eq("user_id", userId);
  if (error) throw error;
  shareableRoomsCache.invalidate();
}

// Owner-only — "Members leave or owners remove members" (supabase/
// schema.sql) already lets the owner delete any member's row, not just
// their own; this was just never exposed client-side until now. Same shape
// as leaveRoom, just targeting someone else.
export async function removeMember(roomId: string, userId: string) {
  const { error } = await supabase.from("room_members").delete().eq("room_id", roomId).eq("user_id", userId);
  if (error) throw error;
  shareableRoomsCache.invalidate();
}

export async function deleteRoom(roomId: string) {
  const { error } = await supabase.from("rooms").delete().eq("id", roomId);
  if (error) throw error;
  shareableRoomsCache.invalidate();
}

// Every accepted, non-expired room the caller belongs to, each with its
// other members — what components/RoomSharePicker.tsx offers a choice
// between (room by room, not a flattened list of people, so sharing stays
// attributable to a specific room — see components/RoomSharePicker.tsx and
// the room_watch_log table in supabase/schema.sql, which needs that same
// per-room attribution). Rooms with no other accepted member yet (everyone
// else still pending) are excluded — nothing useful to share with there.
// Mirrors lib/follows.ts's fetchFollowingIdsCached/createShortCache pattern
// (20s TTL), invalidated on create/accept/leave above so a just-formed room
// doesn't take up to 20s to start offering the share option.
const shareableRoomsCache = createShortCache<ShareableRoom[]>(20_000);

async function fetchShareableRooms(): Promise<ShareableRoom[]> {
  const userId = await getCurrentUserId();
  if (!userId) return [];

  const { data: myRooms, error: myRoomsError } = await supabase
    .from("room_members")
    .select("room_id")
    .eq("user_id", userId)
    .eq("status", "accepted");
  if (myRoomsError) throw myRoomsError;
  const roomIds = [...new Set(myRooms.map((r) => r.room_id))];
  if (roomIds.length === 0) return [];

  const { data: rooms, error: roomsError } = await supabase
    .from("rooms")
    .select("id, name, emoji, expires_at, linked_tvmaze_show_id")
    .in("id", roomIds);
  if (roomsError) throw roomsError;
  const activeRooms = (
    rooms as {
      id: string;
      name: string;
      emoji: string | null;
      expires_at: string | null;
      linked_tvmaze_show_id: number | null;
    }[]
  ).filter(
    (r) => !r.expires_at || new Date(r.expires_at).getTime() > Date.now()
  );
  if (activeRooms.length === 0) return [];
  const activeRoomIds = activeRooms.map((r) => r.id);

  const [membersRes, watchlistRes, watchLogRes] = await Promise.all([
    supabase
      .from("room_members")
      .select("room_id, user_id")
      .in("room_id", activeRoomIds)
      .eq("status", "accepted")
      .neq("user_id", userId),
    supabase.from("room_watchlist").select("room_id, tvmaze_show_id, tmdb_id").in("room_id", activeRoomIds),
    supabase.from("room_watch_log").select("room_id, tvmaze_show_id, tmdb_id").in("room_id", activeRoomIds),
  ]);
  const { data: members, error: membersError } = membersRes;
  if (membersError) throw membersError;
  // Only used to pre-check rooms in the share picker — a failure here
  // shouldn't take the whole share option down with it, just the pre-check.
  const showIdsByRoom = new Map<string, Set<number>>();
  const movieIdsByRoom = new Map<string, Set<number>>();
  function addTo(map: Map<string, Set<number>>, roomId: string, id: number | null) {
    if (id == null) return;
    const set = map.get(roomId);
    if (set) set.add(id);
    else map.set(roomId, new Set([id]));
  }
  for (const r of activeRooms) addTo(showIdsByRoom, r.id, r.linked_tvmaze_show_id);
  for (const row of [...(watchlistRes.data ?? []), ...(watchLogRes.data ?? [])] as {
    room_id: string;
    tvmaze_show_id: number | null;
    tmdb_id: number | null;
  }[]) {
    addTo(showIdsByRoom, row.room_id, row.tvmaze_show_id);
    addTo(movieIdsByRoom, row.room_id, row.tmdb_id);
  }
  const membersByRoom = new Map<string, string[]>();
  for (const m of members as { room_id: string; user_id: string }[]) {
    const list = membersByRoom.get(m.room_id);
    if (list) list.push(m.user_id);
    else membersByRoom.set(m.room_id, [m.user_id]);
  }

  return activeRooms
    .map((r) => ({
      id: r.id,
      name: r.name,
      emoji: r.emoji,
      memberUserIds: membersByRoom.get(r.id) ?? [],
      showIds: [...(showIdsByRoom.get(r.id) ?? [])],
      movieTmdbIds: [...(movieIdsByRoom.get(r.id) ?? [])],
    }))
    .filter((r) => r.memberUserIds.length > 0);
}

export function fetchShareableRoomsCached(): Promise<ShareableRoom[]> {
  return shareableRoomsCache.getOrFetch(fetchShareableRooms);
}

// Which room each show/movie belongs to, for flagging it in the viewer's
// own lists (the Watch List row, a To Watch movie card) — something on a
// room's list is meant to be watched with the others, not started alone.
// Built from the same cached ShareableRoom list (so expired rooms and rooms
// nobody else has joined yet don't count); when a title is on several
// rooms' lists, the first one wins.
export interface RoomTag {
  name: string;
  emoji: string | null;
}

export async function fetchRoomTagsByContent(): Promise<{ shows: Map<number, RoomTag>; movies: Map<number, RoomTag> }> {
  const shows = new Map<number, RoomTag>();
  const movies = new Map<number, RoomTag>();
  const rooms = await fetchShareableRoomsCached().catch(() => [] as ShareableRoom[]);
  for (const r of rooms) {
    const tag: RoomTag = { name: r.name, emoji: r.emoji };
    for (const id of r.showIds) if (!shows.has(id)) shows.set(id, tag);
    for (const id of r.movieTmdbIds) if (!movies.has(id)) movies.set(id, tag);
  }
  return { shows, movies };
}

// Called on sign-out (see context/AuthContext.tsx) — not scoped by user id.
export function clearShareableRoomsCache() {
  shareableRoomsCache.invalidate();
}

export interface LinkedShowProgress {
  show: { id: number; name: string; imageUrl: string | null };
  // Aired episodes only — an unaired episode can't be "behind on" yet, so
  // it shouldn't count against anyone's denominator.
  totalEpisodes: number;
  memberProgress: { user_id: string; username: string; avatar_url: string | null; watchedCount: number }[];
  // Every member has seen every aired episode.
  finished: boolean;
}

// The room detail screen's "Currently watching" section (app/rooms/[id].tsx).
// Used to be only the one show linked in the room's settings — which stayed
// pinned at the top even once everyone had finished it, and meant editing
// the room every time the group moved on to something else. Now it's every
// show the room has actually been watching together (room_watch_log), most
// recently watched first, with the linked show (if any) always considered
// too. Finished shows are still returned (finished: true) so the edit form
// can find the linked show's name — the screen only shows the rest.
const CURRENTLY_WATCHING_MAX_SHOWS = 10;

export async function fetchRoomShowsProgress(room: RoomWithMembers): Promise<LinkedShowProgress[]> {
  const { data: logRows, error: logError } = await supabase
    .from("room_watch_log")
    .select("tvmaze_show_id, created_at")
    .eq("room_id", room.id)
    .eq("content_type", "episode")
    .order("created_at", { ascending: false })
    .limit(500);
  if (logError) throw logError;

  const showIds: number[] = [];
  if (room.linked_tvmaze_show_id) showIds.push(room.linked_tvmaze_show_id);
  for (const row of logRows as { tvmaze_show_id: number | null }[]) {
    if (row.tvmaze_show_id != null && !showIds.includes(row.tvmaze_show_id)) showIds.push(row.tvmaze_show_id);
    if (showIds.length >= CURRENTLY_WATCHING_MAX_SHOWS) break;
  }
  if (showIds.length === 0) return [];

  const accepted = room.members.filter((m) => m.status === "accepted");
  const memberIds = accepted.map((m) => m.user_id);
  const [showData, watchedRes] = await Promise.all([
    Promise.all(
      showIds.map((id) =>
        Promise.all([getCachedShow(id, () => getShow(id)), getShowEpisodes(id)]).catch(() => null)
      )
    ),
    supabase.from("watched_episodes").select("user_id, tvmaze_show_id").in("tvmaze_show_id", showIds).in("user_id", memberIds),
  ]);
  if (watchedRes.error) throw watchedRes.error;

  const countByShowUser = new Map<string, number>();
  for (const row of watchedRes.data as { user_id: string; tvmaze_show_id: number }[]) {
    const key = `${row.tvmaze_show_id}:${row.user_id}`;
    countByShowUser.set(key, (countByShowUser.get(key) ?? 0) + 1);
  }

  const now = Date.now();
  const result: LinkedShowProgress[] = [];
  showIds.forEach((id, i) => {
    const loaded = showData[i];
    if (!loaded) return;
    const [show, episodes] = loaded;
    const totalEpisodes = episodes.filter((e) => !!e.airstamp && new Date(e.airstamp).getTime() <= now).length;
    const memberProgress = accepted.map((m) => ({
      user_id: m.user_id,
      username: m.profile?.username ?? "?",
      avatar_url: m.profile?.avatar_url ?? null,
      watchedCount: Math.min(totalEpisodes, countByShowUser.get(`${id}:${m.user_id}`) ?? 0),
    }));
    result.push({
      show: { id: show.id, name: show.name, imageUrl: show.image?.medium ?? null },
      totalEpisodes,
      memberProgress,
      finished: totalEpisodes > 0 && memberProgress.every((m) => m.watchedCount >= totalEpisodes),
    });
  });
  return result;
}

export interface RoomWatchLogEntry {
  id: string;
  room_id: string;
  shared_by: string;
  content_type: "episode" | "movie";
  tvmaze_show_id: number | null;
  tvmaze_episode_id: number | null;
  season: number | null;
  number: number | null;
  tmdb_id: number | null;
  movie_title: string | null;
  movie_year: number | null;
  movie_poster_path: string | null;
  created_at: string;
}

export async function fetchRoomWatchLog(roomId: string): Promise<RoomWatchLogEntry[]> {
  const { data, error } = await supabase
    .from("room_watch_log")
    .select("*")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as RoomWatchLogEntry[];
}

// For lib/notifications.ts's own enrichment pass (a type === "room_share"
// notification carries room_watch_log_id, see notify_on_room_watch_log in
// supabase/schema.sql) — one batched lookup instead of one query per
// notification.
export async function fetchRoomWatchLogEntriesByIds(ids: string[]): Promise<Map<string, RoomWatchLogEntry>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from("room_watch_log").select("*").in("id", ids);
  if (error) throw error;
  return new Map((data as RoomWatchLogEntry[]).map((e) => [e.id, e]));
}

export interface RoomWatchGroup {
  key: string;
  kind: "show" | "movie";
  title: string;
  imageUrl: string | null;
  tvmazeShowId?: number;
  tmdbId?: number;
  episodeCount: number;
  lastWatchedAt: string;
  // The individual log rows behind this group's count, oldest first — a
  // show's row expands to show exactly which episodes (app/rooms/[id].tsx),
  // each independently undoable. Not populated for movie groups — a movie
  // doesn't have sub-items the way a show's episodes do.
  entries: RoomWatchLogEntry[];
}

// Groups the flat log by show/movie — a binge session otherwise reads as a
// long run of near-identical lines ("Breaking Bad S1E1", "Breaking Bad
// S1E2", ...); one row per title with a count is what's actually useful on
// the room screen. Episode rows resolve their show's name/image through the
// same shared TVmaze cache every other screen already reads from
// (getCachedShow) — the log itself only stores ids (see the table's own
// comment in supabase/schema.sql).
export async function fetchGroupedRoomWatchLog(roomId: string): Promise<RoomWatchGroup[]> {
  const entries = await fetchRoomWatchLog(roomId);
  if (entries.length === 0) return [];

  const showIds = [
    ...new Set(entries.filter((e) => e.content_type === "episode" && e.tvmaze_show_id != null).map((e) => e.tvmaze_show_id!)),
  ];
  const shows = await Promise.all(
    showIds.map((id) =>
      getCachedShow(id, () => getShow(id)).catch(() => null)
    )
  );
  const showById = new Map(showIds.map((id, i) => [id, shows[i]]));

  const groups = new Map<string, RoomWatchGroup>();
  for (const e of entries) {
    const key = e.content_type === "episode" ? `show:${e.tvmaze_show_id}` : `movie:${e.tmdb_id}`;
    const existing = groups.get(key);
    if (existing) {
      existing.episodeCount += 1;
      if (e.created_at > existing.lastWatchedAt) existing.lastWatchedAt = e.created_at;
      existing.entries.push(e);
      continue;
    }
    if (e.content_type === "episode") {
      const show = showById.get(e.tvmaze_show_id!);
      groups.set(key, {
        key,
        kind: "show",
        title: show?.name ?? "...",
        imageUrl: show?.image?.medium ?? null,
        tvmazeShowId: e.tvmaze_show_id!,
        episodeCount: 1,
        lastWatchedAt: e.created_at,
        entries: [e],
      });
    } else {
      groups.set(key, {
        key,
        kind: "movie",
        title: e.movie_title ?? "...",
        imageUrl: e.movie_poster_path ? posterUrl(e.movie_poster_path, "w200") : null,
        tmdbId: e.tmdb_id!,
        episodeCount: 1,
        lastWatchedAt: e.created_at,
        entries: [e],
      });
    }
  }
  for (const g of groups.values()) {
    g.entries.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.number ?? 0) - (b.number ?? 0));
  }
  return [...groups.values()].sort((a, b) => (a.lastWatchedAt < b.lastWatchedAt ? 1 : -1));
}

// "We want to watch this together" — a lightweight shared queue, distinct
// from room_watch_log (what's already been watched together) and
// linked_tvmaze_show_id (a single show the room explicitly tracks
// progress on, set at creation/edit time). Any accepted member can add or
// remove their own entries; the owner can remove anyone's (see the RLS
// policies in supabase/schema.sql).
export interface RoomWatchlistEntry {
  id: string;
  room_id: string;
  added_by: string;
  content_type: "show" | "movie";
  tvmaze_show_id: number | null;
  tmdb_id: number | null;
  title: string;
  image_url: string | null;
  created_at: string;
}

export async function fetchRoomWatchlist(roomId: string): Promise<RoomWatchlistEntry[]> {
  const { data, error } = await supabase
    .from("room_watchlist")
    .select("*")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as RoomWatchlistEntry[];
}

// Plain insert, not upsert — the uniqueness constraints on this table
// (room_watchlist_show_unique/_movie_unique in supabase/schema.sql) are
// *partial* indexes (content_type = 'show'/'movie'), and Postgres only
// matches an upsert's ON CONFLICT target against a partial index when the
// same predicate is repeated there too, which PostgREST's onConflict
// option has no way to express — it silently produces a plain ON CONFLICT
// (room_id, tvmaze_show_id) that matches no real constraint and fails.
// Catching the resulting unique-violation (23505) here instead — already
// on the list, nothing to do — gets the same "add or no-op" behavior a
// working upsert would have.
// Also queues the show on every accepted member's own personal watchlist
// (add_show_to_watchlist_for_room — a plain "insert if missing," so anyone
// who already has this show in their list in any status, including
// already watched, is left untouched). Run after the room_watchlist insert
// itself succeeds/no-ops, not in parallel — no point fanning out to every
// member's list for something that turned out to already be on the room's
// own list and wasn't really just added.
export async function addShowToRoomWatchlist(roomId: string, show: TVMazeShow): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase.from("room_watchlist").insert({
    room_id: roomId,
    added_by: userId,
    content_type: "show",
    tvmaze_show_id: show.id,
    title: show.name,
    image_url: show.image?.medium ?? null,
  });
  if (error && error.code !== "23505") throw error;
  shareableRoomsCache.invalidate();

  const { error: fanoutError } = await supabase.rpc("add_show_to_watchlist_for_room", {
    p_room_id: roomId,
    p_tvmaze_show_id: show.id,
    p_show_name: show.name,
    p_show_image: show.image?.medium ?? null,
  });
  if (fanoutError) throw fanoutError;
}

export async function addMovieToRoomWatchlist(roomId: string, movie: TMDBSearchResult): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase.from("room_watchlist").insert({
    room_id: roomId,
    added_by: userId,
    content_type: "movie",
    tmdb_id: movie.id,
    title: movie.title,
    image_url: movie.poster_path,
  });
  if (error && error.code !== "23505") throw error;
  shareableRoomsCache.invalidate();

  const year = movie.release_date ? Number(movie.release_date.slice(0, 4)) : null;
  const { error: fanoutError } = await supabase.rpc("add_movie_to_watchlist_for_room", {
    p_room_id: roomId,
    p_tmdb_id: movie.id,
    p_title: movie.title,
    p_year: year,
    p_poster_path: movie.poster_path,
  });
  if (fanoutError) throw fanoutError;
}

// Which of the viewer's rooms already have this show/movie on their "Want
// to watch together" list — RLS on room_watchlist only returns rows of
// rooms the viewer belongs to. Used by components/AddToRoomSheet.tsx.
export async function fetchRoomIdsWithWatchlistItem(item: { showId?: number; tmdbId?: number }): Promise<Set<string>> {
  let query = supabase.from("room_watchlist").select("room_id");
  if (item.showId != null) query = query.eq("tvmaze_show_id", item.showId);
  else if (item.tmdbId != null) query = query.eq("tmdb_id", item.tmdbId);
  else return new Set();
  const { data, error } = await query;
  if (error) throw error;
  return new Set((data as { room_id: string }[]).map((r) => r.room_id));
}

// What each room is on right now, for the rooms list (app/rooms/index.tsx):
// the title of its most recent "watched together" entry, or its linked show
// when nothing has been shared yet. One query for every room; show names
// come from the shared TVmaze cache.
export async function fetchRoomsNowWatching(rooms: RoomWithMembers[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (rooms.length === 0) return result;
  const { data, error } = await supabase
    .from("room_watch_log")
    .select("room_id, content_type, tvmaze_show_id, movie_title, created_at")
    .in("room_id", rooms.map((r) => r.id))
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const latest = new Map<string, { showId: number | null; movieTitle: string | null }>();
  for (const row of data as { room_id: string; tvmaze_show_id: number | null; movie_title: string | null }[]) {
    if (!latest.has(row.room_id)) latest.set(row.room_id, { showId: row.tvmaze_show_id, movieTitle: row.movie_title });
  }
  for (const r of rooms) {
    if (!latest.has(r.id) && r.linked_tvmaze_show_id != null) latest.set(r.id, { showId: r.linked_tvmaze_show_id, movieTitle: null });
  }
  await Promise.all(
    [...latest].map(async ([roomId, { showId, movieTitle }]) => {
      if (showId != null) {
        const show = await getCachedShow(showId, () => getShow(showId)).catch(() => null);
        if (show) result.set(roomId, show.name);
      } else if (movieTitle) {
        result.set(roomId, movieTitle);
      }
    }),
  );
  return result;
}

export async function removeFromRoomWatchlist(entryId: string): Promise<void> {
  const { error } = await supabase.from("room_watchlist").delete().eq("id", entryId);
  if (error) throw error;
  shareableRoomsCache.invalidate();
}

// Undoes a "watched together" share — in case someone tapped it by
// mistake (see unmark_episodes_watched_for_room/unmark_movie_watched_
// for_room's own comment in supabase/schema.sql). Un-marks the whole
// group (every episode logged for this show in this room, not just the
// most recent share) as watched for every currently-accepted member, not
// just the caller — this is "undo what the room did," not a personal
// unwatch.
export async function unmarkWatchGroupForRoom(roomId: string, group: RoomWatchGroup): Promise<void> {
  if (group.kind === "show") {
    const { error } = await supabase.rpc("unmark_episodes_watched_for_room", {
      p_room_id: roomId,
      p_tvmaze_show_id: group.tvmazeShowId,
    });
    if (error) throw error;
  } else {
    const { error } = await supabase.rpc("unmark_movie_watched_for_room", {
      p_room_id: roomId,
      p_tmdb_id: group.tmdbId,
    });
    if (error) throw error;
  }
}

// Per-episode undo — narrower than unmarkWatchGroupForRoom above (which
// undoes every episode of a show at once); the room page's expanded
// per-episode list undoes one row at a time (see unmark_episode_watched_
// for_room's own comment in supabase/schema.sql).
export async function unmarkEpisodeFromRoom(roomId: string, tvmazeEpisodeId: number): Promise<void> {
  const { error } = await supabase.rpc("unmark_episode_watched_for_room", {
    p_room_id: roomId,
    p_tvmaze_episode_id: tvmazeEpisodeId,
  });
  if (error) throw error;
}

// Resolves a pending "did you rewatch this too?" notification (see
// confirm_room_rewatch's own comment in supabase/schema.sql) — surfaced
// when sharing an episode to the room that a target member already has
// marked watched, instead of silently bumping their count.
export async function respondToRewatchConfirm(confirmationId: string, confirmed: boolean): Promise<void> {
  const { error } = await supabase.rpc("confirm_room_rewatch", {
    p_confirmation_id: confirmationId,
    p_confirmed: confirmed,
  });
  if (error) throw error;
}
