// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison } from '../../../lib/video-compare/comparison';

const { phone } = vi.hoisted(() => ({
  phone: {
    saved: [] as Comparison[],
    missing: [] as string[],
    reads: 0,
    broken: false,
    listeners: new Set<() => void>(),
  },
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  listComparisons: async (owner: string) => {
    phone.reads += 1;
    if (phone.broken) {
      throw new Error('locked');
    }
    return phone.saved.filter((each) => each.owner === owner);
  },
  onComparisonsChange: (listener: () => void) => {
    phone.listeners.add(listener);
    return () => phone.listeners.delete(listener);
  },
  videoUri: ({ file }: { file: string }) => (phone.missing.includes(file) ? null : file),
}));

const { library } = vi.hoisted(() => ({ library: { now: null as unknown } }));
vi.mock('../../../lib/attempts/use-archive', () => ({ currentArchive: () => library.now }));

import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import { useComparisons } from '../use-comparisons';

const changed = () =>
  act(async () => {
    [...phone.listeners].forEach((listener) => listener());
  });
async function read(owner: string | undefined) {
  const hook = renderHook(({ who }: { who: string | undefined }) => useComparisons(who), {
    initialProps: { who: owner },
  });
  const atFirst = hook.result.current;
  await act(async () => {});
  return { ...hook, atFirst };
}

beforeEach(async () => {
  library.now = null;
  Object.assign(phone, { saved: [comparison()], missing: [], reads: 0, broken: false });
  await changed();
});
afterEach(cleanup);

describe('useComparisons', () => {
  it('says which ones still have both videos', async () => {
    phone.saved = [comparison(), comparison({ id: 'gone', videos: { ...comparison().videos, b: lost() } })];
    phone.missing = ['lost.mp4'];
    const { result, atFirst } = await read('me');
    expect(atFirst).toBeNull();
    expect(result.current?.map(({ comparison: { id }, playable }) => [id, playable])).toEqual([
      ['one', true],
      ['gone', false],
    ]);
  });

  it('knows which videos in their own photos can be opened, and asks only about those', async () => {
    const { a, b } = comparison().videos;
    const from = (id: string) => ({ ...a, file: '', attempt: { id, startMs: 0 } });
    phone.saved = [
      comparison({ videos: { a: from('ours'), b: from('here') } }),
      comparison({ id: 'gone', videos: { a: from('far'), b } }),
    ];
    const within = vi.fn(async () => new Set(['here']));
    library.now = { owner: 'me', uri: (id: string) => (id === 'ours' ? 'ours.mp4' : null), links: { within } };
    const { result } = await read('me');
    expect(within).toHaveBeenCalledExactlyOnceWith(['here', 'far']);
    expect(result.current?.map(({ playable }) => playable)).toEqual([true, false]);
  });

  it('reads the phone once for every climb on screen, and again after a change', async () => {
    const { result } = await read('me');
    await read('me');
    expect(phone.reads).toBe(1);
    phone.saved = [];
    await changed();
    expect(phone.reads).toBe(2);
    expect(result.current).toEqual([]);
  });

  it("never shows one climber's comparisons to the next", async () => {
    const { result, rerender } = await read('me');
    expect(result.current).toHaveLength(1);
    rerender({ who: 'someone-else' });
    expect(result.current).toBeNull();
    await act(async () => {});
    expect(result.current).toEqual([]);
    rerender({ who: undefined });
    expect(result.current).toBeNull();
  });

  it('shows none when the phone can not be read, and tries again later', async () => {
    phone.broken = true;
    const { result } = await read('me');
    expect(result.current).toEqual([]);
    phone.broken = false;
    const { result: later } = await read('me');
    expect(later.current).toHaveLength(1);
  });
});

function lost() {
  return { ...comparison().videos.b, file: 'lost.mp4' };
}
