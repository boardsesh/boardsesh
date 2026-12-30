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
    /** Every page that was drawn, to see what it does while things come in. */
    drawn: [] as MoreFormModel[],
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
    phone.drawn.push(model);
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

import { notifyArchive } from '../../../../lib/attempts/changes';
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
    drawn: [],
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
    expect(row('nav', 'toSort')).toMatchObject({ label: '2 videos need a look', value: '15 MB' });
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
    library.archive.sync = { status: 'current', enabled: true };
    await open(library);
    expect(sections()).toEqual(['total', 'climbs', 'personal']);
    expect(row('value', 'provider').value).toBe('0 MB');
    expect(row('info', 'status').body).toBe('Up to date with your provider.');
    expect(phone.model?.sections.at(-1)?.rows.map(({ key }) => key)).toEqual(['status', 'retry', 'disconnect']);
  });

  it('says how much of it can go from this phone, over all climbs', async () => {
    const library = fakeLibrary([
      stored({ reclaimable: 30_000_000 }),
      stored({ climbUuid: 'two', reclaimable: 45_000_000 }),
      stored({ climbUuid: 'three' }),
    ]);
    library.archive.sync = { status: 'current', enabled: true };
    await open(library);
    expect(row('value', 'reclaimable')).toMatchObject({ label: 'Device space you can free', value: '75 MB' });
  });

  it('has personal storage above the climbs when something is wrong with it, and leaves it there', async () => {
    const library = fakeLibrary();
    library.archive.sync = { status: 'permission', enabled: true };
    await open(library);
    expect(row('info', 'status').body).toBe('Access lost. Reconnect the same storage to restore your videos.');
    const order = ['total', 'personal', 'climbs'];
    expect(sections()).toEqual(order);
    for (const status of ['active', 'permission', 'current']) {
      library.archive.sync.status = status;
      act(notifyArchive);
      expect(sections()).toEqual(order);
    }
    expect(row('info', 'status').body).toBe('Up to date with your provider.');
    // While the climbs were still being read it was in the same place.
    expect(new Set(phone.drawn.map((model) => model.sections[1].key))).toEqual(new Set(['personal']));
    cleanup();
    await open(library);
    expect(sections()).toEqual(['total', 'climbs', 'personal']);
  });

  it('does not move it from under a finger when a retry goes wrong', async () => {
    const library = fakeLibrary();
    library.archive.sync = { status: 'current', enabled: true };
    await open(library);
    library.archive.sync.status = 'failed';
    act(notifyArchive);
    expect(row('info', 'status').body).toBe('Sync couldn’t finish. Retry or reconnect your storage.');
    expect(sections()).toEqual(['total', 'climbs', 'personal']);
  });

  it('shows nothing of the account before it to whoever signs in on the open page', async () => {
    const mine = fakeLibrary([stored({ climbName: 'My Project', localBytes: 700_000_000 })], { count: 1, bytes: 1e6 });
    mine.archive.sync = { status: 'permission', enabled: true };
    const { rerender } = await open(mine);
    expect(row('nav', 'kilter:abc').label).toBe('My Project');
    const theirs = fakeLibrary([stored({ climbUuid: 'xyz', climbName: 'Their Project' })], undefined, 'them');
    theirs.archive.sync = { status: 'off', enabled: false };
    mine.now.isCurrent = false;
    phone.archive = theirs.asArchive;
    phone.drawn = [];
    act(() => rerender(<VideoStorageScreen />));
    expect(row('value', 'onPhone')).toMatchObject({ value: undefined, busy: true });
    await act(async () => {});
    expect(sections()).toEqual(['total', 'climbs', 'personal']);
    expect([row('value', 'onPhone').value, climbs()]).toEqual(['80 MB', ['kilter:xyz']]);
    expect(JSON.stringify(phone.drawn)).not.toMatch(/My Project|70[01] MB|1 MB|Access lost/);
  });

  it('does not open a climb for whoever signs in while it was being looked up', async () => {
    const mine = fakeLibrary();
    const { rerender } = await open(mine);
    let answer!: (found: unknown[]) => void;
    mine.archive.list = () => new Promise((resolve) => (answer = resolve as typeof answer));
    act(() => row('nav', 'kilter:abc').onPress());
    const theirs = fakeLibrary([stored({ climbUuid: 'xyz' })], undefined, 'them');
    mine.now.isCurrent = false;
    phone.archive = theirs.asArchive;
    rerender(<VideoStorageScreen />);
    await act(async () => answer([{ id: 'clip', climbUuid: 'abc', tickUuid: null, sessionId: null }]));
    expect(phone.opened).toEqual([]);
    await act(async () => row('nav', 'kilter:xyz').onPress());
    expect(phone.opened).toEqual([[expect.objectContaining({ climbUuid: 'xyz' }), 'them']]);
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
