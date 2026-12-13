// Import first so Sentry.init() runs (and installs its global handler) before
// any other module side-effect — notably posthog-client's analytics init and the
// worklet-serialization global-error-capture install, which must wrap Sentry's
// handler, not the other way round.
import { wrapWithSentry } from './lib/sentry';
// Import second: calls Observe.configure() at module scope. It MUST have run
// before the first screen mounts — expo-observe's router integration reads
// isInitialized() when a screen mounts and throws if it changes afterwards — so
// this cannot become a hook or an effect. See observe-bootstrap.ts.
import './lib/observe-bootstrap';
import { loadIntegrationSmoke } from './dev/integration/load';
import { NavigationScopePublisher } from './components/navigation/NavigationScopePublisher';
import { LogbookDeleteProvider } from './providers/logbook-delete-provider';
import { markStartup } from './lib/profiling/startup-profile';
import { initializeUserDataExportDownloads } from './lib/user-data-export-download';
import { startHoldShapeSystemDefaultSync } from './lib/hold-shape-system-default';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useMemo, useState, type ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { getPlayerRouteAnimation } from './lib/player-route-animation';
import { RootNavigationStack } from './components/navigation/RootNavigationStack';
import {
  createClimbRouteAnimation,
  createClimbUsesModalCard,
} from './components/create-climb/create-climb-presentation';
// Navigation theme comes from expo-router's vendored React Navigation. Expo
// SDK 57's expo-router is not compatible with a separately-installed
// @react-navigation/* package, so import these from `expo-router` directly.
import { Stack, SplashScreen } from 'expo-router';
import * as Updates from 'expo-updates';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@expo/ui/community/bottom-sheet';
import { ObserveRoot } from 'expo-observe';
import { QueryProvider } from './providers/query-provider';
import { ThemeProvider } from './providers/theme-provider';
import { ThemedNavigation } from './providers/navigation-theme-provider';
import { MaterialThemeProvider } from './providers/material-theme-provider';
import { DialogProvider } from './providers/dialog-provider';
import { AuthProvider } from './providers/auth-provider';
import { I18nProvider } from './providers/i18n-provider';
import { BluetoothProviderWrapper } from './providers/bluetooth-provider-wrapper';
import { RogueTimerProvider } from './providers/rogue-timer-provider';
import { ToastProvider } from './providers/toast-provider';
import { ToastOffsetPublisher } from './components/ToastOffsetPublisher';
import { QueueProvider } from './providers/queue-provider';
import { QueueSnackbarProvider } from './providers/queue-snackbar-provider';
import { DrawerHostProvider } from './providers/drawer-host-provider';
import { BleControlSheetProvider } from './providers/ble-control-sheet-provider';
import { DeepLinkProvider } from './providers/deep-link-provider';
import { ShareTargetProvider } from './providers/share-target-provider';
import { TabBarHeightProvider } from './providers/tab-bar-height-provider';
import { BottomChromeMetricsProvider } from './hooks/use-bottom-chrome-metrics';
import { FeatureFlagsProvider, type FeatureFlags } from './providers/feature-flags-provider';
import { ConsentProvider } from './providers/consent-provider';
import { ConsentGate } from './components/onboarding/ConsentGate';
import { useObserveRuntimeConfig } from './hooks/use-observe-runtime-config';
import { MobileBoardPresenceProvider } from './providers/board-presence-provider';
import { SheetPresentationProvider } from './providers/sheet-presentation-provider';
import { PartyProfileProvider } from './providers/party-profile-provider';
import { DatabaseProvider } from './providers/database-provider';
import { LaunchReadyProvider } from './providers/launch-ready-context';
import { ConnectionSettingsProvider } from './providers/connection-settings-provider';
import { FavoritesProvider } from './providers/favorites-provider';
import { PlaylistsProvider } from './providers/playlists-provider';
import { BoardAdapterWrapper } from './providers/board-adapter';
import { PlaylistsAdapterWrapper } from './providers/playlists-adapter';
import { BoardProvider } from '@boardsesh/board-react';
import { toBoardName } from '@boardsesh/board-config';
import { PersistentQueueBar } from './components/queue-control/persistent-queue-bar';
import { TabBarVisibilityController } from './components/navigation/TabBarVisibilityController';
import { UserDrawerProvider } from './components/user-drawer/UserDrawerProvider';
import { OfflineSyncBridge, OfflineEngineFlagSync } from './components/offline-sync-bridge';
import { OfflineDownloadKeepAwake } from './components/offline-download-keep-awake';
import { OwnedSprayWallsOfflinePin } from './components/owned-spray-walls-offline-pin';
import { ConnectivityBridge } from './components/connectivity-bridge';
import { useMobileClimbActionsData } from './lib/graphql/hooks';
import { useActiveBoard } from './lib/graphql/use-active-board';
import { useActiveBoardSelfHeal } from './lib/boards/use-active-board-self-heal';
import { useActiveBoardFollowHeal } from './lib/boards/use-active-board-follow-heal';
import { ensurePlayDrawerSectionsLoaded } from './lib/play-drawer-sections-preference';
import { ensureClimbRowLegacySynced } from './lib/climb-row-display-preference';
import { reportError, reportHandledError } from './lib/error-reporting';
import { track } from './lib/analytics';
import { watchForSchemaDowngrade } from './lib/schema-downgrade-recovery';
import { runOtaOperation } from './lib/ota-operation-owner';
import { fetchOwnedOtaUpdate, waitForOtaUpdatesIdle } from './lib/qa/qa-surf';
import { isChunkLoadError, markRootLayoutLoaded } from './lib/chunk-load-recovery';
import { CrashScreen, type ErrorBoundaryProps } from './components/CrashScreen';
import { ChunkLoadErrorScreen } from './components/ChunkLoadErrorScreen';
import { loadRequiredFonts } from './lib/required-fonts';
import { loadSectionExpandState } from './lib/section-expand-store';
import { useImageCacheMemoryManagement } from './hooks/use-image-cache-memory-management';
import { useDiskCacheSweep } from './hooks/use-disk-cache-sweep';
import { AnalyticsProvider } from './components/analytics/AnalyticsProvider';
import { AnalyticsScreenTracker } from './components/analytics/AnalyticsScreenTracker';
import { ImageCacheTabSweeper } from './components/ImageCacheTabSweeper';
import { AnalyticsGymProperties } from './components/analytics/AnalyticsGymProperties';
import { BoardOpenRecorder } from './components/board-activity/BoardOpenRecorder';
import { OtaUpdateTracker } from './components/analytics/OtaUpdateTracker';
import { LowPowerModeTracker } from './components/analytics/LowPowerModeTracker';
import { ThemeAnalyticsTracker } from './components/analytics/ThemeAnalyticsTracker';
import { InstallReferrerTracker } from './components/analytics/InstallReferrerTracker';
import { AppleAdsAttributionTracker } from './components/analytics/AppleAdsAttributionTracker';
import { KeychainNamespaceMigration } from './components/KeychainNamespaceMigration';
import { OnboardingGate } from './components/onboarding/OnboardingGate';
import { FirstConnectHost } from './components/onboarding/FirstConnectHost';
import { AccessoryOnboardingTip } from './components/onboarding/AccessoryOnboardingTip';
import { RestTimerRuntime } from './components/queue-control/RestTimerRuntime';
import { IntegrationSessionSync } from './components/integrations/IntegrationSessionSync';
import { WorkoutRunSessionSync } from './components/queue-control/WorkoutRunSessionSync';
import { CrewHolderSuspicionSync } from './providers/crew-holder-suspicion';
import { DriveModeWatcher } from './components/play-drawer/DriveModeWatcher';
import { LastPickWatcher } from './components/queue-control/LastPickWatcher';
import { RootRestTimerPillHost } from './components/queue-control/RestTimerPillHost';
import { FoldHingeObserver } from './components/navigation/FoldHingeObserver';
import { OfflineDownloadPill } from './components/offline/OfflineDownloadPill';
import { ConnectivityBanner } from './components/connectivity/ConnectivityBanner';
import { QaTesterGate } from './components/qa/QaTesterGate';
import { EarlyUpdatesLaunchSync } from './components/qa/EarlyUpdatesLaunchSync';
import { SendRecoveryGate } from './components/offline/SendRecoveryGate';
import { MoonBoardImportInviteGate } from './components/integrations/MoonBoardImportInviteGate';
import { MoonBoardImportStatusPoller } from './components/integrations/MoonBoardImportStatusPoller';
import { FreezeDebugOverlay } from './components/FreezeDebugOverlay';
import { BottomChromeDebugOverlay } from './components/BottomChromeDebugOverlay';
import { WindowInsetPublisher } from './hooks/use-window-bottom-inset';
import { SheetKeyboardCalibrationPublisher } from './components/SheetKeyboardCalibrationPublisher';
import { LiveActivityIntentDiagnostics } from './components/LiveActivityIntentDiagnostics';
import { LaunchUpdateGatePlaceholder } from './components/launch-update/LaunchUpdatePlaceholder';
import { useLaunchUpdateGate } from './components/launch-update/use-launch-update-gate';
import { notifyLaunchUpdateAuthReady } from './lib/launch-update-gate-store';
import { isSurfingBuildForThisLaunch, runChannelOverrideCleanupOnce } from './lib/ota-channel-override-cleanup-run';
import { setOtaBranchSurfingState } from './lib/ota-branch-surfing-state';
// Side-effect import: instantiates the Android-only MemoryTrim native module
// (expo-modules-core creates modules lazily on first JS access), whose Kotlin
// OnCreate registers the Glide trim-on-UI_HIDDEN callback. No-op on iOS.
import '../modules/memory-trim/src/index';

markStartup('root.module.ready');
// The root layout chunk arrived and evaluated, so the ErrorBoundary below exists
// from here on: the shell's chunk-recovery script (index.html in public/) stands
// down. No-op on native (#5611).
markRootLayoutLoaded();
void SplashScreen.preventAutoHideAsync();

// Older JS on a database newer JS migrated (a reverted canary OTA, a climber
// leaving the early-updates track): the database lifecycle refuses the file, and
// this downloads whatever newer bundle the OTA server has, for the next cold
// start. Registered here, before `DatabaseProvider` can mount and find it.
// Reserve startup cleanup before a schema watcher can enqueue native work.
void runChannelOverrideCleanupOnce().catch((error: unknown) =>
  reportHandledError(error, { tags: { source: 'ota-startup-cleanup' } }),
);
watchForSchemaDowngrade({
  // The check/fetch calls throw ERR_UPDATES_DISABLED in dev.
  updatesEnabled: Updates.isEnabled && !__DEV__,
  runOperation: runOtaOperation,
  waitForIdle: waitForOtaUpdatesIdle,
  checkForUpdate: () => Updates.checkForUpdateAsync(),
  fetchUpdate: fetchOwnedOtaUpdate,
  track,
  reportFailure: (error) => reportHandledError(error, { tags: { source: 'schema-downgrade-recovery' } }),
});

const layoutStyles = StyleSheet.create({
  root: { flex: 1 },
});

function buildStaticFeatureFlags(): FeatureFlags | undefined {
  const flags: FeatureFlags = {};

  if (process.env.EXPO_PUBLIC_STRAVA_INTEGRATION === 'true') {
    flags['strava-integration'] = true;
  }

  return Object.keys(flags).length > 0 ? flags : undefined;
}

const STATIC_FEATURE_FLAGS = buildStaticFeatureFlags();
const integrationSmoke = loadIntegrationSmoke();
const IntegrationSmokeBoundary = integrationSmoke?.IntegrationSmokeBoundary ?? Fragment;
const IntegrationBoardSetup = integrationSmoke?.IntegrationBoardSetup;
const RuntimeConsentProvider = integrationSmoke?.IntegrationConsentBoundary ?? ConsentProvider;

function OtaBranchSurfingInitializer() {
  // Fingerprint-bound required headers distinguish Branch Surfing-capable
  // binaries from EAS previews. Updates.channel cannot do that: a legacy
  // persisted override changes the value exposed for this launch.
  const branchSurfingBuild = useMemo(() => isSurfingBuildForThisLaunch(), []);
  const [cleanupSettled, setCleanupSettled] = useState(!branchSurfingBuild);

  useEffect(() => {
    if (!branchSurfingBuild) return;

    let cancelled = false;
    // Shared with the launch update gate, which needs the same answer to know
    // whether the launch-time manifest request went out under a stale override.
    void runChannelOverrideCleanupOnce()
      .then((cleanupRun) => {
        // The cleanup no longer reloads (#6006). When it cleared an override
        // that really was in effect, Updates.channel still names the retired
        // channel for this JS runtime and xprem reads it when resolving a
        // preview action. Stay not-ready for this runtime: the gate's reload,
        // or the next launch, starts one whose channel is the baked one.
        if (!cancelled && !cleanupRun.staleOverrideActive) setCleanupSettled(true);
      })
      .catch((error: unknown) => {
        reportHandledError(error, { tags: { source: 'ota', op: 'clear-legacy-channel-override' } });
      });

    return () => {
      cancelled = true;
    };
  }, [branchSurfingBuild]);

  // Publish what we resolved so surfaces outside this subtree (the QA launch
  // gate, the user drawer) can read it without redoing the work. Written in an
  // effect, not during render, so a subscriber is never notified mid-render.
  useEffect(() => {
    setOtaBranchSurfingState({ surfingBuild: branchSurfingBuild, ready: cleanupSettled });
  }, [branchSurfingBuild, cleanupSettled]);

  return null;
}

// Router 58 anchors external modal links over index so Back has a home route.
export const unstable_settings = { anchor: 'index' };

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // A route chunk that failed to load (web only; the native predicate is
  // constant false) gets its own screen: this one's "Try again" and "Go home"
  // cannot recover it, a page load can (#5611).
  if (isChunkLoadError(error)) return <ChunkLoadErrorScreen error={error} />;
  const SmokeError = integrationSmoke?.IntegrationSmokeError;
  return (
    <>
      {SmokeError ? <SmokeError error={error} /> : null}
      <CrashScreen error={error} retry={retry} />
    </>
  );
}

// Wires real React Query data into FavoritesProvider and PlaylistsProvider.
// Has to live below AuthProvider (uses auth state) and QueryProvider (uses
// useQuery), and above the two providers it feeds.
function ClimbActionsDataWrapper({ children }: { children: ReactNode }) {
  const { favoritesProviderProps, playlistsProviderProps } = useMobileClimbActionsData();
  return (
    <FavoritesProvider {...favoritesProviderProps}>
      <PlaylistsProvider {...playlistsProviderProps}>{children}</PlaylistsProvider>
    </FavoritesProvider>
  );
}

// Supplies the active board name to the shared BoardProvider. The API types
// `boardType` as a loose string, so it's validated to a `BoardName | null`.
// A null board keeps logbook fetches idle and makes mutations throw rather
// than send an empty `boardType`.
function BoardProviderWrapper({ children }: { children: ReactNode }) {
  const { data: activeBoard } = useActiveBoard();
  // Reconcile a stored active board that a server-side merge collapsed away
  // after hydration and whenever the app returns to the foreground.
  useActiveBoardSelfHeal();
  // Follow the board the app launched on, once, if it isn't in Your boards: the
  // repair for picks made before picks followed boards (#5654).
  useActiveBoardFollowHeal();
  return (
    <BoardProvider
      boardName={toBoardName(activeBoard?.boardType)}
      boardUuid={activeBoard?.uuid}
      layoutId={activeBoard?.layoutId}
    >
      {IntegrationBoardSetup ? <IntegrationBoardSetup /> : null}
      {children}
    </BoardProvider>
  );
}

/**
 * Applies runtime Observe settings and flushes persisted telemetry whenever the
 * app enters the foreground. Split out as a null-render child so lifecycle and
 * flag changes do not re-render the whole root, matching OfflineEngineFlagSync.
 */
function ObserveRuntimeConfigSync(): null {
  useObserveRuntimeConfig();
  return null;
}

function RootLayout() {
  const [authReady, setAuthReady] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  // Holds the launch UI while a newer bundle downloads, then reloads onto it
  // before sign-in is usable (#6006). Resolved on the first render for a launch
  // it does not cover. Only its flags are read here, and they change a handful
  // of times per launch; download progress and copy go to the placeholder
  // alone. See src/lib/launch-update-gate.ts.
  const launchUpdateGate = useLaunchUpdateGate();
  const launchSettled = authReady && fontsReady && launchUpdateGate.resolved;
  // The placeholder is the splash's stand-in while an update installs, so the
  // splash comes down for it once it has actually laid out (it can mount late,
  // behind the i18n provider's locale read) and the fonts it draws with are
  // loaded. It then stays up until auth is ready too, so the hand-over is
  // splash, then placeholder, then the settled app, with the pre-auth tree and
  // an empty window never showing.
  const splashCanHide = launchSettled || (fontsReady && launchUpdateGate.placeholderPainted);
  const splashHideRequestedRef = useRef(false);

  useEffect(() => {
    void ensurePlayDrawerSectionsLoaded();
    void ensureClimbRowLegacySynced();
    void initializeUserDataExportDownloads().catch(reportError);
  }, []);

  // iOS "Differentiate Without Color" turns on per-role hold shapes (HIG Color).
  useEffect(() => {
    startHoldShapeSystemDefaultSync();
  }, []);

  // Flush decoded board-art bitmaps on background / memory warning (#3479).
  useImageCacheMemoryManagement();
  // Keep the on-disk board-art cache under its cap DURING a session, not only on
  // the cold launch the native pruner runs on (#3647).
  useDiskCacheSweep();

  useLayoutEffect(() => {
    markStartup('root.commit');
  }, []);

  useEffect(() => {
    markStartup('fonts.start');
    let cancelled = false;
    let fontOutcome: 'ready' | 'error' = 'ready';
    void loadRequiredFonts((error, fontFamily) => {
      reportError(error, { tags: { source: 'icon-font', fontFamily, phase: 'mount' } });
    })
      .catch((error: unknown) => {
        fontOutcome = 'error';
        reportError(error, { tags: { source: 'icon-font', phase: 'preload' } });
      })
      .finally(() => {
        if (!cancelled) {
          markStartup('fonts.ready', fontOutcome);
          setFontsReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Warm the collapsed-section map early so the sections a climber navigates to
  // later (play drawer, profile, session detail) mount against a loaded store
  // instead of each triggering the lazy read (#4229). Deliberately NOT a splash
  // gate: startup must not wait on a preference read. The one surface that
  // paints before this can resolve — the home beta shelf — waits on the store's
  // own `loaded` flag instead, so it renders nothing rather than guessing
  // expanded and visibly correcting itself.
  useEffect(() => {
    void loadSectionExpandState().catch((error: unknown) => {
      reportError(error);
    });
  }, []);

  const onAuthReady = useCallback(() => {
    setAuthReady(true);
    // The gate will not reload while auth's launch-time token refresh could
    // still be in flight (single-use refresh tokens, see launch-update-gate.ts).
    notifyLaunchUpdateAuthReady();
  }, []);

  useEffect(() => {
    if (__DEV__) {
      // eslint-disable-next-line no-console
      console.warn(
        `[root-ready] authReady=${String(authReady)} fontsReady=${String(fontsReady)} splashCanHide=${String(splashCanHide)}`,
      );
    }
    // Once only: splashCanHide can hold across the placeholder hand-over and
    // then again once the app has settled.
    if (!splashCanHide || splashHideRequestedRef.current) return;
    splashHideRequestedRef.current = true;
    markStartup('splash.hide.request');
    void SplashScreen.hideAsync().then(
      () => markStartup('splash.hide.resolved', 'ready'),
      () => markStartup('splash.hide.resolved', 'error'),
    );
  }, [authReady, fontsReady, splashCanHide]);

  return (
    // Outermost, so nothing stands between RootLayout and this provider. A
    // context value is how RootLayout state reaches the launch gates past
    // SQLiteProvider's memo (see launch-ready-context.tsx, #5654).
    <LaunchReadyProvider ready={authReady && fontsReady && launchUpdateGate.resolved}>
      <GestureHandlerRootView style={layoutStyles.root}>
        {/* Effect runs only after this React root commits. It marks whether an
          iOS LiveActivityIntent background launch mounted React, then consumes
          eligible interrupted markers when the app is foregrounded. */}
        <LiveActivityIntentDiagnostics />
        {/* PostHogProvider sits at the top so touch autocapture covers the whole
          app. It owns the single PostHog client; manual events go through the
          imperative wrapper in src/lib/analytics. No-ops (renders children
          untouched) in dev / when no key is configured. */}
        <RuntimeConsentProvider>
          <AnalyticsProvider>
            <I18nProvider initialLocale={integrationSmoke?.initialLocale} persistPreferences={!integrationSmoke}>
              <QueryProvider>
                {/* NOTHING below this line may take a prop computed from RootLayout
                state. SQLiteProvider historically ignored `children` in its
                memo comparator, freezing `ready={authReady && fontsReady}` at
                false for four launch gates from 2.2.0 until #5654. Expo SQLite
                58.0.18 forwards child updates; retain the context contract so
                readiness stays independent of its memo behavior. Share such
                state above this line, like LaunchReadyProvider.
                Guarded by root-layout-memo-freeze-guard.test.ts. */}
                <DatabaseProvider>
                  <ThemeProvider {...integrationSmoke?.appearance}>
                    <MaterialThemeProvider>
                      {/* Inside MaterialThemeProvider (Paper Portal host) and above every
                    provider that may call useConfirm (incl. Bluetooth). */}
                      <DialogProvider>
                        {/* The env bag pins a key or two; PostHog still answers for
                        the rest, kill switches included, so it is not final. */}
                        <FeatureFlagsProvider flags={STATIC_FEATURE_FLAGS} staticFlagsAreFinal={false}>
                          {/* First child on purpose: publishes the offline-engine flag to the
                          non-React store before any later sibling's query effects run. */}
                          <OfflineEngineFlagSync />
                          {/* Drives the connectivity store: NetInfo, transport-failure
                          counting and the backend probe. Sits beside
                          OfflineEngineFlagSync because both publish into non-React
                          stores that later siblings read. Null render. */}
                          <ConnectivityBridge />
                          {/* Applies Observe flags, then flushes persisted telemetry on
                          foreground transitions once PostHog resolves. Null render. */}
                          <ObserveRuntimeConfigSync />
                          <AuthProvider onReady={onAuthReady}>
                            <PartyProfileProvider>
                              {integrationSmoke ? null : <ConsentGate />}
                              {/* Stamps the active board's gym on every event. Null render. */}
                              <AnalyticsGymProperties />
                              {/* Records board opens, which order "Your boards". Null render. */}
                              <BoardOpenRecorder />
                              <ConnectionSettingsProvider>
                                <ToastProvider>
                                  <ClimbActionsDataWrapper>
                                    <QueueSnackbarProvider>
                                      <QueueProvider>
                                        <BoardAdapterWrapper>
                                          <PlaylistsAdapterWrapper>
                                            <BoardProviderWrapper>
                                              {/* BottomSheetModalProvider sits inside the board
                                    providers (gorhom's BottomSheetModal portals
                                    PlayDrawer → QuickTickBar here, so the host
                                    must be able to see BoardAdapter/BoardProvider
                                    through context) but *outside*
                                    BluetoothProviderWrapper, because
                                    BluetoothProvider renders DevicePickerSheet
                                    as a BottomSheetModal — the modal host has to
                                    exist before the picker mounts or gorhom
                                    throws "BottomSheetModalInternalContext
                                    cannot be null". */}
                                              {/* Board presence ("now on the wall") owns the
                                    connected boardId + the wall feed. Wraps
                                    BottomSheetModalProvider so gorhom-portaled
                                    sheets (PlayDrawer, BoardSheet) — which render
                                    at the modal host, not their declaration site —
                                    can still read the wall state through context.
                                    Also OUTSIDE BluetoothProviderWrapper /
                                    DrawerHostProvider so the BLE flow + Board sheet
                                    can use it. */}
                                              <MobileBoardPresenceProvider>
                                                {/* Serializes every native bottom-sheet present/dismiss so two
                                              never overlap on the same presenter — the iOS UIKit deadlock
                                              that froze the whole UI. Ancestor of every sheet (BLE, drawer
                                              host, user drawer). See sheet-presentation-provider.tsx. */}
                                                <SheetPresentationProvider>
                                                  <BottomSheetModalProvider>
                                                    <BluetoothProviderWrapper>
                                                      {/* Drives the Rogue workout timer paired to the active
                                                  board. Inside BluetoothProviderWrapper so it can gate
                                                  on the board LED connection (only the wall driver owns
                                                  the timer). */}
                                                      <RogueTimerProvider>
                                                        {/* One BLE controls sheet (Re-light / Turn off /
                                                  Disconnect) shared by the play-drawer lightbulb and
                                                  the persistent bar's board control. Wraps
                                                  DrawerHostProvider (which renders PlayDrawer as a
                                                  sibling of its children) so both the drawer and the
                                                  bar descend from it. */}
                                                        <BleControlSheetProvider>
                                                          {/* Reads the bottom-chrome geometry inputs (insets, route,
                                                          variant, presence, native-bar capability) ONCE and shares the
                                                          memoized result with every consumer below. Mounted ABOVE
                                                          DrawerHostProvider because that provider renders the queue /
                                                          undo-wall snackbars — themselves bottom-chrome consumers — as
                                                          siblings of its children; a lower mount left those snackbars
                                                          outside the context so useBottomChromeMetrics() threw and
                                                          white-screened every install that took the OTA. #2565. */}
                                                          <BottomChromeMetricsProvider>
                                                            <LogbookDeleteProvider>
                                                              <DrawerHostProvider>
                                                                <IntegrationSmokeBoundary>
                                                                  <DeepLinkProvider>
                                                                    <ShareTargetProvider>
                                                                      <TabBarHeightProvider>
                                                                        <UserDrawerProvider>
                                                                          <NavigationScopePublisher />
                                                                          <ThemedNavigation>
                                                                            <RootNavigationStack
                                                                            // Root scenes keep the opaque, theme-aware nav background so a dark
                                                                            // backstop sits behind the tab screens (the tab stacks paint their own
                                                                            // transparent content over it). glassStackScreenOptions' transparent
                                                                            // contentStyle would expose the light window background at the top of the
                                                                            // screen in dark mode, where the floating chrome leaves it uncovered.
                                                                            // The header props still apply to root-level pushed screens (session, about).
                                                                            >
                                                                              <Stack.Screen
                                                                                name="privacy-consent"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                  animation: 'none',
                                                                                }}
                                                                              />
                                                                              <Stack.Screen name="index" />
                                                                              <Stack.Screen name="(tabs)" />
                                                                              <Stack.Screen
                                                                                name="auth"
                                                                                options={{
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                }}
                                                                              />
                                                                              {/* Public climber profiles + climber search, pushed from any
                                                          tab (tappable avatars, the Home search action). */}
                                                                              <Stack.Screen name="users/[userId]/index" />
                                                                              {/* A climber's full beta-video grid — the "See all" target of
                                                          the profile beta shelf. Sets its own solid header. */}
                                                                              <Stack.Screen name="users/[userId]/beta" />
                                                                              {/* A climber's public playlists from every board — the "See all" target of
                                                                                  the profile Playlists shelf (#8387). Sets its own solid header. */}
                                                                              <Stack.Screen name="users/[userId]/playlists" />
                                                                              {/* The Logbook's setter picker, pushed from a profile's
                                                          Logbook filters. Mirrored into every tab's stack like
                                                          the profile itself. Sets its own solid header. */}
                                                                              <Stack.Screen name="users/[userId]/logbook-setters" />
                                                                              {/* Headerless push — hides the tab bar like the other pushed
                                                          screens, with its own in-body search bar. NOT a modal: a native
                                                          modal presentation traps the root play drawer beneath it when a
                                                          climb is opened from a profile pushed off search. */}
                                                                              <Stack.Screen
                                                                                name="users/search"
                                                                                options={{ headerShown: false }}
                                                                              />
                                                                              <Stack.Screen name="users/connections" />
                                                                              {/* Settings and every one of its sub-pages — a
                                                          destination of its own, pushed over the tabs like
                                                          about/changelog, NOT a branch of the You tab. It lived at
                                                          `(tabs)/profile/more`, where opening it left
                                                          `more` on the You tab's stack: the next tap on You reopened
                                                          Settings instead of the profile. app/settings/_layout.tsx
                                                          owns the headers for the whole stack. */}
                                                                              <Stack.Screen
                                                                                name="settings"
                                                                                options={{ headerShown: false }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="join/[sessionId]"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="share-beta"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              {/* Board selection is a modal off the Climbs capsule /
                                                      no-board CTA — board switching is rare, so it doesn't
                                                      earn a tab. Its own _layout owns the headers.

                                                      Every screen inside it, the iPad spray flow
                                                      included, is a plain push in its own stack: a
                                                      root route with no `presentation` pushed from
                                                      inside it is presented as a second sheet
                                                      (docs/mobile/mobile-sheets-vs-routes.md). */}
                                                                              <Stack.Screen
                                                                                name="spray-led-fullscreen"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                  autoHideHomeIndicator: true,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="boards"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              {/* The moderation feed — ONE root modal, not a copy in each
                                                      tab stack. The play drawer's Community section links into
                                                      it, and /play is itself a root transparentModal, so a push
                                                      aimed at a tab stack lands BENEATH the player (dead tap,
                                                      stranded screen). A root modal card presents above whatever
                                                      is open, so Settings, both tabs' proposal notifications
                                                      and the drawer all push the same route. app/moderation.tsx
                                                      titles itself on its own Stack.Screen, the way
                                                      about/changelog/scout do. */}
                                                                              <Stack.Screen
                                                                                name="moderation"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: true,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="moderation/spray-walls"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: true,
                                                                                }}
                                                                              />
                                                                              {/* The walkthrough, now reached only from Settings'
                                                      replay rows (OnboardingGate opens the first-board
                                                      picker at /boards instead, #5654). A full-screen cover
                                                      over the live tabs: transparentModal with the opaque
                                                      backing app/onboarding.tsx paints, NOT fullScreenModal,
                                                      which snapshots the iOS 26 NativeTabs (hard rule 2,
                                                      docs/mobile/mobile-sheets-vs-routes.md). Gesture disabled
                                                      because each step's only way on is its own CTA, and
                                                      each swallows Android back too. */}
                                                                              <Stack.Screen
                                                                                name="onboarding"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                  animation: 'fade',
                                                                                }}
                                                                              />
                                                                              {/* Full-screen "now playing" player. A modal VC so the
                                                      sub-drawers / queue / share sheet opened from inside it stack
                                                      ABOVE it (the FullWindowOverlay it replaced sat in a higher
                                                      window, so native sheets rendered behind). transparentModal —
                                                      NOT fullScreenModal — so the iOS 26 native tab bar + its bottom
                                                      accessory stay LIVE behind it: a fullScreenModal snapshots the
                                                      presenting VC, and that snapshot of the glass accessory platter
                                                      lingered stacked under the live one (doubled climb name) and
                                                      churned the docked search field. The player paints its own
                                                      opaque backing (see app/play.tsx) so the live tabs screen
                                                      doesn't show through the glass. Custom pull-down dismiss; covers
                                                      the tab bar. */}
                                                                              {/* User drawer as a route, not an RN-core <Modal>. A
                                                      single native presentation system, so it no longer
                                                      collides with the @expo/ui FeedbackSheet (the
                                                      dual-presentation freeze, issue #3211). transparentModal
                                                      — NOT fullScreenModal (hard rule 2) — so the screen
                                                      behind stays live; animation 'none' because the panel
                                                      runs its OWN reanimated slide (app/user-drawer.tsx).
                                                      gestureEnabled off so the only dismiss is the panel's
                                                      own animated close (backdrop tap / a row). */}
                                                                              {/* Crowdsourced QA (tester-only). Plain modals: each
                                                      screen paints its own header so it reads as a
                                                      self-contained prompt rather than a pushed settings
                                                      page, and a swipe-dismiss on the picker is a Skip. */}
                                                                              <Stack.Screen
                                                                                name="qa/pick"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="qa/brief"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              {/* One-time "sends we lost are on their way" notice
                                                      (#5335). A plain modal, like the QA screens: it paints
                                                      its own body and a swipe-dismiss is a perfectly good
                                                      way to close it. */}
                                                                              <Stack.Screen
                                                                                name="send-recovery"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              {/* "Bring your MoonBoard logbook, favorites and lists over": the once-only
                                                                              invite and the MoonBoard card in Connected apps both
                                                                              open it. A plain modal with its own top bar. */}
                                                                              <Stack.Screen
                                                                                name="moonboard-import"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="account"
                                                                                options={{
                                                                                  presentation: 'modal',
                                                                                  headerShown: false,
                                                                                }}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="user-drawer"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                  animation: 'none',
                                                                                }}
                                                                              />
                                                                              {/* The Wall display, the full-screen kiosk for an iPad
                                                      mounted at the board (it replaced the iPad "On the Wall"
                                                      tab). transparentModal like the player, NOT
                                                      fullScreenModal (hard rule 2): it covers the sidebar, the
                                                      tab bar and the bottom accessory while they stay live
                                                      behind it, and paints its own opaque background. Its
                                                      Settings and profile pages push inside its own Stack. */}
                                                                              <Stack.Screen
                                                                                name="wall-display"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  // Exit is the way out; a stray swipe at the wall
                                                                                  // must not close the kiosk.
                                                                                  gestureEnabled: false,
                                                                                  animation: 'fade',
                                                                                }}
                                                                              />
                                                                              {/* New climb: a focused two-step task (set the holds, then
                                                      the details). Full screen on iPhone: transparentModal with the
                                                      opaque backing the editor paints, NOT fullScreenModal, which
                                                      snapshots the iOS 26 NativeTabs (hard rule 2). iPad at regular
                                                      width and the Duo's inner display keep the native editing card;
                                                      Android keeps its M3 full-screen dialog. Decided when the route
                                                      is pushed (create-climb-presentation.ts). Swipe-down is off:
                                                      painting and pinching the board are drags (rule 3). */}
                                                                              <Stack.Screen
                                                                                name="create-climb"
                                                                                options={() => ({
                                                                                  presentation:
                                                                                    createClimbUsesModalCard()
                                                                                      ? 'modal'
                                                                                      : 'transparentModal',
                                                                                  headerShown: false,
                                                                                  gestureEnabled: false,
                                                                                  ...createClimbRouteAnimation(),
                                                                                })}
                                                                              />
                                                                              <Stack.Screen
                                                                                name="play"
                                                                                options={{
                                                                                  presentation: 'transparentModal',
                                                                                  headerShown: false,
                                                                                  // Native interactive dismiss OFF — it lives outside
                                                                                  // RNGH so it couldn't negotiate with the board
                                                                                  // swipe/pinch (only fired on the grabber). A custom
                                                                                  // RNGH pull-down (use-drawer-dismiss-gesture) drives
                                                                                  // dismissal from the whole surface instead.
                                                                                  gestureEnabled: false,
                                                                                  animation: getPlayerRouteAnimation(
                                                                                    Platform.OS,
                                                                                  ),
                                                                                }}
                                                                              />
                                                                            </RootNavigationStack>
                                                                          </ThemedNavigation>
                                                                          <PersistentQueueBar />
                                                                          {/* Opens the Android nav bar's hide-on-scroll gate and shows the bar again on every route change. Null render. */}
                                                                          <TabBarVisibilityController />
                                                                          <OfflineSyncBridge />
                                                                          {/* Holds the screen awake while a board download the
                                                            climber started is running (#4310). Renders nothing
                                                            and re-renders only when the lock changes hands. */}
                                                                          <OfflineDownloadKeepAwake />
                                                                          <OwnedSprayWallsOfflinePin />
                                                                          {/* Rest timer runtime (#5378): renders nothing, and mounts
                                                            its queue/session subscriptions only once the flag is on
                                                            AND a climber has armed the timer. Sits inside
                                                            QueueProvider so it can advance the queue. */}
                                                                          <RestTimerRuntime />
                                                                          {/* Workout stages (#5379): renders nothing; follows the session
                                                                            and drops the stage map when that session ends. */}
                                                                          <WorkoutRunSessionSync />
                                                                          <IntegrationSessionSync />
                                                                          {/* A crewmate's hold presence hasn't confirmed yet (#7017): renders
                                                                            nothing; asks the feed to confirm it, and lets it go in 10 s. */}
                                                                          <CrewHolderSuspicionSync />
                                                                          {/* Driving the wall (#7113): renders nothing; ends the drive
                                                                            when the link drops, the session or board changes, or on sign-out. */}
                                                                          <DriveModeWatcher />
                                                                          {/* The climber's last pick (owner decision A): renders
                                                                            nothing; ends it when the queue's current, the board
                                                                            or the account changes. */}
                                                                          <LastPickWatcher />
                                                                          {/* One-time tip floating above the tab bar / accessory bar,
                                                            mounted next to PersistentQueueBar so it watches climb
                                                            presence globally and overlays both the native (iOS 26) and
                                                            JS bottom-bar variants. */}
                                                                          <AccessoryOnboardingTip />
                                                                          {/* The rest-timer pill (#5378): a root overlay pinned at
                                                            bottomChrome.restTimerBottom, the anchor the bottom-chrome
                                                            reserve is computed against. A sibling of the tip above for
                                                            the same reason — it must float over BOTH the iOS 26 UIKit
                                                            platter and the JS queue bar. It brings its own sheet; the
                                                            play drawer mounts a second copy so that sheet can present
                                                            above the /play modal. */}
                                                                          <RootRestTimerPillHost />
                                                                          {/* The one hinge observer (iPhone Duo): renders
                                                            nothing off the Duo's inner display. */}
                                                                          <FoldHingeObserver />
                                                                          {/* The one app-wide "we can't reach the server"
                                                            banner (#4862). A root sibling like the tip above so
                                                            it survives navigation and floats over every route;
                                                            it publishes its own height so the bottom-chrome
                                                            geometry can lift the FABs and list tails clear of
                                                            it. Waits on the launch-ready context like
                                                            OnboardingGate, so it never paints over the splash. */}
                                                                          <ConnectivityBanner />
                                                                          <OfflineDownloadPill />
                                                                          {integrationSmoke ? null : <OnboardingGate />}
                                                                          {/* The connect-step test's (#5654) always-mounted half:
                                                            binds its store to the signed-in account, records this
                                                            phone's first connect and shows the one-time
                                                            confirmation. Renders nothing. Inside the Bluetooth
                                                            and dialog providers, which it reads. */}
                                                                          <FirstConnectHost />
                                                                          {/* Asks a tester to try a PR preview (or shows what to
                                                            test on the one already running). No-op for everyone
                                                            else. A first run outranks it through the seen flag
                                                            it waits for, not through mount order. */}
                                                                          {integrationSmoke ? null : <QaTesterGate />}
                                                                          {/* Brings the OTA branch pin in line with the "Get updates
                                                            early" choice once flags and branch surfing are ready: in
                                                            the background, after first interactions, never a reload.
                                                            No request when they already agree. Beside QaTesterGate
                                                            because it reads the signed-in profile too. Null render. */}
                                                                          <EarlyUpdatesLaunchSync />
                                                                          {/* Tells a climber the one-time #5335 recovery found sends
                                                            of theirs that never reached the server. Silent for
                                                            everyone else, which is almost everyone. It and
                                                            QaTesterGate run side by side, and neither outranks
                                                            the other: whichever finishes its reads first pushes,
                                                            and the other re-reads the route and stands down on
                                                            it. In practice this notice wins, because its SQLite
                                                            read beats the QA gate's network round trip. Losing
                                                            costs either one a launch, nothing more: the note is
                                                            durable and the brief offers itself again. The route
                                                            only changes on the render after a push, so two
                                                            finishes inside one frame could still stack both
                                                            modals; that takes a tester with owed sends, and each
                                                            dismisses normally. */}
                                                                          <SendRecoveryGate />
                                                                          {/* Once-only MoonBoard logbook invite, behind the
                                                                          moonboard-logbook-import flag. Stands down on the QA
                                                                          and recovery prompts' routes, and they on its. */}
                                                                          <MoonBoardImportInviteGate />
                                                                          {/* Polls a MoonBoard import that is under way with its
                                                                          screen closed, so the logbook refreshes when it finishes.
                                                                          Idle (nothing under way in the cache), it asks nothing. */}
                                                                          <MoonBoardImportStatusPoller />
                                                                          {/* Tester-only diagnostic for the Android-16 edge-to-edge
                                                            touch-dead bug; a root sibling (stays tappable while the
                                                            <Stack> hit-region is frozen). No-op unless built with
                                                            EXPO_PUBLIC_FREEZE_DEBUG=1. */}
                                                                          <FreezeDebugOverlay />
                                                                          {/* Live bottom-chrome geometry readout (dev / preview /
                                                            pr-channel + settings toggle). Inside the metrics provider
                                                            so it reads the same derived values consumers position with. */}
                                                                          <BottomChromeDebugOverlay />
                                                                          {/* Root-sampled window inset for bottom-docked sheets —
                                                            here (outside the tabs) useSafeAreaInsets IS the window's. */}
                                                                          <WindowInsetPublisher />
                                                                          {/* The `sheet-keyboard-calibration` QA flag, published
                                                            for Sheet / ModalSheet (#5964); off, it draws nothing. */}
                                                                          <SheetKeyboardCalibrationPublisher />
                                                                        </UserDrawerProvider>
                                                                      </TabBarHeightProvider>
                                                                      <AnalyticsScreenTracker />
                                                                      <ImageCacheTabSweeper />
                                                                      <OtaUpdateTracker />
                                                                      <LowPowerModeTracker />
                                                                      <ThemeAnalyticsTracker />
                                                                      <InstallReferrerTracker />
                                                                      <AppleAdsAttributionTracker />
                                                                      <KeychainNamespaceMigration />
                                                                    </ShareTargetProvider>
                                                                  </DeepLinkProvider>
                                                                </IntegrationSmokeBoundary>
                                                              </DrawerHostProvider>
                                                            </LogbookDeleteProvider>
                                                            {/* Carries the toast offset up to ToastProvider, whose
                                                            overlay stays above BottomSheetModalProvider (so gorhom's
                                                            web portal host cannot paint over a toast). Must sit
                                                            inside BottomChromeMetricsProvider. Null render. */}
                                                            <ToastOffsetPublisher />
                                                          </BottomChromeMetricsProvider>
                                                        </BleControlSheetProvider>
                                                      </RogueTimerProvider>
                                                    </BluetoothProviderWrapper>
                                                  </BottomSheetModalProvider>
                                                </SheetPresentationProvider>
                                              </MobileBoardPresenceProvider>
                                            </BoardProviderWrapper>
                                          </PlaylistsAdapterWrapper>
                                        </BoardAdapterWrapper>
                                      </QueueProvider>
                                    </QueueSnackbarProvider>
                                  </ClimbActionsDataWrapper>
                                </ToastProvider>
                              </ConnectionSettingsProvider>
                            </PartyProfileProvider>
                          </AuthProvider>
                        </FeatureFlagsProvider>
                      </DialogProvider>
                    </MaterialThemeProvider>
                  </ThemeProvider>
                </DatabaseProvider>
              </QueryProvider>
              {/* The launch update gate's stand-in for the splash. A sibling of
              QueryProvider, outside <DatabaseProvider>, and inside I18nProvider
              for its one line of copy. Drawn last, it covers and blocks the
              tree. It reads the gate itself, so download progress re-renders
              this leaf and nothing else. */}
              <LaunchUpdateGatePlaceholder />
            </I18nProvider>
          </AnalyticsProvider>
        </RuntimeConsentProvider>
        {/* Initialize preview eligibility without mounting xprem's floating picker:
          its edge touch target can intercept climb-search interactions (#5287).
          The QA screens use xprem's branch APIs directly and wait for this
          initializer's one-time override cleanup before prompting. */}
        <OtaBranchSurfingInitializer />
      </GestureHandlerRootView>
    </LaunchReadyProvider>
  );
}

// Wrap with Sentry so the root and its children report render errors and feed
// the navigation/performance instrumentation. No-op when Sentry is disabled
// (dev / no DSN), so it's safe in every build.
//
// ObserveRoot sits inside it, mounting AppMetricsRoot plus the expo-router
// integration context that the per-screen timings hang off. Wrapping the root is
// all TTR needs; `tti` additionally wants markInteractive on the screens that
// keep working after first paint, which is a deliberate follow-up rather than
// part of turning this on.
export default wrapWithSentry(ObserveRoot.wrap(RootLayout));
