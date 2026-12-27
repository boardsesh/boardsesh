import { describe, it, expect } from 'vitest';
import {
  boardArtFocusedTab,
  rememberBoardArtTab,
  isTabsRoute,
  isTopLevelTabRoute,
  isAccessorySurfaceRoute,
  isAccessoryHostRoute,
  isAccessoryHiddenRoute,
  isRestTimerPillHiddenRoute,
  isTabsChromeRoute,
  isToastInSight,
  isWallDisplayRoute,
} from '../route-segments';

describe('isTabsRoute', () => {
  it('is true anywhere inside the tab navigator', () => {
    expect(isTabsRoute(['(tabs)'])).toBe(true);
    expect(isTabsRoute(['(tabs)', 'climbs'])).toBe(true);
    expect(isTabsRoute(['(tabs)', 'profile'])).toBe(true);
  });

  it('is false outside the tab navigator', () => {
    expect(isTabsRoute(['auth'])).toBe(false);
    expect(isTabsRoute(['(modal)', 'session'])).toBe(false);
    expect(isTabsRoute([])).toBe(false);
  });
});

describe('isToastInSight', () => {
  it('is true on the tabs and the pages pushed over them, and nowhere else', () => {
    const inSight = [['(tabs)', 'home'], ['(tabs)', 'profile', 'videos'], ['users', '[userId]'], ['settings']];
    const covered = [
      [],
      ['play'],
      ['video'],
      ['post-video'],
      ['compare'],
      ['(tabs)', 'record', 'summary'],
      ['new-one'],
    ];
    expect(inSight.map(isToastInSight)).toEqual(inSight.map(() => true));
    expect(covered.map(isToastInSight)).toEqual(covered.map(() => false));
  });
});

describe('isTopLevelTabRoute', () => {
  it('is true on a tab index (≤ 2 segments deep under (tabs))', () => {
    expect(isTopLevelTabRoute(['(tabs)'])).toBe(true);
    expect(isTopLevelTabRoute(['(tabs)', 'home'])).toBe(true);
    expect(isTopLevelTabRoute(['(tabs)', 'climbs'])).toBe(true);
    expect(isTopLevelTabRoute(['(tabs)', 'profile'])).toBe(true);
  });

  it('is false on a pushed sub-route inside a tab (≥ 3 segments)', () => {
    expect(isTopLevelTabRoute(['(tabs)', 'climbs', 'create'])).toBe(false);
    expect(isTopLevelTabRoute(['(tabs)', 'climbs', '[climbUuid]'])).toBe(false);
    expect(isTopLevelTabRoute(['(tabs)', 'home', 'session', '[sessionId]'])).toBe(false);
    expect(isTopLevelTabRoute(['(tabs)', 'profile', 'more'])).toBe(false);
  });

  it('is false outside the tabs group', () => {
    expect(isTopLevelTabRoute(['play'])).toBe(false);
    expect(isTopLevelTabRoute(['gyms'])).toBe(false);
    expect(isTopLevelTabRoute(['auth', 'login'])).toBe(false);
    expect(isTopLevelTabRoute([])).toBe(false);
  });

  it('is false on the create-board / edit-board screens (regression test for #3298)', () => {
    // `boards` is a root Stack.Screen (app/_layout.tsx), not nested under `(tabs)`,
    // so its create/edit screens must never be treated as a top-level tab page.
    // Before #3253's allow-list rewrite, the accessory bar's route gate was a
    // deny-list (auth/gyms/player only) that let it fall through and show here,
    // overlapping BoardForm's pinned submit button (#3298).
    expect(isTopLevelTabRoute(['boards', 'create'])).toBe(false);
    expect(isTopLevelTabRoute(['boards', 'edit'])).toBe(false);
  });
});

// The JS queue toolbar's PRESENTATION gate. Deliberately narrower than
// isAccessoryHostRoute (the native host's MOUNT gate) — these cases stay put as the
// pin that #5055's fix moved the mount gate and left this one alone.
describe('isAccessorySurfaceRoute', () => {
  it('is true on a top-level tab page and under the player', () => {
    expect(isAccessorySurfaceRoute(['(tabs)', 'home'])).toBe(true);
    expect(isAccessorySurfaceRoute(['(tabs)', 'climbs'])).toBe(true);
    // Kept mounted (occluded) under the transparent player to avoid tab-bar churn.
    expect(isAccessorySurfaceRoute(['play'])).toBe(true);
  });

  it('is false on tab sub-routes and other root surfaces', () => {
    expect(isAccessorySurfaceRoute(['(tabs)', 'climbs', 'create'])).toBe(false);
    expect(isAccessorySurfaceRoute(['(tabs)', 'home', 'session', '[sessionId]'])).toBe(false);
    expect(isAccessorySurfaceRoute(['gyms'])).toBe(false);
    expect(isAccessorySurfaceRoute(['auth', 'login'])).toBe(false);
    // The walkthrough keeps the host mounted underneath, but nothing of the
    // accessory is on show over its opaque cover.
    expect(isAccessorySurfaceRoute(['onboarding'])).toBe(false);
    // The Wall display covers the bottom accessory: the kiosk is the whole screen.
    expect(isAccessorySurfaceRoute(['wall-display'])).toBe(false);
    expect(isAccessorySurfaceRoute([])).toBe(false);
  });

  it('is false on the create-board / edit-board screens (regression test for #3298)', () => {
    // Pins the JS PersistentQueueBar's mount gate off the create/edit board
    // screens — see the isTopLevelTabRoute case above for the full context.
    expect(isAccessorySurfaceRoute(['boards', 'create'])).toBe(false);
    expect(isAccessorySurfaceRoute(['boards', 'edit'])).toBe(false);
  });
});

describe('isAccessoryHostRoute', () => {
  // Where the native NativeTabs.BottomAccessory host must stay MOUNTED. Detaching it
  // while the iOS 26 tab bar is on screen leaves the docked role="search" Climbs item
  // on a stale frame, unhittable until a force-quit (#5055).
  it('is true anywhere the tab bar is on screen, pushed sub-routes included', () => {
    expect(isAccessoryHostRoute(['(tabs)', 'climbs'])).toBe(true);
    expect(isAccessoryHostRoute(['(tabs)', 'discover', '[playlist_uuid]'])).toBe(true);
    expect(isAccessoryHostRoute(['(tabs)', 'home', 'session', '[sessionId]'])).toBe(true);
    expect(isAccessoryHostRoute(['(tabs)', 'climbs', 'holds'])).toBe(true);
    // Kept mounted (occluded) under the transparent player, same as before.
    expect(isAccessoryHostRoute(['play'])).toBe(true);
    // And under the walkthrough, a transparentModal over the live tabs since #5654
    // (it was a fullScreenModal, which snapshots the tabs: rule 2).
    expect(isAccessoryHostRoute(['onboarding'])).toBe(true);
    // And under the Wall display, another transparentModal straight over the tabs.
    expect(isAccessoryHostRoute(['wall-display'])).toBe(true);
    expect(isAccessoryHostRoute(['wall-display', 'settings'])).toBe(true);
    // And under the monthly recap story, opened from the Profile tab.
    expect(isAccessoryHostRoute(['profile-recap'])).toBe(true);
    expect(isAccessoryHostRoute(['compare'])).toBe(true);
    expect(isAccessoryHostRoute(['video'])).toBe(true);
    expect(isAccessoryHostRoute(['post-video'])).toBe(true);
    expect(isAccessoryHostRoute(['share-video'])).toBe(true);
    // And under the full-screen gym map and the gym page pushed inside it.
    expect(isAccessoryHostRoute(['gym-map'])).toBe(true);
    expect(isAccessoryHostRoute(['gym-map', 'gym', '[gym]'])).toBe(true);
  });

  it('is false on root pushes and modals, where the tab bar leaves too', () => {
    expect(isAccessoryHostRoute(['boards', 'create'])).toBe(false);
    expect(isAccessoryHostRoute(['auth', 'login'])).toBe(false);
    expect(isAccessoryHostRoute(['gyms'])).toBe(false);
    expect(isAccessoryHostRoute(['share-beta'])).toBe(false);
    expect(isAccessoryHostRoute([])).toBe(false);
  });

  it('agrees with isTabsChromeRoute on every route (the accessory lives in the bar)', () => {
    // The identity IS the contract: the host mounts exactly when the bar is up. A future
    // narrowing of one without the other is what re-breaks #5055, so pin them together.
    const routes: ReadonlyArray<readonly string[]> = [
      [],
      ['(tabs)'],
      ['(tabs)', 'home'],
      ['(tabs)', 'climbs'],
      ['(tabs)', 'climbs', 'create'],
      ['(tabs)', 'discover', '[playlist_uuid]'],
      ['(tabs)', 'discover', 'smart', '[type]'],
      ['(tabs)', 'profile', 'session', '[sessionId]'],
      ['play'],
      ['boards', 'create'],
      ['boards', 'edit'],
      ['auth', 'login'],
      ['gyms'],
      ['onboarding'],
      ['wall-display'],
      ['wall-display', 'users', '[userId]'],
      ['profile-recap'],
      ['compare'],
      ['video'],
      ['post-video'],
      ['share-video'],
      ['gym-map'],
      ['gym-map', 'gym', '[gym]'],
    ];
    for (const segments of routes) {
      expect(isAccessoryHostRoute(segments)).toBe(isTabsChromeRoute(segments));
    }
  });
});

describe('isWallDisplayRoute', () => {
  it('is true on the Wall display and the pages pushed inside it', () => {
    expect(isWallDisplayRoute(['wall-display'])).toBe(true);
    expect(isWallDisplayRoute(['wall-display', 'settings', 'board-look'])).toBe(true);
  });

  it('is false everywhere else, the tabs included', () => {
    expect(isWallDisplayRoute(['(tabs)', 'climbs'])).toBe(false);
    expect(isWallDisplayRoute(['play'])).toBe(false);
    expect(isWallDisplayRoute([])).toBe(false);
  });
});

describe('isAccessoryHiddenRoute', () => {
  it('is true on the hold-type and zone filter boards', () => {
    expect(isAccessoryHiddenRoute(['(tabs)', 'climbs', 'holds'])).toBe(true);
    expect(isAccessoryHiddenRoute(['(tabs)', 'climbs', 'zone'])).toBe(true);
  });

  it("is true on the Discover stack's copies, which a playlist's filters push", () => {
    expect(isAccessoryHiddenRoute(['(tabs)', 'discover', 'holds'])).toBe(true);
    expect(isAccessoryHiddenRoute(['(tabs)', 'discover', 'zone'])).toBe(true);
  });

  it('is false everywhere else', () => {
    expect(isAccessoryHiddenRoute(['(tabs)', 'climbs'])).toBe(false);
    expect(isAccessoryHiddenRoute(['(tabs)', 'climbs', 'setters'])).toBe(false);
    expect(isAccessoryHiddenRoute(['(tabs)', 'discover', '[playlist_uuid]'])).toBe(false);
    expect(isAccessoryHiddenRoute(['(tabs)', 'discover', 'playlist-setters'])).toBe(false);
    expect(isAccessoryHiddenRoute(['(tabs)', 'home', 'holds'])).toBe(false);
    expect(isAccessoryHiddenRoute(['play'])).toBe(false);
    // The Wall display covers the platter as a root modal; nothing to hide.
    expect(isAccessoryHiddenRoute(['wall-display'])).toBe(false);
    expect(isAccessoryHiddenRoute([])).toBe(false);
  });
});

describe('isRestTimerPillHiddenRoute', () => {
  it("hides the pill on the Session tab's own page, where its settings sit inline", () => {
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'record'])).toBe(true);
  });

  it('keeps the pill on pushed Session pages and every other screen', () => {
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'record', 'summary'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'record', 'settings'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'home'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'climbs'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['(tabs)', 'discover', '[playlist_uuid]'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['(tabs)'])).toBe(false);
    expect(isRestTimerPillHiddenRoute(['play'])).toBe(false);
    expect(isRestTimerPillHiddenRoute([])).toBe(false);
  });
});

describe('boardArtFocusedTab', () => {
  it('is the focused tab on a tab route, whatever came before', () => {
    expect(boardArtFocusedTab(['(tabs)', 'discover'], 'climbs')).toBe('discover');
    expect(boardArtFocusedTab(['(tabs)', 'climbs', 'abc-uuid'], null)).toBe('climbs');
  });

  it('keeps the tab the player opened over', () => {
    expect(boardArtFocusedTab(['play'], 'climbs')).toBe('climbs');
  });

  it('knows no tab under a player the app launched into', () => {
    expect(boardArtFocusedTab(['play'], null)).toBeNull();
  });

  it('counts no tab under any other root route', () => {
    expect(boardArtFocusedTab(['user-drawer'], 'climbs')).toBeNull();
    expect(boardArtFocusedTab(['wall-display'], 'climbs')).toBeNull();
  });
});

describe('rememberBoardArtTab', () => {
  it('takes the focused tab on a tab route', () => {
    expect(rememberBoardArtTab(['(tabs)', 'discover'], 'climbs')).toBe('discover');
  });

  it('keeps the last tab through the player and the root pages it pushes', () => {
    expect(rememberBoardArtTab(['play'], 'climbs')).toBe('climbs');
    expect(rememberBoardArtTab(['moderation'], 'climbs')).toBe('climbs');
    expect(rememberBoardArtTab(['users', 'abc'], 'climbs')).toBe('climbs');
  });

  it('knows no tab before the first tab route', () => {
    expect(rememberBoardArtTab(['play'], null)).toBeNull();
  });
});
