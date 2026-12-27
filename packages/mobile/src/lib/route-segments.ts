// Typed helpers for reading expo-router's focused-route segments.
//
// `useSegments()` returns a route-typed tuple (e.g. `['(tabs)', 'climbs']`).
// Casting it to `string[]` to probe an index silently discards that typing and
// would let a wrong index slip through if the route tree changes. These helpers
// instead accept the segments as a `readonly string[]` — the tuple widens to it
// safely — and centralise the "which surface am I on" checks so callers never
// index raw segment positions.

type Segments = readonly string[];

const TABS_GROUP = '(tabs)';
const PLAYER_ROUTE = 'play';
// The replayable walkthrough. Like the player, a transparentModal with an opaque
// backing (docs/mobile/mobile-sheets-vs-routes.md rule 2), so where it IS over the live
// tabs the tab bar never leaves while it is up.
const ONBOARDING_ROUTE = 'onboarding';
// The full-screen Wall display for an iPad mounted at the board. Another
// transparentModal over the live tabs, like the player.
const WALL_DISPLAY_ROUTE = 'wall-display';
// The monthly recap story, opened from the Profile tab. Another transparentModal
// over the live tabs.
const PROFILE_RECAP_ROUTE = 'profile-recap';
// The full-screen gym map (#8961). Another transparentModal, opened from Home
// straight over the live tabs (and over the board picker's sheet).
const GYM_MAP_ROUTE = 'gym-map';
// Two videos of one climb. Another transparentModal, opened from its logbook.
const COMPARE_ROUTE = 'compare';
// One video posted here. Another transparentModal, opened from its card.
const VIDEO_ROUTE = 'video';
// Posting a video to a climb. Another transparentModal, opened from the same places. A card on an iPad.
const POST_VIDEO_ROUTE = 'post-video';
// Choosing the climb for a video that another app shared. The same, opened over whatever is there.
const SHARE_VIDEO_ROUTE = 'share-video';
// The private video reviewer covers the logbook or Settings while their tabs stay mounted.
const REVIEW_VIDEOS_ROUTE = 'review-videos';

/** True when the focused route lives inside the bottom-tab navigator. */
export function isTabsRoute(segments: Segments): boolean {
  return segments[0] === TABS_GROUP;
}

/**
 * True when the native bottom tab CHROME (the tab bar) is present and STABLE — on any
 * route inside the tabs (including pushed sub-routes, which keep the tab bar), OR under
 * the player route (`/play`), the walkthrough (`/onboarding`) or the Wall display
 * (`/wall-display`, with its settings and profile pages).
 *
 * All three are `transparentModal`s (app/_layout.tsx): the tabs screen stays LIVE behind
 * them, so UIKit never snapshots the presenting view controller. That lets the tab-bar
 * metrics stay put across their open/close instead of churning. The walkthrough joined
 * the player when it stopped being a `fullScreenModal` (#5654): unmounting the
 * accessory under a transparent cover would detach it while the bar is still up, which
 * is the #5055 failure below.
 * The Wall display joined for the same reason: it opens straight over the live tabs,
 * and so did the monthly recap story (`/profile-recap`), opened from the Profile tab,
 * and the full-screen gym map (`/gym-map`), opened from Home.
 *
 * The walkthrough's clause is now deliberately WIDER than the truth. Since Settings
 * became a root destination, its replay rows push `/onboarding` over `/settings` —
 * a root push that already covered the bar — so on that path this predicate drives a
 * full `setBottomAccessory:` / `setBottomAccessory:nil` pair against a tab bar nobody
 * can see: attached when the walkthrough opens over Settings, detached again when
 * "Customize" pops back to Settings. (Leaving via `dismissTo('/(tabs)/climbs')` pops
 * both root screens in one action, so the host never detaches there, and the
 * walkthrough has no other exit — its gesture is off and each step swallows Android
 * back.) The tab-bar height reserved meanwhile goes unread, since the walkthrough's
 * steps consume no bottom chrome.
 *
 * That churn is the cheap side of the trade, and it happens entirely under cover:
 * #5055 is a detach while the bar is ON SCREEN, which none of these transitions is.
 * Narrowing the clause would buy the expensive side — the route is still reachable by
 * deep link straight over the live tabs, and there the host WOULD detach with the bar
 * up, which is #5055 exactly. Segments alone cannot tell the two entries apart, and
 * this predicate is not worth making navigation-state-aware to save a hidden remount.
 *
 * Drives the tab-bar height/padding in `useBottomChromeMetrics`, and — through
 * `isAccessoryHostRoute`, which is this predicate under another name — the native
 * bottom-accessory host mount. Where the bar is up, the host is mounted; the two
 * cannot drift apart without re-breaking #5055.
 */
export function isTabsChromeRoute(segments: Segments): boolean {
  return (
    segments[0] === TABS_GROUP ||
    segments[0] === PLAYER_ROUTE ||
    segments[0] === ONBOARDING_ROUTE ||
    segments[0] === WALL_DISPLAY_ROUTE ||
    segments[0] === PROFILE_RECAP_ROUTE ||
    segments[0] === GYM_MAP_ROUTE ||
    isVideoRoute(segments) ||
    segments[0] === 'privacy-consent'
  );
}

/**
 * True only on a tab's own top-level page — its index (`/(tabs)/home`,
 * `/(tabs)/climbs`, …), never a pushed sub-route inside that tab (session detail,
 * settings, climb filters, the climb redirector). A tab index is the only route
 * that's ≤ 2 segments deep under `(tabs)` (`['(tabs)']` or `['(tabs)', '<tab>']`);
 * every sub-route is `['(tabs)', '<tab>', …]` (≥ 3). The current-climb accessory
 * bar shows only on these top-level tab surfaces.
 */
export function isTopLevelTabRoute(segments: Segments): boolean {
  return segments[0] === TABS_GROUP && segments.length <= 2;
}

/**
 * True when the full-screen now-playing player route (`/play`) is focused.
 *
 * The player is a self-contained surface with its own queue UI. On iOS the native
 * bottom accessory is deliberately kept mounted under the transparent player (see
 * `isAccessoryHostRoute`) and stays occluded behind it, so nothing doubles and the
 * tab-bar height doesn't churn.
 */
export function isPlayerRoute(segments: Segments): boolean {
  return segments[0] === PLAYER_ROUTE;
}

const VIDEO_ROUTES: ReadonlySet<string> = new Set([
  VIDEO_ROUTE,
  COMPARE_ROUTE,
  POST_VIDEO_ROUTE,
  SHARE_VIDEO_ROUTE,
  REVIEW_VIDEOS_ROUTE,
]);

/** True on the screens about videos, which cover the whole screen. */
export function isVideoRoute(segments: Segments): boolean {
  return VIDEO_ROUTES.has(segments[0] ?? '');
}

/**
 * True when the full-screen Wall display (`/wall-display`) or a page pushed inside
 * it is focused. It covers the tab bar, the sidebar and the bottom accessory, so
 * the shell behind it skips its own wall surfaces and player pane.
 */
export function isWallDisplayRoute(segments: Segments): boolean {
  return segments[0] === WALL_DISPLAY_ROUTE;
}

/**
 * True on the surfaces where the current-climb bar is SHOWN to the climber: a
 * top-level tab page, OR under the player (`/play`). Pushed tab sub-routes and root
 * pushes/modals are not — the bar is hidden there (#3253).
 *
 * This is a presentation gate, not a mount gate. It drives the JS `PersistentQueueBar`
 * (Android / iOS 18 / tablets) and the bottom-chrome reserve that goes with it — surfaces with
 * no UIKit layout coupling, where hiding costs nothing. The native
 * `NativeTabs.BottomAccessory` HOST is gated by `isAccessoryHostRoute` instead, which
 * is deliberately wider; see its docblock for why the two must not be merged.
 */
export function isAccessorySurfaceRoute(segments: Segments): boolean {
  return isTopLevelTabRoute(segments) || isPlayerRoute(segments);
}

/**
 * True where the native `NativeTabs.BottomAccessory` HOST must stay MOUNTED. Identical
 * to `isTabsChromeRoute` by construction, and that identity is the point.
 *
 * The accessory lives INSIDE the iOS 26 tab bar, so attaching or detaching it while the
 * bar is on screen re-lays-out the bar. A detach runs
 * `[_controller setBottomAccessory:nil animated:YES]` with nothing invalidating
 * `-[UITabBar layoutSubviews]`, which owns the frame of the docked `role="search"`
 * Climbs item — leaving it drawn wrong and hit-testing to nowhere until the process
 * restarts (#5055). The same mechanism was device-observed on the player route in
 * `126538345` ("unmounting the accessory instead churned the native tab-bar height and
 * shoved the docked Climbs search field"), and cured the same way: keep it mounted.
 *
 * So the host mounts exactly when the bar is up, and unmounts only when the whole tab
 * view controller leaves (root pushes/modals) — where the accessory co-detaches with the
 * bar, which is the case `d12aa606a` device-verified as safe. Climbs has been an
 * ordinary tab since #6827, not the docked search item; the rule stands for the bar.
 *
 * NOT interchangeable with `isAccessorySurfaceRoute`: that one is narrower and keeps the
 * bar hidden on sub-routes for the JS bar. Narrowing THIS one back to it reintroduces
 * #5055.
 *
 * Why a separate name rather than calling `isTabsChromeRoute` at the call sites: the two
 * answer different questions that happen to have the same answer. "Is the tab bar on
 * screen?" is a fact about chrome; "must the accessory host stay mounted?" is a
 * constraint about UIKit layout, and it is the one that carries the #5055 reasoning. A
 * call site spelled `isTabsChromeRoute` reads like an incidental coupling someone may
 * tighten; spelled `isAccessoryHostRoute` it reads as the contract it is, and leads
 * whoever follows it here. The identity is asserted by a table-driven test in
 * `__tests__/route-segments.test.ts`, so the alias cannot silently drift into a lie.
 */
export function isAccessoryHostRoute(segments: Segments): boolean {
  return isTabsChromeRoute(segments);
}

// The Session tab's route name (it predates the tab's current label).
const SESSION_TAB = 'record';

/**
 * The Session tab offers Start workout inline, so the floating copy can hide
 * there. An armed rest still needs its pill to open the manual controls.
 * The host and its reserve both read `restTimerPillHiddenOnRoute`.
 */
export function isRestTimerPillHiddenRoute(segments: Segments): boolean {
  return isTopLevelTabRoute(segments) && segments[1] === SESSION_TAB;
}

/**
 * Tab sub-routes whose bottom controls sit where the accessory platter draws: the
 * full-screen hold-type and zone filter boards, in the two stacks that push them
 * (Climbs, and Discover for a playlist's filters). Their mode toggle and chip row
 * live at the bottom of the screen, and on iOS 26 the platter covered them.
 */
const FILTER_BOARD_ROUTES: ReadonlySet<string> = new Set(['holds', 'zone']);
const ACCESSORY_HIDDEN_TAB_ROUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  climbs: FILTER_BOARD_ROUTES,
  discover: FILTER_BOARD_ROUTES,
};

/**
 * True where the native accessory platter must be HIDDEN while its host stays
 * mounted: the filter boards above. (The Wall display needs no entry: it is a root
 * modal that covers the platter.) Hiding goes through react-native-screens'
 * `bottomAccessoryHidden` prop, not an unmount: the React host and its content stay alive, and the patched
 * `applyBottomAccessoryVisibility` schedules the tab-bar relayout on that edge too
 * (patches/react-native-screens@4.26.2.patch), which is the #5055 fix. This is a
 * narrow exception to `isAccessoryHostRoute`, never a replacement for it.
 */
export function isAccessoryHiddenRoute(segments: Segments): boolean {
  const activeTab = tabsActiveSegment(segments);
  const hiddenRoutes = ACCESSORY_HIDDEN_TAB_ROUTES[activeTab ?? ''];
  return !!hiddenRoutes && hiddenRoutes.has(segments[2] ?? '');
}

/**
 * The focused tab's route segment (e.g. `'climbs'`), or `null` when the focused
 * route is not inside the tab navigator. Segment 0 is the `(tabs)` group, so the
 * tab name is segment 1. Used by the iPad sidebar to highlight the active row
 * without indexing the route-typed tuple directly.
 */
export function tabsActiveSegment(segments: Segments): string | null {
  return isTabsRoute(segments) ? (segments[1] ?? null) : null;
}

/**
 * The last tab the climber was on: the focused tab on a tab route, otherwise
 * `previousTab` unchanged. Root routes (the player, and the pages the player
 * pushes over itself, like a crew member's profile or the moderation page) sit
 * on top of the live tabs, so the tab beneath them is still the one they were
 * opened from. `null` until the first tab route.
 */
export function rememberBoardArtTab(segments: Segments, previousTab: string | null): string | null {
  return tabsActiveSegment(segments) ?? previousTab;
}

/**
 * The tab whose board art is on screen, given the remembered tab
 * (`rememberBoardArtTab`). That is the focused tab, except under the player
 * (`/play`): the player is a `transparentModal` over the live tabs, and its
 * open and close animations show the tab beneath it, so that tab still counts
 * as on screen (issue #7081). Any other root route answers `null`, so no tab
 * counts while it is up.
 */
export function boardArtFocusedTab(segments: Segments, rememberedTab: string | null): string | null {
  return isPlayerRoute(segments) ? rememberedTab : tabsActiveSegment(segments);
}

const PUSHED_ROOT_ROUTES: ReadonlySet<string> = new Set(['users', 'settings']);

/**
 * True where the app's own toasts are drawn over the page: the tabs and the pages pushed over them. On iOS
 * every modal and cover lies on top of them. A route this doesn't know counts as one of those.
 */
export function isToastInSight(segments: Segments): boolean {
  if (isTabsRoute(segments)) {
    return !(segments[1] === SESSION_TAB && segments[2] === 'summary');
  }
  return PUSHED_ROOT_ROUTES.has(segments[0] ?? '');
}
