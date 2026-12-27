// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../../lib/video-compare/comparison';
import type { MoreFormModel } from '../../../MoreForm.types';
import type { SavedComparison } from '../../../video-compare/use-comparisons';
import type { NoticesState } from '../notices-section';

const { phone } = vi.hoisted(() => ({
  phone: {
    on: true as boolean | undefined,
    model: null as MoreFormModel | null,
    saved: null as SavedComparison[] | null,
    shown: true,
    posts: false,
    watches: false,
    asking: false,
    notices: null as NoticesState | null,
    sure: true,
    broken: false,
    deleted: [] as string[],
    cleanups: 0,
    pushed: [] as unknown[],
    toasts: [] as string[],
    tracked: [] as unknown[],
  },
}));
vi.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => <p>to {href}</p>,
  router: { push: (to: unknown) => phone.pushed.push(to) },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key),
  }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V5' }) }));
vi.mock('../../../attempts/use-find-videos', () => ({ useFindVideos: () => ({ count: 0 }) }));
vi.mock('../../../../../modules/video-intake/src/library', () => ({ videoLibrary: null }));
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties: unknown) => phone.tracked.push([name, properties]),
}));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => {}, hapticSelection: () => {} }));
vi.mock('../../../../lib/settings-analytics', () => ({ withSettingTracking: (model: MoreFormModel) => model }));
vi.mock('../../../../lib/video-compare/comparison-store', () => ({
  KEPT_WITH_VIDEOS: 5,
  comparedVideosSize: (comparisons: Comparison[]) => comparisons.length * 80_000_000,
  deleteComparison: async ({ id }: Comparison) => {
    if (phone.broken) {
      throw new Error('locked');
    }
    phone.deleted.push(id);
  },
  dropOldVideos: async () => {
    phone.cleanups += 1;
  },
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => async () => phone.sure }));
vi.mock('../../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (message: string) => phone.toasts.push(message) }),
}));
vi.mock('../../../../settings', () => ({
  useSetting: () => [
    phone.shown,
    (shown: boolean) => {
      phone.shown = shown;
    },
  ],
}));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    phone.model = model;
    return null;
  },
}));
vi.mock('../use-video-notices', () => ({
  useVideoNotices: (isEnabled: boolean) => (isEnabled ? phone.notices : null),
}));
vi.mock('../use-album', () => ({ useAlbum: () => null }));
vi.mock('../use-watching', () => ({ useWatching: () => ({ kind: 'loading' }) }));
vi.mock('../use-speed-settings', () => ({ useSpeedSettings: () => ({ key: 'videoSpeeds', rows: [] }) }));
vi.mock('../use-rail-settings', () => ({ useRailSettings: () => ({ key: 'railButtons', rows: [] }) }));
vi.mock('../use-editor-settings', () => ({ useEditorSettings: () => [{ key: 'firstSticker', rows: [] }] }));
vi.mock('../../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.on }));
vi.mock('../../../video-compare/use-comparisons', () => ({ useComparisons: () => phone.saved }));
vi.mock('../../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.posts, canWatch: phone.watches, isAsking: phone.asking }),
}));

import { comparison } from '../../../../lib/video-compare/__tests__/comparison-fixture';
import { formatStorageSize } from '../../../../lib/format-storage-size';
import { VideosSettingsScreen } from '../VideosSettingsScreen';

/** A row, by its key, of the kind the test expects. */
function row<Kind extends 'nav' | 'button' | 'toggle' | 'value' | 'info'>(kind: Kind, key: string) {
  const found = phone.model?.sections.flatMap(({ rows }) => rows).find((each) => each.key === key);
  if (found?.kind !== kind) {
    throw new Error(`no ${kind} row ${key}`);
  }
  return found as Extract<typeof found, { kind: Kind }>;
}
const sections = () => phone.model?.sections.map(({ key }) => key);

beforeEach(() => {
  Object.assign(phone, {
    on: true,
    model: null,
    saved: [
      { comparison: comparison(), playable: true },
      { comparison: comparison({ id: 'old', other: { kind: 'try' }, moves: [] }), playable: false },
    ],
    shown: true,
    posts: false,
    watches: false,
    asking: false,
    notices: null,
    sure: true,
    broken: false,
    deleted: [],
    cleanups: 0,
    pushed: [],
    toasts: [],
    tracked: [],
  });
});
afterEach(cleanup);

describe('Settings › Videos', () => {
  it('sends a link back to Settings when this climber can do nothing with videos, once that is known', () => {
    phone.on = undefined;
    const { container, rerender } = render(<VideosSettingsScreen />);
    expect([container.textContent, phone.model]).toEqual(['', null]);
    Object.assign(phone, { on: false, asking: true });
    rerender(<VideosSettingsScreen />);
    expect([container.textContent, phone.model]).toEqual(['', null]);
    phone.asking = false;
    rerender(<VideosSettingsScreen />);
    expect([container.textContent, phone.model]).toEqual(['to /settings', null]);
  });

  it('lists every pair on this phone, and what room they take', () => {
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['offer', 'pairs', 'room']);
    expect(row('nav', 'one')).toMatchObject({
      label: 'Proud Mary',
      subtitle: 'V5 · video:compare.angle 40 · @samclimbs · video:lineUp.onMoves 1',
    });
    expect(row('nav', 'old').subtitle).toBe('V5 · video:compare.angle 40 · video:settings.gone');
    expect(row('value', 'size').value).toBe(formatStorageSize(160_000_000));
  });

  it('lists a long history a page at a time, and still counts and deletes all of it', async () => {
    phone.saved = Array.from({ length: 45 }, (_, at) => ({
      comparison: comparison({ id: `pair-${at}` }),
      playable: at < 5,
    }));
    render(<VideosSettingsScreen />);
    const keys = () => phone.model?.sections.find(({ key }) => key === 'pairs')?.rows.map(({ key }) => key);
    const upTo = (count: number) => Array.from({ length: count }, (_, at) => `pair-${at}`);
    expect(keys()).toEqual([...upTo(20), 'showMore']);
    expect(row('value', 'size').value).toBe(formatStorageSize(45 * 80_000_000));
    act(() => row('button', 'showMore').onPress());
    expect(keys()).toEqual([...upTo(40), 'showMore']);
    act(() => row('button', 'showMore').onPress());
    expect(keys()).toEqual(upTo(45));
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.deleted).toHaveLength(45);
  });

  it('names everything its switch hides in the Logbook', () => {
    const { rerender } = render(<VideosSettingsScreen />);
    expect(row('toggle', 'logbookCompareOfferShown').label).toBe('video:settings.offer');
    phone.posts = true;
    rerender(<VideosSettingsScreen />);
    expect(row('toggle', 'logbookCompareOfferShown').label).toBe('video:settings.offerVideos');
  });

  it('has the editor’s settings only for someone who can add a video', () => {
    phone.posts = true;
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['offer', 'firstSticker', 'pairs', 'room']);
  });

  it('has only the switch for Add video for someone who can not compare', () => {
    Object.assign(phone, { on: false, posts: true });
    render(<VideosSettingsScreen />);
    expect(phone.model?.sections).toMatchObject([
      { key: 'offer', footer: 'video:settings.offerAddVideoFooter', rows: [{ label: 'video:settings.offerAddVideo' }] },
      { key: 'firstSticker' },
    ]);
    act(() => row('toggle', 'logbookCompareOfferShown').onValueChange(false));
    expect(phone.shown).toBe(false);
  });

  it('has what they watched first, and the buttons beside a video, also for someone who can only watch', () => {
    phone.watches = true;
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['watching', 'railButtons', 'videoSpeeds', 'offer', 'pairs', 'room']);
    cleanup();
    phone.on = false;
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['watching', 'railButtons', 'videoSpeeds']);
  });

  it('has the switches for notices after that, once the server has said how they are', () => {
    phone.watches = true;
    const { rerender } = render(<VideosSettingsScreen />);
    expect(sections()).not.toContain('videoNotices');
    const saved = { likes: true, comments: true, commentPushes: true };
    const nothing = () => {};
    phone.notices = {
      saved,
      picked: {},
      isOffline: false,
      phone: 'on',
      onChange: nothing,
      onAllow: nothing,
      onOpenSettings: nothing,
    };
    rerender(<VideosSettingsScreen />);
    expect(sections()).toEqual(['watching', 'videoNotices', 'railButtons', 'videoSpeeds', 'offer', 'pairs', 'room']);
    cleanup();
    // Somebody who can only compare hears nothing about videos.
    phone.watches = false;
    render(<VideosSettingsScreen />);
    expect(sections()).not.toContain('videoNotices');
  });

  it('does not pass a reel off as your own try when nobody knows who posted it', () => {
    phone.saved = [
      { comparison: comparison({ other: { kind: 'climber', name: null, reel: 'https://x' } }), playable: true },
    ];
    render(<VideosSettingsScreen />);
    expect(row('nav', 'one').subtitle).toContain(' · video:compare.otherClimber · ');
  });

  it('opens a pair, and counts that only when its videos are there', () => {
    render(<VideosSettingsScreen />);
    row('nav', 'one').onPress();
    row('nav', 'old').onPress();
    expect(phone.pushed).toEqual([
      { pathname: '/compare', params: { id: 'one' } },
      { pathname: '/compare', params: { id: 'old' } },
    ]);
    expect(phone.tracked).toEqual([
      ['Compare Opened', { surface: 'settings', source: 'saved', against: 'climber', mode: 'split', moves: 1 }],
    ]);
  });

  it('turns the Logbook row off', () => {
    render(<VideosSettingsScreen />);
    const toggle = row('toggle', 'logbookCompareOfferShown');
    expect(toggle.value).toBe(true);
    act(() => toggle.onValueChange(false));
    expect(phone.shown).toBe(false);
  });

  it('says so when there is nothing yet, and nothing at all while it is still reading', () => {
    phone.saved = null;
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['offer']);
    cleanup();
    phone.saved = [];
    render(<VideosSettingsScreen />);
    expect(sections()).toEqual(['offer', 'pairs']);
    expect(row('info', 'none').label).toBe('video:settings.none');
  });

  it('deletes everything, once the climber is sure', async () => {
    phone.sure = false;
    render(<VideosSettingsScreen />);
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.deleted).toEqual([]);
    phone.sure = true;
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.deleted).toEqual(['one', 'old']);
    expect(phone.cleanups).toBe(1);
    expect(row('button', 'deleteAll').loading).toBe(false);
  });

  it('says so when it could not', async () => {
    phone.broken = true;
    render(<VideosSettingsScreen />);
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.toasts).toEqual(['video:compare.deleteFailed']);
    expect(row('button', 'deleteAll').loading).toBe(false);
  });
});
