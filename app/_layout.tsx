import { useEffect, useRef } from "react";
import { View } from "react-native";
import { Stack, useGlobalSearchParams, usePathname, useRootNavigationState, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { initAds } from "../lib/adsInit";
import { startVersionCheck } from "../lib/versionCheck";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { NotificationsProvider } from "../context/NotificationsContext";
import { ActivityProvider } from "../context/ActivityContext";
import { NetworkProvider } from "../context/NetworkContext";
import { RewatchPromptProvider } from "../context/RewatchPromptContext";
import { PreviousEpisodesPromptProvider } from "../context/PreviousEpisodesPromptContext";
import { AddToListPromptProvider } from "../context/AddToListPromptContext";
import { BadgeUnlockProvider } from "../context/BadgeUnlockContext";
import { LanguageProvider } from "../lib/i18n";
import { ThemeProvider, useThemeMode } from "../lib/theme";
import { AppSplash } from "../components/AppSplash";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { OfflineBanner } from "../components/OfflineBanner";
import { NewMonthRecapToast } from "../components/NewMonthRecapToast";
import { WatchActivityPrompt } from "../components/WatchActivityPrompt";
import { PullToRefresh } from "../components/PullToRefresh";
import { BottomTabBar, getLastTab, useAdminAlerts } from "../components/BottomTabBar";
import { switchTabFromStack } from "../lib/tabHistory";
import { useNotifications } from "../context/NotificationsContext";
import { useActivityUnseen } from "../context/ActivityContext";
import * as Sentry from '@sentry/react-native';

Sentry.init({
  dsn: 'https://03cff4521aa786cbcb584bdbedcd77f2@o4511932189114368.ingest.de.sentry.io/4511932194488400',

  // Off on purpose (GDPR): with it on, every event carries the user's IP
  // address and request data. Crash reports don't need either to be useful.
  // See https://docs.sentry.io/platforms/react-native/data-management/data-collected/
  sendDefaultPii: false,

  // Enable Logs
  enableLogs: true,

  // Session Replay records the screen, which here means emails, usernames,
  // support messages and avatars — so everything textual or visual is masked
  // explicitly rather than relying on the SDK's defaults staying the same.
  // Only sessions that actually hit an error are kept; the 10% random
  // sampling of normal sessions is gone, there's no need to record users
  // who never hit a bug.
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1,
  integrations: [
    Sentry.mobileReplayIntegration({ maskAllText: true, maskAllImages: true, maskAllVectors: true }),
    Sentry.feedbackIntegration(),
  ],

  // uncomment the line below to enable Spotlight (https://spotlightjs.com)
  // spotlight: __DEV__,
});

// Keeps the native splash screen (configured via the expo-splash-screen
// config plugin in app.json) visible until the JS AppSplash overlay below
// is ready to take over. Called eagerly at module scope — per Expo's
// guidance — so it can't lose the race against the native auto-hide.
SplashScreen.preventAutoHideAsync();

// The tab bar under every screen pushed on top of (tabs) — show, movie,
// profile, room, settings… — which used to drop it entirely. Tapping a tab
// unwinds back to the tabs navigator on that tab rather than pushing a
// second copy of it onto the stack, keeping the path just left for when its
// own tab is picked again (lib/tabHistory.ts).
function GlobalTabBar() {
  const rootState = useRootNavigationState();
  const { unreadCount } = useNotifications();
  const { hasUnseen } = useActivityUnseen();
  const hasAdminAlerts = useAdminAlerts();
  return (
    <BottomTabBar
      active={getLastTab()}
      unreadCount={unreadCount}
      hasUnseenActivity={hasUnseen}
      hasAdminAlerts={hasAdminAlerts}
      onPress={(name) => switchTabFromStack(rootState, getLastTab(), name)}
    />
  );
}

// Screens that keep no bar: (tabs) draws its own, the signed-out /
// onboarding flows have nowhere to go yet, and episode/[id] opens as a modal
// over the page it came from — a tab bar under a modal reads as broken.
const NO_GLOBAL_TAB_BAR = new Set(["(tabs)", "(auth)", "onboarding", "choose-username", "episode"]);

function RootNavigation() {
  const { session, loading, dataReady, setDataReady, needsOnboarding, needsUsername } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const nativeSplashHidden = useRef(false);
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const searchParams = useGlobalSearchParams();
  // Where a logged-out visitor was headed (a shared show/episode link — see
  // lib/share.ts) before being bounced to login, so logging in lands them
  // there instead of on the Shows tab.
  const redirectAfterLogin = useRef<{ pathname: string; params: Record<string, string> } | null>(null);

  useEffect(() => {
    if (loading) return;
    const inAuthGroup = segments[0] === "(auth)";
    // Terms/Privacy stay reachable whether or not you're logged in — app
    // stores expect a privacy policy link that doesn't require an account,
    // and it's a reasonable thing to want to check before signing up.
    const isLegalRoute = segments[0] === "legal";
    const isOnboardingRoute = segments[0] === "onboarding";
    const isUsernameRoute = segments[0] === "choose-username";

    if (!session && !inAuthGroup && !isLegalRoute) {
      if (pathname !== "/" && !isOnboardingRoute) {
        const params: Record<string, string> = {};
        // Global params also include the route's own dynamic segments (the
        // [id] of /episode/[id]), already baked into pathname — only the
        // real query string (showId) needs carrying over.
        for (const [k, v] of Object.entries(searchParams)) {
          if (typeof v === "string" && !(segments as string[]).includes(`[${k}]`)) params[k] = v;
        }
        redirectAfterLogin.current = { pathname, params };
      }
      router.replace("/(auth)/login");
    } else if (session && inAuthGroup) {
      const target = redirectAfterLogin.current;
      redirectAfterLogin.current = null;
      if (needsOnboarding) router.replace("/onboarding");
      else if (needsUsername) router.replace("/choose-username");
      else if (target) router.replace({ pathname: target.pathname as never, params: target.params });
      else router.replace("/(tabs)");
    } else if (session && needsOnboarding && !isOnboardingRoute && !isLegalRoute) {
      router.replace("/onboarding");
    } else if (session && needsOnboarding === false && needsUsername && !isUsernameRoute && !isLegalRoute) {
      // Right after the intro, never before it — see app/choose-username.tsx.
      router.replace("/choose-username");
    } else if (session && needsUsername === false && isUsernameRoute) {
      router.replace("/(tabs)");
    }
  }, [session, loading, segments, needsOnboarding, needsUsername]);

  // Universal fallback for the splash gate below: the Shows tab's own
  // loadData() (app/(tabs)/index.tsx) normally flips dataReady itself, but
  // only mounts/runs when the Shows tab is the one actually focused. A deep
  // link or refresh landing straight on any other route while
  // authenticated — another tab (Profile, Movies, Explore), or a route
  // entirely outside the (tabs) group like /admin, show/[id], notifications
  // — never mounts the Shows tab, so that signal would never fire and the
  // splash (a full-screen, high-zIndex overlay — see AppSplash) would stay
  // up forever, silently blocking every click behind it. This runs for
  // every route, so it covers all of those; harmless if the Shows tab
  // already set it (setDataReady is idempotent).
  useEffect(() => {
    if (session && !loading) setDataReady(true);
  }, [session, loading, setDataReady]);

  // Covers both a cold start/refresh (still checking the session) and the
  // moment right after login (session is known but the Shows tab hasn't
  // finished its first load of tracked shows yet) — see dataReady in
  // AuthContext and app/(tabs)/index.tsx.
  const showSplash = loading || (!!session && !dataReady);

  // Fire the native-splash handoff at the same point AppSplash starts its
  // own fade-out, so there's no gap/flash between the native splash and the
  // JS one — this only ever transitions true -> false, once.
  useEffect(() => {
    if (!showSplash && !nativeSplashHidden.current) {
      nativeSplashHidden.current = true;
      SplashScreen.hideAsync();
    }
  }, [showSplash]);

  return (
    <>
      {/* contentStyle's paddingTop is the same fix as (tabs)/_layout.tsx's
          own sceneStyle one, applied here for every OTHER screen — almost
          none of them use useSafeAreaInsets for their own top padding
          either, each just had a small fixed value tuned for when the OS
          reserved the status bar outside the page entirely. viewport-fit=
          cover (public/index.html) now extends every screen's rendering
          behind the status bar/Dynamic Island on iOS standalone, so
          without this their title/content rendered straight under it
          instead of below it (found live, on Profile first, but it was
          never specific to Profile). (tabs) is excluded — it already
          applies insets.top itself, once, across all 5 tabs; applying it
          here too would double it. The four screens with a full-bleed
          hero image behind their own back button (show/episode/movie
          detail) are also excluded — that image is *meant* to extend
          behind the status bar, so they get insets.top added to their own
          back-button/title row's position instead (see each one's own
          heroTopRow/loadingBackBtn style), not to the whole screen. */}
      <View style={{ flex: 1 }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { paddingTop: insets.top } }}>
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(tabs)" options={{ contentStyle: { paddingTop: 0 } }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="choose-username" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="show/[id]" options={{ headerShown: false, contentStyle: { paddingTop: 0 } }} />
          <Stack.Screen
            name="episode/[id]"
            options={{ headerShown: false, presentation: "modal", contentStyle: { paddingTop: 0 } }}
          />
          <Stack.Screen name="movie/[id]" options={{ headerShown: false, contentStyle: { paddingTop: 0 } }} />
          <Stack.Screen name="movie/tmdb/[id]" options={{ headerShown: false, contentStyle: { paddingTop: 0 } }} />
          <Stack.Screen name="person/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="users/search" options={{ headerShown: false }} />
          <Stack.Screen name="users/[id]/index" options={{ headerShown: false }} />
          <Stack.Screen name="users/[id]/list" options={{ headerShown: false }} />
          <Stack.Screen name="browse" options={{ headerShown: false }} />
          <Stack.Screen name="connections/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="notifications" options={{ headerShown: false }} />
          <Stack.Screen name="rooms/index" options={{ headerShown: false }} />
          <Stack.Screen name="rooms/[id]" options={{ headerShown: false, contentStyle: { paddingTop: 0 } }} />
          <Stack.Screen name="reports/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="legal/terms" options={{ headerShown: false }} />
          <Stack.Screen name="legal/privacy" options={{ headerShown: false }} />
          <Stack.Screen name="admin/index" options={{ headerShown: false }} />
          <Stack.Screen name="admin/support/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="admin/reports/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="stats/shows" options={{ headerShown: false }} />
          <Stack.Screen name="recap" options={{ headerShown: false }} />
          <Stack.Screen name="support" options={{ headerShown: false }} />
          <Stack.Screen name="support/[id]" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ headerShown: false }} />
          <Stack.Screen name="whatsnew" options={{ headerShown: false }} />
          <Stack.Screen name="streaks" options={{ headerShown: false }} />
        </Stack>
      </View>
      {session && !showSplash && segments.length > 0 && !NO_GLOBAL_TAB_BAR.has(segments[0]) && <GlobalTabBar />}
      <AppSplash visible={showSplash} />
      <OfflineBanner />
      {/* Deliberately NOT mounted on the Shows tab (where NewVersionToast
          lives) — that tab/screen actually mounts several times in quick
          succession during the auth-settling boot sequence (initial route
          resolution, then the real one once session/dataReady land), each
          one a fresh component instance with its own local `visible`
          state. A toast fired on an early, still-hidden-behind-AppSplash
          mount never reaches the user, and by the time the final settled
          mount runs, its own check already finds "seen" (written by that
          earlier mount) and skips showing anything at all — confirmed by
          instrumenting it. RootNavigation itself only mounts once per real
          app session regardless of that dance. Gated on session too, not
          just !showSplash — without it this fired on the login screen
          itself (showSplash clears there too, independent of being
          authenticated), burning the "seen" marker before the user had
          even reached any real content. */}
      {!showSplash && session && <NewMonthRecapToast />}
      {/* Gated on !needsOnboarding, unlike NewMonthRecapToast above — a
          brand new account gets this exact question as its own onboarding
          step instead (see app/onboarding.tsx's watchActivity step), and
          without this guard the two would race/double-ask while session
          exists but onboarding hasn't finished yet. */}
      {!showSplash && session && !needsOnboarding && <WatchActivityPrompt />}
    </>
  );
}

function ThemedStatusBar() {
  const { resolvedScheme } = useThemeMode();
  // expo-status-bar's "dark"/"light" name the *content* color, which is the
  // inverse of the background scheme — a dark background needs light text.
  return <StatusBar style={resolvedScheme === "dark" ? "light" : "dark"} />;
}

export default Sentry.wrap(function RootLayout() {
  useEffect(() => {
    initAds();
    startVersionCheck();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <ThemeProvider>
            <NetworkProvider>
              <AuthProvider>
                <LanguageProvider>
                  <NotificationsProvider>
                    <ActivityProvider>
                      <View style={{ flex: 1 }}>
                        <RewatchPromptProvider>
                          <PreviousEpisodesPromptProvider>
                            <AddToListPromptProvider>
                              <BadgeUnlockProvider>
                                <PullToRefresh>
                                  <RootNavigation />
                                </PullToRefresh>
                              </BadgeUnlockProvider>
                            </AddToListPromptProvider>
                          </PreviousEpisodesPromptProvider>
                        </RewatchPromptProvider>
                      </View>
                    </ActivityProvider>
                  </NotificationsProvider>
                </LanguageProvider>
              </AuthProvider>
            </NetworkProvider>
            <ThemedStatusBar />
          </ThemeProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
});
