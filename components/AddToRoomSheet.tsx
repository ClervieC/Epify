import { useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Sheet } from "./Sheet";
import { RoomBadge } from "./RoomBadge";
import { SkeletonListRows } from "./Skeleton";
import { useColors, radius, type, Colors } from "../lib/theme";
import { useLanguage } from "../lib/i18n";
import { alert } from "../lib/alert";
import { getCurrentUserId } from "../lib/supabase";
import type { TVMazeShow } from "../lib/tvmaze";
import type { TMDBSearchResult } from "../lib/tmdb";
import {
  fetchMyRooms,
  fetchRoomIdsWithWatchlistItem,
  addShowToRoomWatchlist,
  addMovieToRoomWatchlist,
  RoomWithMembers,
} from "../lib/rooms";

export type AddToRoomTarget = { kind: "show"; show: TVMazeShow } | { kind: "movie"; movie: TMDBSearchResult };

interface AddToRoomSheetProps {
  visible: boolean;
  onClose: () => void;
  target: AddToRoomTarget;
}

// Puts a show or movie on one of the viewer's rooms' "Want to watch
// together" list straight from its own detail page, instead of having to
// open the room and search for it there (AddToWatchlistSheet).
export function AddToRoomSheet({ visible, onClose, target }: AddToRoomSheetProps) {
  const colors = useColors();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { t } = useLanguage();
  const router = useRouter();
  const [rooms, setRooms] = useState<RoomWithMembers[] | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [addingId, setAddingId] = useState<string | null>(null);

  const showId = target.kind === "show" ? target.show.id : undefined;
  const tmdbId = target.kind === "movie" ? target.movie.id : undefined;

  useEffect(() => {
    if (!visible) return;
    let active = true;
    (async () => {
      const [uid, mine, already] = await Promise.all([
        getCurrentUserId(),
        fetchMyRooms(),
        fetchRoomIdsWithWatchlistItem({ showId, tmdbId }).catch(() => new Set<string>()),
      ]);
      if (!active) return;
      const now = Date.now();
      setRooms(
        mine.filter(
          (r) =>
            r.members.some((m) => m.user_id === uid && m.status === "accepted") &&
            (!r.expires_at || new Date(r.expires_at).getTime() > now),
        ),
      );
      setAddedIds(already);
    })().catch(() => active && setRooms([]));
    return () => {
      active = false;
    };
  }, [visible, showId, tmdbId]);

  async function add(room: RoomWithMembers) {
    if (addedIds.has(room.id) || addingId) return;
    setAddingId(room.id);
    try {
      if (target.kind === "show") await addShowToRoomWatchlist(room.id, target.show);
      else await addMovieToRoomWatchlist(room.id, target.movie);
      setAddedIds((prev) => new Set(prev).add(room.id));
    } catch {
      alert(t.rooms.addToRoom, t.rooms.addToRoomFailed);
    } finally {
      setAddingId(null);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose}>
      <Text style={styles.title}>{t.rooms.addToRoomTitle}</Text>
      <Text style={styles.subtitle}>{t.rooms.addToRoomDesc}</Text>
      {rooms === null ? (
        <SkeletonListRows count={3} thumb="round" thumbSize={40} style={{}} />
      ) : rooms.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>{t.rooms.noRoomsToAdd}</Text>
          <Pressable
            style={styles.createBtn}
            onPress={() => {
              onClose();
              router.push("/rooms");
            }}
            accessibilityRole="button"
          >
            <Text style={styles.createBtnText}>{t.rooms.createRoom}</Text>
          </Pressable>
        </View>
      ) : (
        rooms.map((room) => {
          const added = addedIds.has(room.id);
          const members = room.members.filter((m) => m.status === "accepted").length;
          return (
            <Pressable
              key={room.id}
              style={styles.row}
              onPress={() => add(room)}
              disabled={added}
              accessibilityRole="button"
              accessibilityLabel={room.name}
            >
              <RoomBadge name={room.name} emoji={room.emoji} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={styles.roomName} numberOfLines={1}>
                  {room.name}
                </Text>
                <Text style={styles.roomMeta}>{t.rooms.membersCount(members)}</Text>
              </View>
              {addingId === room.id ? (
                <ActivityIndicator color={colors.accent} />
              ) : added ? (
                <View style={styles.addedPill}>
                  <Ionicons name="checkmark" size={14} color={colors.green} />
                  <Text style={styles.addedText}>{t.rooms.alreadyInRoom}</Text>
                </View>
              ) : (
                <Ionicons name="add-circle-outline" size={26} color={colors.accent} />
              )}
            </Pressable>
          );
        })
      )}
    </Sheet>
  );
}

function createStyles(colors: Colors) {
  return StyleSheet.create({
    title: { fontSize: type.subtitle, fontWeight: "800", color: colors.text, marginBottom: 4 },
    subtitle: { fontSize: type.bodySm, color: colors.textMuted, marginBottom: 12 },
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
    roomName: { fontWeight: "700", fontSize: type.body, color: colors.text },
    roomMeta: { fontSize: type.caption, color: colors.textMuted, marginTop: 1 },
    addedPill: { flexDirection: "row", alignItems: "center", gap: 4 },
    addedText: { fontSize: type.caption, fontWeight: "700", color: colors.green },
    empty: { alignItems: "center", gap: 12, paddingVertical: 16 },
    emptyText: { fontSize: type.bodySm, color: colors.textMuted },
    createBtn: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: radius.pill, backgroundColor: colors.accent },
    createBtnText: { color: colors.onAccent, fontWeight: "800", fontSize: type.bodySm },
  });
}
