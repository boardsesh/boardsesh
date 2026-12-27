// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';
import type { Comparison } from '../../../../lib/video-compare/comparison';
import type { MoreFormModel } from '../../../MoreForm.types';
import type { SavedComparison } from '../../../video-compare/use-comparisons';

const { phone } = vi.hoisted(() => ({
  phone: {
    compares: true as boolean | undefined,
    model: null as MoreFormModel | null,
    isMasked: false,
    archive: null as Archive | null,
    revision: 0,
    saved: null as SavedComparison[] | null,
    watches: false,
    sure: true,
    broken: false,
    deleted: [] as string[],
    cleanups: 0,
    opened: [] as unknown[],
    sorted: 0,
    toasts: [] as string[],
  },
}));
vi.mock('expo-router', () => ({ Redirect: ({ href }: { href: string }) => <p>to {href}</p> }));
vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: ReactNode }) => {
    phone.isMasked = true;
    return children;
  },
}));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../../lib/attempts/use-archive', () => ({
  useArchive: () => phone.archive,
  useArchiveRevision: () => phone.revision,
}));
vi.mock('../../../attempts/open-attempts', () => ({
  openAttempts: (project: unknown, owner: string) => phone.opened.push([project, owner]),
}));
vi.mock('../../../your-videos/open-sorting', () => ({ openSorting: () => void (phone.sorted += 1) }));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => {} }));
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
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    phone.model = model;
    return null;
  },
}));
vi.mock('../../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.compares }));
vi.mock('../../../video-compare/use-comparisons', () => ({
  useComparisons: (owner: string | undefined) => (owner ? phone.saved : null),
}));
vi.mock('../../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: false, canWatch: phone.watches, isAsking: false }),
}));

import { comparison } from '../../../../lib/video-compare/__tests__/comparison-fixture';
import { VideoStorageScreen } from '../VideoStorageScreen';
import { fakeLibrary, stored } from './fake-library';

function row<Kind extends 'nav' | 'button' | 'value' | 'info'>(kind: Kind, key: string) {
  const found = phone.model?.sections.flatMap(({ rows }) => rows).find((each) => each.key === key);
  if (found?.kind !== kind) {
    throw new Error(`no ${kind} row ${key}`);
  }
  return found as Extract<typeof found, { kind: Kind }>;
}
const sections = () => phone.model?.sections.map(({ key }) => key);
const climbs = () => phone.model?.sections.find(({ key }) => key === 'climbs')?.rows.map(({ key }) => key);
async function open(library: ReturnType<typeof fakeLibrary> | null) {
  phone.archive = library?.asArchive ?? null;
  const page = render(<VideoStorageScreen />);
  await act(async () => {});
  return page;
}

beforeEach(() => {
  Object.assign(phone, {
    compares: true,
    model: null,
    isMasked: false,
    archive: null,
    revision: 0,
    saved: [],
    watches: false,
    sure: true,
    broken: false,
    deleted: [],
    cleanups: 0,
    opened: [],
    sorted: 0,
    toasts: [],
  });
});
afterEach(cleanup);

describe('Settings › Videos › Storage', () => {
  it('sends a link back when nothing of theirs can take up room here, once that is known', async () => {
    phone.compares = undefined;
    const { container, rerender } = await open(null);
    expect([container.textContent, phone.model]).toEqual(['', null]);
    Object.assign(phone, { compares: false, watches: true });
    rerender(<VideoStorageScreen />);
    expect([container.textContent, phone.model]).toEqual(['to /settings/videos', null]);
  });

  it('lists the climbs that take up room, biggest first, and adds everything up', async () => {
    const library = fakeLibrary(
      [
        stored({ climbUuid: 'small', localBytes: 5_000_000, count: 1 }),
        stored({ climbUuid: 'linked', localBytes: 0 }),
        stored({ climbUuid: 'cloud', climbName: '', localBytes: 0, cloudBytes: 90_000_000 }),
        stored({ climbUuid: 'big', localBytes: 900_000_000, cloudBytes: 300_000_000, count: 12 }),
      ],
      { count: 2, bytes: 15_000_000 },
    );
    phone.saved = [{ comparison: comparison(), playable: true }];
    await open(library);
    expect(climbs()).toEqual(['kilter:big', 'kilter:small', 'kilter:cloud']);
    expect(row('value', 'onPhone').value).toBe('1.0 GB');
    expect(row('value', 'provider')).toMatchObject({ label: 'In your folder', value: '390 MB' });
    expect(row('nav', 'kilter:big')).toMatchObject({
      label: 'Proud Mary',
      value: '900 MB',
      subtitle: '12 videos · 300 MB in your folder',
    });
    expect(row('nav', 'kilter:small')).toMatchObject({ value: '5 MB', subtitle: '1 video' });
    expect(row('nav', 'kilter:cloud')).toMatchObject({ label: 'Unknown Climb', value: undefined });
    expect(row('nav', 'toSort')).toMatchObject({ label: '2 videos to sort', value: '15 MB' });
    row('nav', 'toSort').onPress();
    expect(phone.sorted).toBe(1);
    expect(phone.isMasked).toBe(true);
  });

  it('opens Your videos for a climb once, on all of its logs', async () => {
    await open(fakeLibrary([stored(), stored({ climbUuid: 'gone' })]));
    await act(async () => {
      row('nav', 'kilter:abc').onPress();
      row('nav', 'kilter:abc').onPress();
    });
    expect(phone.opened).toEqual([
      [expect.objectContaining({ climbUuid: 'abc', tickUuid: null, sessionId: null }), 'me'],
    ]);
    await act(async () => row('nav', 'kilter:gone').onPress());
    expect(phone.opened).toHaveLength(1);
  });

  it('builds hundreds of climbs a page at a time', async () => {
    await open(
      fakeLibrary(Array.from({ length: 45 }, (_, at) => stored({ climbUuid: `${at}`, localBytes: (100 - at) * 1e6 }))),
    );
    const upTo = (count: number) => Array.from({ length: count }, (_, at) => `kilter:${at}`);
    expect(climbs()).toEqual([...upTo(20), 'showMore']);
    act(() => row('button', 'showMore').onPress());
    expect(climbs()).toEqual([...upTo(40), 'showMore']);
    act(() => row('button', 'showMore').onPress());
    expect(climbs()).toEqual(upTo(45));
  });

  it('says so when nothing takes up space', async () => {
    await open(fakeLibrary([stored({ localBytes: 0 })]));
    expect(sections()).toEqual(['total', 'climbs']);
    expect(row('value', 'onPhone').value).toBe('0 MB');
    expect(row('info', 'nothing').label).toBe('Nothing takes up space yet');
  });

  it('can try again when it could not read them, with the rest of the page still there', async () => {
    const library = fakeLibrary();
    library.now.isLocked = true;
    phone.saved = [{ comparison: comparison(), playable: true }];
    await open(library);
    expect(sections()).toEqual(['total', 'compared']);
    expect(row('value', 'onPhone')).toMatchObject({ value: undefined, subtitle: 'This didn’t load.', busy: false });
    library.now.isLocked = false;
    await act(async () => row('button', 'retry').onPress());
    expect(climbs()).toEqual(['kilter:abc']);
    expect(library.now.reads).toBe(2);
  });

  it('reads again after a change to the library, without going back to nothing', async () => {
    const library = fakeLibrary();
    const { rerender } = await open(library);
    library.now.projects = [stored({ localBytes: 10_000_000 })];
    phone.revision = 1;
    rerender(<VideoStorageScreen />);
    expect(row('value', 'onPhone')).toMatchObject({ value: '80 MB', busy: false });
    await act(async () => {});
    expect(row('value', 'onPhone').value).toBe('10 MB');
  });

  it('has personal storage under the climbs, with what it holds as soon as it is on', async () => {
    const library = fakeLibrary();
    library.archive.sync = { status: 'failed', enabled: true };
    await open(library);
    expect(sections()).toEqual(['total', 'climbs', 'personal']);
    expect(row('value', 'provider').value).toBe('0 MB');
    expect(row('info', 'status').body).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
  });
});

describe('the comparisons on the Storage page', () => {
  const two = () => [
    { comparison: comparison(), playable: true },
    { comparison: comparison({ id: 'old' }), playable: false },
  ];

  it('are one size and one button, and nothing without any', async () => {
    await open(null);
    expect(sections()).toEqual(['total']);
    cleanup();
    phone.saved = two();
    await open(null);
    expect(sections()).toEqual(['total', 'compared']);
    expect([row('value', 'onPhone').value, row('value', 'comparedSize').value]).toEqual(['160 MB', '160 MB']);
  });

  it('all go, once the climber is sure', async () => {
    phone.saved = two();
    phone.sure = false;
    await open(null);
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.deleted).toEqual([]);
    phone.sure = true;
    await act(async () => row('button', 'deleteAll').onPress());
    expect([phone.deleted, phone.cleanups]).toEqual([['one', 'old'], 1]);
    expect(row('button', 'deleteAll').loading).toBe(false);
  });

  it('says so when they could not be deleted', async () => {
    Object.assign(phone, { saved: two(), broken: true });
    await open(null);
    await act(async () => row('button', 'deleteAll').onPress());
    expect(phone.toasts).toEqual(['That didn’t delete. Try again.']);
    expect(row('button', 'deleteAll').loading).toBe(false);
  });
});
