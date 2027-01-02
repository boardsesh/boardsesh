import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getShareExtensionKeyMock = vi.fn();
vi.mock('expo-share-intent', () => ({
  getShareExtensionKey: () => getShareExtensionKeyMock(),
}));

import { redirectSystemPath } from '../../../app/+native-intent';
import { setSetting } from '../../settings/hooks';
import { updateConsentState } from '../consent-state';
import { consumeConsentDestination } from '../consent-navigation';
import { buildCompClaimLink } from '../comps/comp-claim-link';

const JOIN_LINK = '/join/123e4567-e89b-12d3-a456-426614174000';

describe('redirectSystemPath', () => {
  beforeEach(() => {
    getShareExtensionKeyMock.mockReset();
  });

  it('redirects the share-extension deep link to the home route on cold start', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: 'com.boardsesh.app://share?dataUrl=SHAREKEY', initial: true })).toBe('/');
  });

  it('returns empty (skips re-navigation) for a warm share so Home is not remounted', () => {
    // initial:false = app already running. Returning '/' here re-fires the root
    // home redirect and remounts the Home tab tree on every share; '' makes Expo
    // Router skip the navigation and lets ShareTargetProvider drive /share-beta.
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: 'com.boardsesh.app://share?dataUrl=SHAREKEY', initial: false })).toBe('');
  });

  it.each([true, false])(
    'opens dedicated referral links without sending the name through the router (initial=%s)',
    (initial) => {
      grantAnalyticsForTest();
      expect(redirectSystemPath({ path: 'https://www.boardsesh.com/r/ChalkFox42?igsh=123', initial })).toBe(
        '/referrals',
      );
      expect(redirectSystemPath({ path: 'https://bse.sh/r/ChalkFox42?igsh=123', initial })).toBe('/referrals');
      expect(redirectSystemPath({ path: 'https://bse.sh/r/ChalkFox42/extra', initial })).toBe('/shared/invalid/link');
    },
  );

  it('leaves ordinary deep links untouched', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: JOIN_LINK, initial: true })).toBe(JOIN_LINK);
  });

  it.each([true, false])("passes a judge's comp claim link through to the claim screen (initial=%s)", (initial) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    const link = buildCompClaimLink('eyJlbnRyYW50VXVpZCI6ImEifQ.sig', 'comp-1');
    expect(redirectSystemPath({ path: link, initial })).toBe(link);
  });

  it.each([true, false])('routes short links before Expo treats a board code as a slug (initial=%s)', (initial) => {
    const path = 'https://bse.sh/b/7Kp3mQ2x';
    expect(redirectSystemPath({ path, initial })).toBe('/shared/b/7Kp3mQ2x');
    expect(redirectSystemPath({ path: `${path}?invite=secret#fragment`, initial })).toBe('/shared/b/7Kp3mQ2x');
    expect(redirectSystemPath({ path: `${path}/x`, initial })).toBe('/shared/invalid/link');
    const ordinary = 'https://www.boardsesh.com/b/7Kp3mQ2x';
    expect(redirectSystemPath({ path: ordinary, initial })).toBe(ordinary);
  });

  it.each([
    'https://www.boardsesh.com/playlists/5d3b1c7e-2a4f-4f0e-9d53-6f1a2b3c4d5e',
    'https://www.boardsesh.com/es/playlists/5d3b1c7e-2a4f-4f0e-9d53-6f1a2b3c4d5e',
  ])('hands a shared playlist link to the router unchanged (%s)', (playlistLink) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: playlistLink, initial: true })).toBe(playlistLink);
    expect(redirectSystemPath({ path: playlistLink, initial: false })).toBe(playlistLink);
  });

  // #6289: the start-up tab is for a plain launch. A link opens where it
  // points, cold or warm, and never detours through the launcher route.
  it.each([true, false])('keeps a deep link on its own route with Climbs chosen to start (initial=%s)', (initial) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    const climbLink = 'https://boardsesh.com/b/the-gym/40/view/crimpy-thing-0A1B2C3D4E5F60718293A4B5C6D7E8F9';
    setSetting('startupScreen', 'climbs');
    try {
      expect(redirectSystemPath({ path: JOIN_LINK, initial })).toBe(JOIN_LINK);
      expect(redirectSystemPath({ path: climbLink, initial })).toBe(climbLink);
    } finally {
      setSetting('startupScreen', 'home');
    }
  });

  it.each([
    ['https://boardsesh.com', true],
    ['https://boardsesh.com', false],
    ['https://www.boardsesh.com', true],
    ['https://www.boardsesh.com', false],
  ])('preserves an unlisted wall share query from %s (initial=%s)', (origin, initial) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    const shareUrl = `${origin}/b/my-wall/40/list?wall=123e4567-e89b-12d3-a456-426614174000`;
    expect(redirectSystemPath({ path: shareUrl, initial })).toBe(shareUrl);
  });

  it('falls through to the original path (never reroutes) when getShareExtensionKey throws', () => {
    // Off-native (web, tests, module not loaded) getShareExtensionKey can throw.
    getShareExtensionKeyMock.mockImplementation(() => {
      throw new Error('native module not loaded');
    });
    expect(redirectSystemPath({ path: JOIN_LINK, initial: true })).toBe(JOIN_LINK);
  });

  // The browser-OAuth fallback (src/lib/auth.ts raceBrowserSignIn) owns the
  // auth/callback deep link via its own Linking listener; redirectSystemPath must
  // return '' so Expo Router doesn't flash +not-found on the non-existent route.
  const CALLBACK = 'com.boardsesh.app://auth/callback?transferToken=tok-1&next=%2F';

  it('skips navigation for the OAuth callback deep link on cold start', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: CALLBACK, initial: true })).toBe('');
  });

  it('skips navigation for the OAuth callback deep link on a warm open', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: CALLBACK, initial: false })).toBe('');
  });

  it('also matches the bare-path callback form (defensive against Expo normalising the URL)', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: '/auth/callback?transferToken=tok-2', initial: false })).toBe('');
  });

  it('suppresses the callback even when getShareExtensionKey throws (guard runs before the share branch)', () => {
    // The load-bearing property: the callback guard is checked before the
    // throwing getShareExtensionKey() call, so an off-native throw can't let the
    // callback fall through to navigation.
    getShareExtensionKeyMock.mockImplementation(() => {
      throw new Error('native module not loaded');
    });
    expect(redirectSystemPath({ path: CALLBACK, initial: true })).toBe('');
  });

  // Existing OTA-preview PR comments outlive the retired custom preview route.
  // New builds land each old link on What's New. Preview selection is available
  // from More and the user drawer.
  it.each([
    'com.boardsesh.app://preview/pr-1234',
    'com.boardsesh.app:///preview/pr-1234',
    '/preview/pr-1234',
    'https://boardsesh.com/preview/pr-1234',
    'https://www.boardsesh.com/preview/pr-1234',
  ])("lands the legacy preview link on What's New: %s", (path) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path, initial: true })).toBe('/changelog');
  });

  it('normalises the preview link even when getShareExtensionKey throws', () => {
    getShareExtensionKeyMock.mockImplementation(() => {
      throw new Error('native module not loaded');
    });
    expect(redirectSystemPath({ path: 'com.boardsesh.app://preview/pr-1234', initial: true })).toBe('/changelog');
  });

  it('does not rewrite a scheme link that merely starts with the word preview', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: 'com.boardsesh.app://previews/pr-1234', initial: true })).toBe(
      'com.boardsesh.app://previews/pr-1234',
    );
  });

  it('does not rewrite a non-preview branch', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: '/preview/production', initial: true })).toBe('/preview/production');
  });

  // The iPad "On the Wall" tab became the full-screen Wall display.
  it.each([
    'com.boardsesh.app://wall',
    'com.boardsesh.app:///wall',
    'com.boardsesh.app://wall/',
    'com.boardsesh.app://wall?screenshotCppScene=kiosk',
    '/wall',
    '/(tabs)/wall',
  ])('opens the Wall display for the old wall tab link: %s', (path) => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path, initial: false })).toBe('/wall-display');
  });

  it.each(['com.boardsesh.app://wall-display', '/walls', 'https://boardsesh.com/b/my-wall/40/list?wall=abc'])(
    'leaves a link that only mentions a wall alone: %s',
    (path) => {
      getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
      expect(redirectSystemPath({ path, initial: false })).toBe(path);
    },
  );

  it('does not treat a non-callback deep link on the same scheme as the callback', () => {
    getShareExtensionKeyMock.mockReturnValue('SHAREKEY');
    expect(redirectSystemPath({ path: 'com.boardsesh.app://join/some-session', initial: true })).toBe(
      'com.boardsesh.app://join/some-session',
    );
  });
});

beforeEach(() => grantAnalyticsForTest());

describe('isolated story deep links before consent', () => {
  beforeEach(() => {
    updateConsentState({ settled: false });
    consumeConsentDestination();
    vi.stubGlobal('__DEV__', true);
  });
  afterEach(() => {
    consumeConsentDestination();
    vi.unstubAllGlobals();
  });

  it.each([true, false])('opens stories without the application consent provider (initial=%s)', (initial) => {
    for (const path of [
      'com.boardsesh.app://dev/stories/player--tension?theme=dark&shot=123',
      'com.boardsesh.app:///dev/stories/player--kilter',
      '/dev/stories',
      '/dev/story-tabs/climbs?storyId=climbs--default',
    ]) {
      expect(redirectSystemPath({ path, initial })).toBe(path);
      expect(consumeConsentDestination()).toBeNull();
    }
  });

  it('still defers application routes and similarly named paths', () => {
    for (const path of ['/join/session', '/dev/stories-other', '/dev/story-tabs-other']) {
      expect(redirectSystemPath({ path, initial: false })).toBe('');
      expect(consumeConsentDestination()).toBe(path);
    }
  });

  it('keeps the short-link destination through consent', () => {
    expect(redirectSystemPath({ path: 'https://bse.sh/c/7Kp3mQ2x', initial: true })).toBe('/');
    expect(consumeConsentDestination()).toBe('/shared/c/7Kp3mQ2x');
  });

  it('does not bypass consent in production', () => {
    vi.stubGlobal('__DEV__', false);
    const path = '/dev/stories/player--kilter';
    expect(redirectSystemPath({ path, initial: true })).toBe('/');
    expect(consumeConsentDestination()).toBe(path);
  });
});
