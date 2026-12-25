// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import type { Comparison } from '../../../lib/video-compare/comparison';
import type { HostedToCompare } from '../../video-compare/use-compare-hosted';

const { phone } = vi.hoisted(() => ({
  phone: {
    isOn: true,
    known: [] as Comparison[],
    /** Files that are gone from the phone. */
    lost: [] as string[],
    broken: false,
    started: [] as HostedToCompare[],
    opened: [] as unknown[],
    tracked: [] as unknown[],
    changed: () => {},
    account: 1,
  },
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (account: number) => account === phone.account,
}));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (isWanted: boolean) => ({ userId: isWanted ? 'me' : undefined }),
}));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties: unknown) => phone.tracked.push([name, properties]),
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  listComparisons: async () => {
    if (phone.broken) {
      throw new Error('unreadable');
    }
    return phone.known;
  },
  onComparisonsChange: (changed: () => void) => {
    phone.changed = changed;
    return () => {};
  },
  videoUri: ({ file }: { file: string }) => (phone.lost.includes(file) ? null : file),
}));
vi.mock('../../video-compare/open-compare', () => ({ openCompare: (...to: unknown[]) => phone.opened.push(to) }));
vi.mock('../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => phone.isOn }));
vi.mock('../../video-compare/use-compare-hosted', () => {
  const start = (hosted: HostedToCompare) => void phone.started.push(hosted);
  return { useCompareHosted: () => ({ start, isGetting: false, cancel: () => {} }) };
});

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { useCompareVideo } from '../use-compare-video';

const theirs = shownRow(row({ id: 'theirs' }));
const { climb } = theirs;
const other = { kind: 'climber', name: theirs.climber?.displayName ?? null, reel: null, video: 'theirs' } as const;
const pair = (changes: Partial<Comparison> = {}) =>
  comparison({ other, climb: { ...climb, name: climb.name ?? '' }, ...changes });

const openPlayer = () =>
  renderHook(({ video, isActive }: { video: ShownVideo; isActive: boolean }) => useCompareVideo(video, 1, isActive), {
    initialProps: { video: theirs, isActive: true },
  });
const compare = (video: ShownVideo) => renderHook(() => useCompareVideo(video, 1)).result;
async function press(video: ShownVideo) {
  const result = compare(video);
  await act(async () => result.current.start?.());
  expect(result.current.start).not.toBeNull();
}

beforeEach(() => {
  Object.assign(phone, {
    isOn: true,
    known: [],
    lost: [],
    broken: false,
    started: [],
    opened: [],
    tracked: [],
    account: 1,
  });
  phone.changed();
});
afterEach(cleanup);

describe('Compare in the player', () => {
  it('starts with somebody else’s video, by its id and their name', async () => {
    await press(theirs);
    const { seconds, size } = theirs;
    expect(phone.started).toMatchObject([{ id: 'theirs', seconds, ...size, other }]);
    expect(phone.started[0]?.climb).toMatchObject({ uuid: climb.uuid, angle: climb.angle });
  });

  it('opens the pair they made of it before, as they left it', async () => {
    phone.known = [
      pair({ id: 'other-climb', climb: { ...comparison().climb, uuid: 'another' } }),
      pair({ id: 'other-video', other: { ...other, video: 'another' } }),
      pair({ id: 'saved' }),
    ];
    await press(theirs);
    expect([phone.opened, phone.started]).toEqual([[['saved', false]], []]);
    expect(phone.tracked).toMatchObject([['Compare Opened', { surface: 'reel', source: 'saved' }]]);
  });

  it('starts over when a file of that pair is gone, or the pairs can not be read', async () => {
    phone.known = [pair()];
    phone.lost = ['theirs.mp4'];
    await press(theirs);
    phone.broken = true;
    phone.changed();
    await press(theirs);
    expect([phone.opened, phone.started.length]).toEqual([[], 2]);
  });

  it.each<[string, (player: ReturnType<typeof openPlayer>) => void]>([
    ['closed the player', ({ unmount }) => unmount()],
    ['went on to the next video', ({ rerender }) => rerender({ video: { ...theirs, id: 'next' }, isActive: true })],
    ['swiped away from it', ({ rerender }) => rerender({ video: theirs, isActive: false })],
    ['signed out', () => (phone.account = 2)],
  ])('opens nothing for somebody who %s while the pairs were read', async (_, leaves) => {
    for (const known of [[pair()], []]) {
      Object.assign(phone, { known, account: 1 });
      phone.changed();
      const player = openPlayer();
      await act(async () => {
        player.result.current.start?.();
        leaves(player);
      });
    }
    expect([phone.opened, phone.started]).toEqual([[], []]);
  });

  it('puts a video of their own beside another try, whatever pairs there are', async () => {
    phone.known = [pair({ other: { kind: 'try' } })];
    await press({ ...theirs, isMine: true });
    expect(phone.started).toMatchObject([{ other: { kind: 'try' } }]);
  });

  it('is not on offer where it can not work', () => {
    const missing: Partial<ShownVideo>[] = [
      { stage: { kind: 'almost-live' } },
      { seconds: null },
      { size: null },
      { climb: { ...climb, name: null } },
    ];
    for (const changes of missing) {
      expect(compare({ ...theirs, ...changes }).current.start).toBeNull();
    }
    phone.isOn = false;
    expect(compare(theirs).current.start).toBeNull();
  });
});
