import { createContext, useContext, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSegmentsInSight } from '../lib/see-through-screen';
import { useTheme } from '../providers/theme-provider';
import {
  isAccessoryHiddenRoute,
  isAccessorySurfaceRoute,
  isRestTimerPillHiddenRoute,
  isTabsChromeRoute,
  isWallDisplayRoute,
} from '../lib/route-segments';
import {
  useNativeTabContentInsetBottom,
  useNativeTabContentInsetLeft,
  useNativeTabContentInsetPublishCount,
  useNativeTabContentInsetRight,
} from '../lib/native-tab-content-inset-store';
import { useConnectivityBannerHeight } from '../lib/connectivity-banner-inset-store';
import { getRestTimerState, subscribeRestTimer } from '../lib/rest-timer-store';
import { useWorkoutRunPendingStart } from '../lib/workout-run-store';
import { useQueueSessionId } from '../providers/queue-provider';
import { useStickyAccessoryPresence } from './use-sticky-accessory-presence';
import { useTabChrome } from './use-bottom-accessory';
import { useDeviceLayout } from './use-device-layout';
import { useVerticalTabBar } from './use-vertical-tab-bar';
import { useCurrentClimbSurface } from './use-current-climb-surface';
import {
  computeBottomChromeMetrics,
  trackExpandedTabContentInset,
  type BottomChromeMetrics,
  type ExpandedTabContentInset,
} from './bottom-chrome-metrics';
import { shouldThrowOnMissingProvider } from './bottom-chrome-provider-gate';
import { resolveHideOnScrollTabBar } from '../lib/tab-bar-visibility';
import { useTabBarHideOnScrollEnabled } from '../providers/feature-flags-provider';
import { reportHandledError } from '../lib/error-reporting';

// The rest-timer store publishes a whole state object, and this provider cares
// about exactly one boolean of it. Hoisting the selector (and the server/web
// snapshot) to module scope keeps their identities stable, so the subscription
// is set up once and the provider re-renders only when `armed` itself flips —
// never on the 1 Hz countdown churn the pill does locally.
const getRestTimerArmed = () => getRestTimerState().armed;
// Expo web renders the first pass on the server, where nothing has armed a timer
// yet; the pill can only appear after hydration anyway.
const getRestTimerArmedServerSnapshot = () => false;
// Whether a rest is being counted (an anchor exists). A boolean snapshot too, so
// the provider re-renders only when the timer goes from idle to counting or back.
const getRestTimerCounting = () => getRestTimerState().anchorMs !== null;

/**
 * Gathers the React inputs for the bottom-chrome geometry and delegates the
 * arithmetic to the pure {@link computeBottomChromeMetrics}. Called ONCE — by
 * {@link BottomChromeMetricsProvider} — so the ~9 input-hook subscriptions (and
 * the sticky-presence grace timer) run a single time for the whole app instead
 * of once per consumer. Consumers read the shared, memoized result through
 * {@link useBottomChromeMetrics}.
 */
function useComputedBottomChromeMetrics(): BottomChromeMetrics {
  const insets = useSafeAreaInsets();
  const segments = useSegmentsInSight();
  // Only the *presence* of a current climb matters here — subscribe to the
  // presence-only selector, which flips solely when a climb appears/disappears.
  // This keeps bottom chrome from re-rendering on queue mutations OR on
  // climb-to-climb navigation across every screen that floats it. Wall-aware so a
  // board-presence ("on the wall") climb counts too. Use the same sticky wrapper
  // as the accessory mount gate so the JS-vs-native arbitration tracks what the
  // accessory host actually shows (incl. its brief presence-blip hold).
  const hasCurrentClimb = useStickyAccessoryPresence();
  const { variant } = useTheme();
  // The TAB BAR is present on every tab route, including pushed sub-routes (session
  // detail keeps it). The player route counts too (it's a modal over the live tabs)
  // so the tab-bar metrics don't churn across its open/close — see isTabsChromeRoute.
  // The Wall display is the exception: it keeps the accessory host mounted
  // (isTabsChromeRoute) but covers the bar, the accessory and the rest-timer pill's
  // spot, so it reserves nothing. Counting it here put the root rest-timer pill
  // over the kiosk and left a dead gap under its pages (RestTimerPillHost reads
  // this same `insideTabs`).
  const insideTabs = isTabsChromeRoute(segments) && !isWallDisplayRoute(segments);
  // The JS queue toolbar (Android / iOS 18 / tablets) only shows on a top-level tab page, plus
  // occluded under the player. Keep it separate from `insideTabs` so a pushed sub-route
  // still reserves tab-bar height but no longer reserves toolbar space for a bar that's
  // gone. The NATIVE accessory is wider — see `nativeAccessoryPresented` below.
  // The single canonical answer to "which tab chrome is on screen?" — the same
  // `useTabChrome()` the tab layout mounts from, so the accessory reserved here is
  // exactly the accessory `_layout` mounts. On iOS 18 the native bar is up but the
  // accessory is not (it is an iOS 26 UIKit feature), so the JS queue bar floats
  // above the native bar and is reserved for below.
  const { nativeTabBar, nativeAccessory: nativeAccessoryActive } = useTabChrome();
  // The tab layout hides the platter on a few routes (`isAccessoryHiddenRoute`,
  // never on the Duo's rail), with the same expression as here, and a hidden
  // platter stops counting as an accessory surface.
  const verticalTabBar = useVerticalTabBar();
  const accessoryHidden = nativeAccessoryActive && isAccessoryHiddenRoute(segments) && !verticalTabBar;
  const onAccessorySurface = isAccessorySurfaceRoute(segments) && !accessoryHidden;
  // `onAccessorySurface`, NOT the host-mount gate — the two genuinely differ here, and
  // conflating them costs a dead gap. The host stays MOUNTED on pushed sub-routes (that
  // is #5055's fix, see `isAccessoryHostRoute`), but UIKit does not PRESENT the platter
  // there: it is on screen at a tab root and gone once you push, device-checked on the
  // playlist route. This reserve is about what the climber can actually see, so it has
  // to follow presentation. Keying it on the mount gate made `nativeChromeFallback` add
  // accessory height on every sub-route, and `scrollBottomPadding` takes
  // `Math.max(measured, fallback)` — so the measured inset could not correct it and
  // every pushed screen got dead space under its last row (#3776's failure shape).
  // iOS 26.5 does draw the platter on some pushes (Discover › playlist on an
  // iPhone 17 Pro simulator, 2026-10-28). Lists there get its height from the
  // measured inset instead, through `expandedTabContentInsetBottom` below, so the
  // reserve follows what UIKit draws on each route rather than a guess.
  const nativeAccessoryPresented = onAccessorySurface && nativeAccessoryActive;
  const usesNativeTabBar = insideTabs && nativeTabBar;
  // The regular-width JS tablet shell replaces the bottom tab bar with its rail.
  // Native tablet panes suppress the floating toolbar; the browser keeps its
  // cross-tab MiniPlayer beside the pane. Tight regular windows keep the toolbar
  // too, because the pane is absent there. The native iPad is not this shell: the
  // same resolver the floating bar and the rest pill read keeps it on the
  // native-tab path below.
  const { sidebarShell, home, miniPlayerHost } = useCurrentClimbSurface();
  const usesSidebar = insideTabs && sidebarShell;
  const sidebarMiniPlayer = usesSidebar && Platform.OS === 'web' && miniPlayerHost === 'materialCard';
  const detailPaneOwnsQueue = usesSidebar && home === 'detailPane' && !sidebarMiniPlayer;
  // iPhone Duo (closed, or open in landscape with the split) keeps the phone
  // path: the accessory stays presented along the bottom and the in-tab inset
  // carries it. Only the tab bar leaves the bottom: it is a vertical rail.
  // A regular-width native iPad is the same shape: its tab bar is the sidebar
  // (landscape) or sits at the top (portrait), and only the accessory takes
  // bottom space, which UIKit folds into the measured in-tab inset.
  const { isTablet, widthClass } = useDeviceLayout();
  const tabBarAtBottom = !verticalTabBar && !(isTablet && nativeTabBar && widthClass === 'regular');
  // This provider samples the ROOT safe-area inset (window / home indicator
  // only). The in-tab inset — the one UIKit extends with the native tab bar +
  // accessory — is published by NativeTabContentInsetProbe from inside the
  // focused tab; see the sampling-point contract in bottom-chrome-metrics.ts.
  const measuredTabContentInsetBottom = useNativeTabContentInsetBottom();
  const measuredTabContentInsetLeft = useNativeTabContentInsetLeft();
  const measuredTabContentInsetRight = useNativeTabContentInsetRight();
  // The expanded bar's inset under the current chrome shape: the larger of the
  // two values the in-tab inset flips between as the bar minimizes and
  // re-expands. Lists pad for it so a bar re-expanding at the end of a list
  // never covers the last row. The key holds everything that legitimately
  // changes the expanded height; a new key starts empty and folds only readings
  // the probe publishes after it (the store still holds the old shape's inset
  // when the key flips; see trackExpandedTabContentInset).
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insetPublishCount = useNativeTabContentInsetPublishCount();
  const chromeShapeKey = [
    segments.join('/'),
    hasCurrentClimb ? 'climb' : 'none',
    nativeAccessoryActive ? 'accessory' : 'no-accessory',
    accessoryHidden ? 'hidden' : 'shown',
    tabBarAtBottom ? 'bottom' : 'side',
    `${Math.round(windowWidth)}x${Math.round(windowHeight)}`,
  ].join('|');
  const expandedInsetRef = useRef<ExpandedTabContentInset | null>(null);
  expandedInsetRef.current = trackExpandedTabContentInset(
    expandedInsetRef.current,
    chromeShapeKey,
    measuredTabContentInsetBottom,
    insetPublishCount,
  );
  const expandedTabContentInsetBottom = expandedInsetRef.current.bottom;
  // The connectivity banner (issue #4862) is a root-level absolute overlay above
  // ALL of this chrome, on every route. It measures itself and publishes through
  // another module store for the same reason the in-tab probe does: `Toast` reads
  // the same number from ABOVE this provider. `0` while no banner is showing, so
  // the arithmetic below is unchanged in the ordinary case.
  const connectivityBannerHeight = useConnectivityBannerHeight();
  // The floating rest-timer pill (issue #5378) sits between the queue chrome and
  // the connectivity banner while the climber has the timer armed, so it has to
  // be reserved for. `armed` is only ever set behind the feature flag, so reading
  // it here needs no flag plumbing. A module store rather than context, for the
  // same reason the two above are: the 1 Hz countdown must not re-render the app.
  const restTimerArmed = useSyncExternalStore(subscribeRestTimer, getRestTimerArmed, getRestTimerArmedServerSnapshot);
  const { sessionId } = useQueueSessionId();
  const workoutStartPending = useWorkoutRunPendingStart(sessionId);
  const restTimerCounting = useSyncExternalStore(
    subscribeRestTimer,
    getRestTimerCounting,
    getRestTimerArmedServerSnapshot,
  );
  const restTimerIdleHiddenRoute = isRestTimerPillHiddenRoute(segments);
  // The Android phone nav bar overlays its tab roots and hides on scroll, behind
  // the `tab-bar-hide-on-scroll-kill` switch. Off, the bar stays in flow.
  const hideOnScrollFlagEnabled = useTabBarHideOnScrollEnabled();
  const hideOnScrollTabBar = resolveHideOnScrollTabBar({
    platformOS: Platform.OS,
    isTablet,
    flagEnabled: hideOnScrollFlagEnabled,
  });

  return useMemo(
    () =>
      computeBottomChromeMetrics({
        uiVariant: variant,
        usesNativeTabBar,
        insetsBottom: insets.bottom,
        insideTabs,
        onAccessorySurface,
        hasCurrentClimb,
        nativeAccessoryPresented,
        usesSidebar,
        detailPaneOwnsQueue,
        sidebarMiniPlayer,
        measuredTabContentInsetBottom,
        connectivityBannerHeight,
        restTimerArmed,
        tabBarAtBottom,
        workoutStartPending,
        restTimerIdleHiddenRoute,
        restTimerCounting,
        expandedTabContentInsetBottom,
        measuredTabContentInsetLeft,
        measuredTabContentInsetRight,
        hideOnScrollTabBar,
      }),
    [
      tabBarAtBottom,
      variant,
      usesNativeTabBar,
      insets.bottom,
      insideTabs,
      onAccessorySurface,
      hasCurrentClimb,
      nativeAccessoryPresented,
      usesSidebar,
      detailPaneOwnsQueue,
      sidebarMiniPlayer,
      measuredTabContentInsetBottom,
      connectivityBannerHeight,
      restTimerArmed,
      workoutStartPending,
      restTimerIdleHiddenRoute,
      restTimerCounting,
      expandedTabContentInsetBottom,
      measuredTabContentInsetLeft,
      measuredTabContentInsetRight,
      hideOnScrollTabBar,
    ],
  );
}

const BottomChromeMetricsContext = createContext<BottomChromeMetrics | null>(null);

/**
 * Computes the bottom-chrome reserves/offsets (the geometry for chrome that
 * floats over scrollable content — the persistent queue toolbar / iOS 26 bottom
 * accessory) ONCE and shares the memoized result with every consumer. Mount it
 * once near the tab root (app/_layout.tsx), below the theme + queue providers and
 * inside the router so `useSegments()` resolves.
 *
 * Before this hoist, ~25 always/often-mounted consumers (every tab list, the
 * snackbars/FABs, the session views) each re-ran the same ~9 input-hook
 * subscriptions on every render and each spun up its own presence grace timer,
 * and every one re-rendered on every raw input fire (e.g. a geometry-neutral
 * navigation). Now the inputs are read a single time and the value only changes
 * when the derived geometry actually does, so a consumer re-renders only on a real
 * geometry change. (#2565 — completes the "hoist into one provider" remedy after
 * the queue-context split already isolated the live-session presence/stat churn.)
 */
export function BottomChromeMetricsProvider({ children }: { children: ReactNode }) {
  const metrics = useComputedBottomChromeMetrics();
  return <BottomChromeMetricsContext.Provider value={metrics}>{children}</BottomChromeMetricsContext.Provider>;
}

/**
 * Supplies fixed metrics, for an isolated root that has no queue, session or
 * flags to compute them from (the story harness). The app mounts
 * {@link BottomChromeMetricsProvider} instead.
 */
export function BottomChromeMetricsValueProvider({
  value,
  children,
}: {
  value: BottomChromeMetrics;
  children: ReactNode;
}) {
  return <BottomChromeMetricsContext.Provider value={value}>{children}</BottomChromeMetricsContext.Provider>;
}

// Last-resort geometry for the bug-only case where a consumer renders OUTSIDE the
// provider in a release build. Everything collapses to the no-chrome baseline.
// It is never returned in dev or tests — those still throw so a mount-tree misuse
// is caught before it ships. See useBottomChromeMetrics for why a release build
// must not throw.
export const FALLBACK_BOTTOM_CHROME_METRICS: BottomChromeMetrics = computeBottomChromeMetrics({
  uiVariant: 'material',
  usesNativeTabBar: false,
  insetsBottom: 0,
  insideTabs: false,
  onAccessorySurface: false,
  hasCurrentClimb: false,
  nativeAccessoryPresented: false,
});

// Report the out-of-provider fallback at most ONCE per app launch. A misplaced
// consumer re-renders constantly, so without this guard the release fallback would
// flood error tracking with one report per frame. Module-level so it survives
// across every hook call in a launch.
let hasReportedMissingProviderFallback = false;

/**
 * Bottom-chrome reserves and offsets for the current route, computed once by
 * {@link BottomChromeMetricsProvider}. The return shape is unchanged from before
 * the provider hoist, so consumers stay exactly as they were — they just read a
 * shared value instead of each recomputing it.
 *
 * A consumer outside the provider is a mount-tree bug: it throws in dev and tests
 * (gated through {@link shouldThrowOnMissingProvider} so the release path stays
 * testable) so it's caught before shipping. But a release build must NEVER throw
 * here — the queue/undo snackbars once rendered above the provider, and the throw
 * white-screened every install that took that OTA. So production falls back to the
 * conservative {@link FALLBACK_BOTTOM_CHROME_METRICS} and keeps running instead of
 * crashing the whole app — while reporting the misuse once so it's still visible in
 * error tracking rather than silently masked.
 */
export function useBottomChromeMetrics(): BottomChromeMetrics {
  const metrics = useContext(BottomChromeMetricsContext);
  if (metrics) {
    return metrics;
  }
  if (shouldThrowOnMissingProvider()) {
    throw new Error('useBottomChromeMetrics must be used within BottomChromeMetricsProvider');
  }
  if (!hasReportedMissingProviderFallback) {
    hasReportedMissingProviderFallback = true;
    // OTA-safe: reportHandledError no-ops when tracking is off, and downgrades /
    // filters per the noise policy otherwise.
    reportHandledError(new Error('useBottomChromeMetrics rendered outside BottomChromeMetricsProvider'), {
      tags: { source: 'bottom-chrome-fallback' },
    });
  }
  return FALLBACK_BOTTOM_CHROME_METRICS;
}
