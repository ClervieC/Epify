import { createContext, ReactNode, useContext, useEffect, useRef } from "react";
import { Animated, DimensionValue, StyleProp, View, ViewStyle } from "react-native";
import { radius, useColors } from "../lib/theme";
import { NATIVE_DRIVER } from "../lib/animations";

// Grey placeholder shapes shown while a screen loads, laid out like the
// content that's coming — calmer than a spinner, and the page doesn't jump
// when the real cards replace them. One shared pulse per SkeletonGroup so
// every block on screen breathes in sync instead of each on its own timer.

const PulseContext = createContext<Animated.Value | null>(null);
// Block/card colors for screens outside the app theme (the admin area's own
// dark palette, see lib/adminTheme.ts). Unset = the current app theme.
type SkeletonTone = { block: string; card: string };
const ToneContext = createContext<SkeletonTone | null>(null);

export function SkeletonGroup({
  children,
  style,
  tone,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: SkeletonTone;
}) {
  // Nested inside another group (e.g. poster rows inside the profile body):
  // reuse its pulse so everything still breathes in sync.
  const parent = useContext(PulseContext);
  const parentTone = useContext(ToneContext);
  const own = useRef(new Animated.Value(0.55)).current;
  const pulse = parent ?? own;
  useEffect(() => {
    if (parent) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 750, useNativeDriver: NATIVE_DRIVER }),
        Animated.timing(pulse, { toValue: 0.55, duration: 750, useNativeDriver: NATIVE_DRIVER }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [parent, pulse]);
  return (
    <PulseContext.Provider value={pulse}>
      <ToneContext.Provider value={tone ?? parentTone}>
        <View style={style} accessibilityRole="progressbar" accessibilityLabel="Loading">
          {children}
        </View>
      </ToneContext.Provider>
    </PulseContext.Provider>
  );
}

// Background for the card-shaped containers below (the grey blocks sit on it).
function useCardColor() {
  const colors = useColors();
  return useContext(ToneContext)?.card ?? colors.surface;
}

export function SkeletonBlock({
  width = "100%",
  height,
  borderRadius = radius.sm,
  style,
}: {
  width?: DimensionValue;
  height?: DimensionValue;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const pulse = useContext(PulseContext);
  const tone = useContext(ToneContext);
  return (
    <Animated.View
      style={[
        { width, height, borderRadius, backgroundColor: tone?.block ?? colors.border, opacity: pulse ?? 0.8 },
        style,
      ]}
    />
  );
}

// Same card as the Movies tab's rows and the Shows tab's EpisodeRow: poster
// flush left at full height, text, the check on the right.
export function SkeletonMovieRow() {
  const cardColor = useCardColor();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        height: 104,
        backgroundColor: cardColor,
        borderRadius: radius.md,
        overflow: "hidden",
        marginBottom: 12,
      }}
    >
      <SkeletonBlock width={74} height="100%" borderRadius={0} />
      <View style={{ flex: 1, gap: 8, padding: 12 }}>
        <SkeletonBlock width="70%" height={14} />
        <SkeletonBlock width="25%" height={12} />
        <SkeletonBlock width="45%" height={11} />
      </View>
      <SkeletonBlock width={26} height={26} borderRadius={13} style={{ marginRight: 14 }} />
    </View>
  );
}

export function SkeletonMovieRowList({ count = 6 }: { count?: number }) {
  return (
    <SkeletonGroup style={{ padding: 16 }}>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonMovieRow key={i} />
      ))}
    </SkeletonGroup>
  );
}

// The Movies tab's poster grid (MovieCard's 110:155 poster + title line).
export function SkeletonPosterGrid({ columns, rows = 3 }: { columns: number; rows?: number }) {
  return (
    <SkeletonGroup style={{ padding: 16, paddingTop: 24 }}>
      <SkeletonBlock width={56} height={22} borderRadius={radius.pill} style={{ marginBottom: 12 }} />
      {Array.from({ length: rows }, (_, r) => (
        <View key={r} style={{ flexDirection: "row", gap: 12, marginBottom: 20 }}>
          {Array.from({ length: columns }, (_, c) => (
            <View key={c} style={{ flex: 1, gap: 8 }}>
              <SkeletonBlock style={{ aspectRatio: 110 / 155 }} borderRadius={radius.md} />
              <SkeletonBlock width="80%" height={11} />
            </View>
          ))}
        </View>
      ))}
    </SkeletonGroup>
  );
}

// Titled horizontal poster rows — Explore's categories, the profile's
// shelves (favorites, lists…).
export function SkeletonPosterRows({
  sections = 3,
  posterWidth = 110,
  padded = true,
}: {
  sections?: number;
  posterWidth?: number;
  padded?: boolean;
}) {
  return (
    <SkeletonGroup style={padded ? { paddingHorizontal: 16, paddingTop: 12 } : undefined}>
      {Array.from({ length: sections }, (_, s) => (
        <View key={s} style={{ marginBottom: 24 }}>
          <SkeletonBlock width={140} height={16} style={{ marginBottom: 12 }} />
          <View style={{ flexDirection: "row", gap: 12, overflow: "hidden" }}>
            {Array.from({ length: 6 }, (_, i) => (
              <View key={i} style={{ width: posterWidth, gap: 8 }}>
                <SkeletonBlock height={posterWidth * (155 / 110)} borderRadius={radius.md} />
                <SkeletonBlock width="75%" height={11} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </SkeletonGroup>
  );
}

// Generic list rows: a thumbnail (round for people, rounded-square for
// posters/rooms) and two lines of text. Search results, the Social feed,
// the rooms list, a room's sections.
export function SkeletonListRows({
  count = 6,
  thumb = "round",
  thumbSize = 44,
  card = false,
  style,
  tone,
}: {
  count?: number;
  thumb?: "round" | "square" | "poster";
  thumbSize?: number;
  card?: boolean;
  style?: StyleProp<ViewStyle>;
  tone?: SkeletonTone;
}) {
  const cardColor = useCardColor();
  const thumbW = thumbSize;
  const thumbH = thumb === "poster" ? Math.round(thumbSize * 1.42) : thumbSize;
  return (
    <SkeletonGroup style={style ?? { padding: 16 }} tone={tone}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={[
            { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: card ? 10 : 18 },
            card && { backgroundColor: cardColor, borderRadius: radius.md, padding: 12 },
          ]}
        >
          <SkeletonBlock
            width={thumbW}
            height={thumbH}
            borderRadius={thumb === "round" ? thumbW / 2 : radius.sm}
          />
          <View style={{ flex: 1, gap: 8 }}>
            {/* Slightly varied widths so the list doesn't look stamped. */}
            <SkeletonBlock width={`${60 + ((i * 17) % 30)}%`} height={13} />
            <SkeletonBlock width={`${30 + ((i * 11) % 25)}%`} height={11} />
          </View>
        </View>
      ))}
    </SkeletonGroup>
  );
}

// The profile under its header: follower counts, the stat cards, then
// poster shelves.
export function SkeletonProfileBody() {
  const cardColor = useCardColor();
  return (
    <SkeletonGroup style={{ paddingHorizontal: 16, paddingTop: 8 }}>
      <View style={{ flexDirection: "row", gap: 24, marginBottom: 20 }}>
        <SkeletonBlock width={70} height={30} />
        <SkeletonBlock width={70} height={30} />
      </View>
      <View style={{ flexDirection: "row", gap: 10, marginBottom: 28 }}>
        {Array.from({ length: 3 }, (_, i) => (
          <View
            key={i}
            style={{ flex: 1, gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: cardColor }}
          >
            <SkeletonBlock width="50%" height={20} />
            <SkeletonBlock width="80%" height={11} />
          </View>
        ))}
      </View>
      <SkeletonPosterRows sections={2} padded={false} />
    </SkeletonGroup>
  );
}

// A room's page: hero (emoji tile, name, meta), the stats strip, the
// action buttons, then list sections.
export function SkeletonRoomDetail() {
  const colors = useColors();
  const cardColor = useCardColor();
  return (
    <SkeletonGroup style={{ flex: 1, backgroundColor: colors.background }}>
      <SkeletonBlock height={240} borderRadius={0} />
      <View style={{ paddingHorizontal: 16, gap: 10 }}>
        <SkeletonBlock width={72} height={72} borderRadius={radius.pill} style={{ marginTop: -36 }} />
        <SkeletonBlock width="60%" height={26} />
        <SkeletonBlock width="40%" height={13} />
        <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
          <SkeletonBlock height={44} borderRadius={radius.md} style={{ flex: 1 }} />
          <SkeletonBlock height={44} borderRadius={radius.md} style={{ flex: 1 }} />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-around", marginTop: 14, marginBottom: 14 }}>
          <SkeletonBlock width={60} height={14} />
          <SkeletonBlock width={60} height={14} />
          <SkeletonBlock width={60} height={14} />
        </View>
        {Array.from({ length: 3 }, (_, i) => (
          <View
            key={i}
            style={{ flexDirection: "row", height: 96, borderRadius: radius.md, overflow: "hidden", backgroundColor: cardColor, marginBottom: 2 }}
          >
            <SkeletonBlock width={68} height={96} borderRadius={0} />
            <View style={{ flex: 1, padding: 12, gap: 7, justifyContent: "center" }}>
              <SkeletonBlock width="60%" height={14} />
              <SkeletonBlock width="35%" height={11} />
            </View>
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

// A show's detail page: hero image, title + meta, tab bar, episode rows.
export function SkeletonShowDetail() {
  const colors = useColors();
  return (
    <SkeletonGroup style={{ flex: 1, backgroundColor: colors.background }}>
      <SkeletonBlock height={320} borderRadius={0} />
      <View style={{ padding: 16, gap: 10 }}>
        <SkeletonBlock width="65%" height={26} />
        <SkeletonBlock width="40%" height={13} />
        <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
          <SkeletonBlock width={110} height={36} borderRadius={radius.pill} />
          <SkeletonBlock width={110} height={36} borderRadius={radius.pill} />
        </View>
        <View style={{ flexDirection: "row", gap: 24, marginTop: 14, marginBottom: 6 }}>
          <SkeletonBlock width={80} height={14} />
          <SkeletonBlock width={80} height={14} />
        </View>
        {Array.from({ length: 5 }, (_, i) => (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}>
            <View style={{ flex: 1, gap: 7 }}>
              <SkeletonBlock width="55%" height={13} />
              <SkeletonBlock width="30%" height={11} />
            </View>
            <SkeletonBlock width={26} height={26} borderRadius={13} />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

// A few lines of running text (an overview, a bio). The last line is
// shorter, like the end of a real paragraph.
export function SkeletonParagraph({ lines = 4, style }: { lines?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <SkeletonGroup style={[{ gap: 8 }, style]}>
      {Array.from({ length: lines }, (_, i) => (
        <SkeletonBlock key={i} width={i === lines - 1 ? "55%" : "100%"} height={12} />
      ))}
    </SkeletonGroup>
  );
}

// An episode's or a movie's detail page: hero image, title, meta, a couple
// of buttons, then the overview.
export function SkeletonDetailPage({ heroHeight = 300 }: { heroHeight?: number }) {
  const colors = useColors();
  return (
    <SkeletonGroup style={{ flex: 1, backgroundColor: colors.background }}>
      <SkeletonBlock height={heroHeight} borderRadius={0} />
      <View style={{ padding: 16, gap: 10 }}>
        <SkeletonBlock width="70%" height={26} />
        <SkeletonBlock width="35%" height={13} />
        <View style={{ flexDirection: "row", gap: 10, marginTop: 6, marginBottom: 14 }}>
          <SkeletonBlock width={120} height={38} borderRadius={radius.pill} />
          <SkeletonBlock width={120} height={38} borderRadius={radius.pill} />
        </View>
        <SkeletonBlock width={110} height={16} style={{ marginBottom: 4 }} />
        <SkeletonParagraph lines={5} />
      </View>
    </SkeletonGroup>
  );
}

// Someone else's profile: avatar + name + follow button, then the same body
// as your own profile.
export function SkeletonUserProfile() {
  const colors = useColors();
  return (
    <SkeletonGroup style={{ flex: 1, backgroundColor: colors.background, paddingTop: 56 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, marginBottom: 20 }}>
        <SkeletonBlock width={72} height={72} borderRadius={36} />
        <View style={{ flex: 1, gap: 8 }}>
          <SkeletonBlock width="50%" height={20} />
          <SkeletonBlock width={96} height={30} borderRadius={radius.pill} />
        </View>
      </View>
      <SkeletonProfileBody />
    </SkeletonGroup>
  );
}

// An actor's page: photo + name, biography, then their credits as posters.
export function SkeletonPerson() {
  return (
    <SkeletonGroup style={{ padding: 16 }}>
      <View style={{ flexDirection: "row", gap: 16, marginBottom: 20 }}>
        <SkeletonBlock width={100} height={140} borderRadius={radius.md} />
        <View style={{ flex: 1, gap: 10, justifyContent: "center" }}>
          <SkeletonBlock width="70%" height={22} />
          <SkeletonBlock width="40%" height={12} />
        </View>
      </View>
      <SkeletonParagraph lines={5} style={{ marginBottom: 28 }} />
      <SkeletonPosterRows sections={1} padded={false} />
    </SkeletonGroup>
  );
}

// Stat/recap/streak screens: a big headline card, a grid of smaller stat
// cards, then a taller chart-like card.
export function SkeletonStats() {
  const cardColor = useCardColor();
  const card = { backgroundColor: cardColor, borderRadius: radius.lg, padding: 16, gap: 10 } as const;
  return (
    <SkeletonGroup style={{ padding: 16, gap: 12 }}>
      <View style={card}>
        <SkeletonBlock width="40%" height={14} />
        <SkeletonBlock width="60%" height={34} />
        <SkeletonBlock width="50%" height={12} />
      </View>
      {[0, 1].map((r) => (
        <View key={r} style={{ flexDirection: "row", gap: 12 }}>
          {[0, 1].map((c) => (
            <View key={c} style={[card, { flex: 1 }]}>
              <SkeletonBlock width="45%" height={24} />
              <SkeletonBlock width="75%" height={11} />
            </View>
          ))}
        </View>
      ))}
      <View style={card}>
        <SkeletonBlock width="35%" height={14} />
        <SkeletonBlock height={140} borderRadius={radius.md} />
      </View>
    </SkeletonGroup>
  );
}

// A ticket/report conversation: the original message, then replies
// alternating sides like chat bubbles.
export function SkeletonThread({ tone }: { tone?: SkeletonTone }) {
  return (
    <SkeletonGroup style={{ padding: 16, gap: 14 }} tone={tone}>
      <ThreadOpening />
      {[false, true, false].map((mine, i) => (
        <View key={i} style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
          <SkeletonBlock width={mine ? "62%" : "70%"} height={i === 1 ? 46 : 62} borderRadius={radius.lg} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

function ThreadOpening() {
  const cardColor = useCardColor();
  return (
    <View style={{ backgroundColor: cardColor, borderRadius: radius.md, padding: 14, gap: 8, marginBottom: 6 }}>
      <SkeletonBlock width="45%" height={14} />
      <SkeletonParagraph lines={3} />
    </View>
  );
}

// Episode checklist rows (a season's episodes inside a sheet).
export function SkeletonEpisodeList({ count = 5 }: { count?: number }) {
  return (
    <SkeletonGroup style={{ gap: 14, paddingVertical: 12 }}>
      <SkeletonBlock width={90} height={14} />
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <SkeletonBlock width={22} height={22} borderRadius={11} />
          <SkeletonBlock width={`${50 + ((i * 13) % 35)}%`} height={12} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

// A horizontal strip of avatars with names (pick-someone rows in sheets).
export function SkeletonAvatarStrip({ count = 5 }: { count?: number }) {
  return (
    <SkeletonGroup style={{ flexDirection: "row", gap: 16, paddingVertical: 12, overflow: "hidden" }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ alignItems: "center", gap: 6 }}>
          <SkeletonBlock width={52} height={52} borderRadius={26} />
          <SkeletonBlock width={44} height={10} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

export type { SkeletonTone };
