// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';
import type { MoreFormModel, MoreSection } from '../../../MoreForm.types';
import type { SavedComparison } from '../../../video-compare/use-comparisons';
import type { NoticesState } from '../notices-section';

const { phone } = vi.hoisted(() => ({
  phone: {
    compares: true as boolean | undefined,
    model: null as MoreFormModel | null,
    /** Every page that was drawn, to see what it does while things come in. */
    drawn: [] as MoreFormModel[],
    masks: 0,
    archive: null as Archive | null,
    saved: null as SavedComparison[] | null,
    shown: true,
    posts: false,
    watches: false,
    asking: false,
    notices: null as NoticesState | null,
    album: null as MoreSection | null,
    pushed: [] as unknown[],
    opened: [] as unknown[],
    tracked: [] as unknown[],
  },
}));
vi.mock('expo-router', () => ({ Redirect: ({ href }: { href: string }) => <p>to {href}</p> }));
vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('posthog-react-native', async () => {
  const { useEffect } = await import('react');
  return {
    PostHogMaskView: ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        phone.masks += 1;
      }, []);
      return children;
    },
  };
});
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  scopedRouter: { push: (to: unknown) => phone.pushed.push(to) },
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({
  useArchive: () => phone.archive,
  useArchiveRevision: () => 0,
}));
vi.mock('../../../attempts/open-attempts', () => ({ openAllVideos: (owner: string) => phone.opened.push(owner) }));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => {}, hapticSelection: () => {} }));
vi.mock('../../../../lib/settings-analytics', () => ({
  trackSettingChanged: (...changed: unknown[]) => phone.tracked.push(changed),
}));
vi.mock('../../../../lib/video-compare/comparison-store', () => ({
  comparedVideosSize: (comparisons: unknown[]) => comparisons.length * 80_000_000,
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => async () => true }));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: () => {} }) }));
vi.mock('../../../../settings', () => ({
  useSetting: () => [phone.shown, (shown: boolean) => void (phone.shown = shown)],
}));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    phone.model = model;
    phone.drawn.push(model);
    return null;
  },
}));
vi.mock('../use-video-notices', () => ({
  useVideoNotices: (isEnabled: boolean) => (isEnabled ? phone.notices : null),
}));
vi.mock('../use-album', () => ({ useAlbum: (archive: unknown) => (archive ? phone.album : null) }));
vi.mock('../use-watching', () => ({ useWatching: () => ({ kind: 'loading' }) }));
vi.mock('../use-speed-settings', () => ({ useSpeedSettings: () => ({ key: 'videoSpeeds', rows: [] }) }));
vi.mock('../use-rail-settings', () => ({ useRailSettings: () => ({ key: 'railButtons', rows: [] }) }));
vi.mock('../../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.compares }));
vi.mock('../../../video-compare/use-comparisons', () => ({
  useComparisons: (owner: string | undefined) => (owner ? phone.saved : null),
}));
vi.mock('../../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.posts, canWatch: phone.watches, isAsking: phone.asking }),
}));

import { notifyArchive } from '../../../../lib/attempts/changes';
import { comparison } from '../../../../lib/video-compare/__tests__/comparison-fixture';
import { setPersonalFailure } from '../personal-status';
import { VideoButtonsScreen } from '../VideoButtonsScreen';
import { VideosSettingsScreen } from '../VideosSettingsScreen';
import { fakeLibrary, stored } from './fake-library';

/** A row, by its key, of the kind the test expects. */
function row<Kind extends 'nav' | 'button' | 'toggle' | 'value'>(kind: Kind, key: string, model = phone.model) {
  const found = model?.sections.flatMap(({ rows }) => rows).find((each) => each.key === key);
  if (found?.kind !== kind) {
    throw new Error(`no ${kind} row ${key}`);
  }
  return found as Extract<typeof found, { kind: Kind }>;
}
const keys = () => phone.model?.sections.map(({ key, rows }) => [key, ...rows.map((each) => each.key)].join(' '));
const settle = () => act(async () => {});

beforeEach(() => {
  Object.assign(phone, {
    compares: true,
    model: null,
    drawn: [],
    masks: 0,
    archive: null,
    saved: [{ comparison: comparison(), playable: true }],
    shown: true,
    posts: false,
    watches: false,
    asking: false,
    notices: null,
    album: null,
    pushed: [],
    opened: [],
    tracked: [],
  });
});
afterEach(cleanup);

describe('Settings › Videos', () => {
  it.each([VideosSettingsScreen, VideoButtonsScreen])(
    'sends a link back when this climber can do nothing with videos, once that is known',
    (Screen) => {
      const back = Screen === VideosSettingsScreen ? 'to /settings' : 'to /settings/videos';
      phone.compares = undefined;
      const { container, rerender } = render(<Screen />);
      expect([container.textContent, phone.model]).toEqual(['', null]);
      Object.assign(phone, { compares: false, asking: true });
      rerender(<Screen />);
      expect([container.textContent, phone.model]).toEqual(['', null]);
      phone.asking = false;
      rerender(<Screen />);
      expect([container.textContent, phone.model]).toEqual([back, null]);
    },
  );

  it('is short: their videos, the storage and one row for the buttons', async () => {
    const { asArchive } = fakeLibrary([stored(), stored({ climbUuid: 'two', localBytes: 1_000_000_000 })], {
      count: 3,
      bytes: 40_000_000,
    });
    Object.assign(phone, { archive: asArchive, watches: true, posts: true });
    render(<VideosSettingsScreen />);
    await settle();
    expect(keys()).toEqual([
      'videos library storage',
      'buttons rail logbookCompareOfferShown',
      'watching watchHistoryLoading',
    ]);
    expect(row('nav', 'library')).toMatchObject({ label: 'Your videos', value: '4', subtitle: '3 videos need a look' });
    // Two climbs, what waits to be sorted and the copies of a comparison.
    expect(row('nav', 'storage')).toMatchObject({ label: 'Storage', value: '1.2 GB' });
    row('nav', 'library').onPress();
    row('nav', 'storage').onPress();
    row('nav', 'rail').onPress();
    expect(phone.opened).toEqual(['me']);
    expect(phone.pushed).toEqual(['/settings/video-storage', '/settings/video-buttons']);
    expect(phone.tracked).toEqual([]);
  });

  it('says on the Storage row what is wrong with personal storage, and nothing else about it', async () => {
    const library = fakeLibrary();
    phone.archive = library.asArchive;
    render(<VideosSettingsScreen />);
    await settle();
    const says = (status: string) => {
      library.archive.sync = { status, enabled: status !== 'off' };
      act(notifyArchive);
      return row('nav', 'storage').subtitle;
    };
    for (const status of ['off', 'active', 'current', 'pending']) {
      expect(says(status)).toBeUndefined();
    }
    expect(says('permission')).toBe('Access lost. Reconnect the same storage to restore your videos.');
    expect(says('space')).toBe('Free up space on your device or with your provider, then retry.');
    expect(says('unavailable')).toBe('Storage unavailable. Check your account and connection.');
    expect(says('failed')).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
    expect(says('current')).toBeUndefined();
    act(() => setPersonalFailure(library.asArchive, 'disconnect'));
    expect(row('nav', 'storage').subtitle).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
    expect(says('pending')).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
    expect(says('active')).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
    expect(says('permission')).toBe('Access lost. Reconnect the same storage to restore your videos.');
    expect(says('space')).toBe('Free up space on your device or with your provider, then retry.');
    expect(says('unavailable')).toBe('Storage unavailable. Check your account and connection.');
  });

  it('has the album right under the videos, for whoever has a library', async () => {
    const onValueChange = vi.fn();
    phone.album = {
      key: 'album',
      rows: [{ kind: 'toggle', key: 'album', label: 'Album', value: true, onValueChange }],
    };
    Object.assign(phone, { archive: fakeLibrary().asArchive, watches: true });
    render(<VideosSettingsScreen />);
    await settle();
    expect(phone.model?.sections.map(({ key }) => key)).toEqual(['videos', 'album', 'buttons', 'watching']);
    row('toggle', 'album').onValueChange(false);
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(false);
    // What they keep in Photos is not reported.
    expect(phone.tracked).toEqual([]);
    cleanup();
    phone.archive = null;
    render(<VideosSettingsScreen />);
    expect(phone.model?.sections.map(({ key }) => key)).toEqual(['videos', 'buttons', 'watching']);
  });

  it('has every row from its first frame, and fills in all numbers together', async () => {
    const { asArchive, now } = fakeLibrary();
    Object.assign(phone, { archive: asArchive, watches: true });
    render(<VideosSettingsScreen />);
    const [first] = phone.drawn;
    expect([row('nav', 'library', first).value, row('nav', 'storage', first).value]).toEqual([undefined, undefined]);
    const before = keys();
    await settle();
    expect(keys()).toEqual(before);
    expect([row('nav', 'library').value, row('nav', 'storage').value]).toEqual(['2', '160 MB']);
    const seen = new Set(phone.drawn.map((model) => row('nav', 'storage', model).value));
    expect([...seen]).toEqual([undefined, '160 MB']);
    // The form is never drawn anew inside another wrapper.
    expect(phone.masks).toBe(1);
    // The next visit starts with the last answer.
    cleanup();
    phone.drawn = [];
    now.isLocked = true;
    render(<VideosSettingsScreen />);
    expect(row('nav', 'library', phone.drawn[0]).value).toBe('2');
    await settle();
    expect(row('nav', 'storage').value).toBe('160 MB');
  });

  it('has no storage for somebody who can only watch, and no library without one', () => {
    Object.assign(phone, { compares: false, watches: true });
    render(<VideosSettingsScreen />);
    expect(keys()).toEqual(['buttons rail', 'watching watchHistoryLoading']);
    cleanup();
    Object.assign(phone, { compares: true, watches: false });
    render(<VideosSettingsScreen />);
    expect(keys()).toEqual(['videos storage', 'buttons logbookCompareOfferShown']);
  });

  it('names everything its switch hides in the Logbook, and reports only that change', () => {
    const { rerender } = render(<VideosSettingsScreen />);
    expect(row('toggle', 'logbookCompareOfferShown').label).toBe('Compare tries in the Logbook');
    phone.posts = true;
    rerender(<VideosSettingsScreen />);
    expect(row('toggle', 'logbookCompareOfferShown')).toMatchObject({
      label: 'Compare tries and Add video in the Logbook',
      value: true,
    });
    act(() => row('toggle', 'logbookCompareOfferShown').onValueChange(false));
    expect([phone.shown, phone.tracked]).toEqual([false, [['videos', 'logbookCompareOfferShown', false]]]);
  });

  it('has only the switch for Add video for someone who can not compare', () => {
    Object.assign(phone, { compares: false, posts: true });
    render(<VideosSettingsScreen />);
    expect(phone.model?.sections).toMatchObject([
      { footer: 'Shows for a week after you log a climb.', rows: [{ label: 'Add video in the Logbook' }] },
    ]);
  });

  it('puts the switches for notices last, because the server has to answer first', () => {
    phone.watches = true;
    const { rerender } = render(<VideosSettingsScreen />);
    const before = keys();
    const nothing = () => {};
    phone.notices = {
      saved: { likes: true, comments: true, commentPushes: true },
      picked: {},
      isOffline: false,
      phone: 'on',
      onChange: nothing,
      onAllow: nothing,
      onOpenSettings: nothing,
    };
    rerender(<VideosSettingsScreen />);
    expect(keys()?.slice(0, -1)).toEqual(before);
    expect(phone.model?.sections.at(-1)?.key).toBe('videoNotices');
  });
});

it('sends whoever can not watch from the page about the buttons to the first one', () => {
  Object.assign(phone, { archive: fakeLibrary().asArchive, posts: true, watches: false });
  const { container } = render(<VideoButtonsScreen />);
  expect([container.textContent, phone.model]).toEqual(['to /settings/videos', null]);
});

it('has the buttons beside a video and their speeds on a page of their own', () => {
  phone.watches = true;
  render(<VideoButtonsScreen />);
  expect(phone.model?.sections.map(({ key }) => key)).toEqual(['railButtons', 'videoSpeeds']);
});
