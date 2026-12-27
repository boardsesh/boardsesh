import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../use-archive';
import type { Clip } from '../types';

const { phone } = vi.hoisted(() => ({ phone: { archive: null as Archive | null } }));
vi.mock('../use-archive', () => ({ currentArchive: () => phone.archive }));

import { notifyArchive } from '../changes';
import { createLogClips } from '../log-clips';
import { fixture, testCatalog } from './fixtures';

/** An archive over a real catalog, that counts how often it is read. */
async function library(clips: readonly Partial<Clip>[]) {
  const { catalog, db } = await testCatalog();
  const add = async (changes: Partial<Clip>) => {
    const clip = fixture(changes);
    await catalog.stage(clip);
    await catalog.setState(clip.id, 'ready');
  };
  for (const clip of clips) {
    await add(clip);
  }
  const reads = vi.fn();
  const run = async <Result>(task: () => Promise<Result>) => {
    reads();
    return task();
  };
  return { archive: { catalog, run } as unknown as Archive, add, reads, db };
}
const settled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const ids = (clips: readonly { id: string }[]) => clips.map(({ id }) => id);

/** Each test lets go of its rows, or the next one would be read for them too. */
let stops: (() => void)[] = [];
const rowOn = (clips: ReturnType<typeof createLogClips>, listener = vi.fn()) => {
  const stop = clips.subscribe(listener);
  stops.push(stop);
  return stop;
};

beforeEach(() => {
  phone.archive = null;
});
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
});

describe('the saved attempts of every log', () => {
  it('come out of one read for all rows, the newest first', async () => {
    const { archive, reads } = await library([
      { id: '00000000-0000-4000-8000-000000000001', tickUuid: 'log-1', recordedAt: 1 },
      { id: '00000000-0000-4000-8000-000000000002', tickUuid: 'log-1', recordedAt: 2 },
      { id: '00000000-0000-4000-8000-000000000003', tickUuid: 'log-2', recordedAt: 3 },
      // It came in last, and nobody knows when it was filmed.
      {
        id: '00000000-0000-4000-8000-000000000006',
        tickUuid: 'log-1',
        recordedAt: 9,
        undated: { sessionId: null },
      },
      { id: '00000000-0000-4000-8000-000000000004', tickUuid: null },
      { id: '00000000-0000-4000-8000-000000000005', tickUuid: null, postId: 'send' },
    ]);
    phone.archive = archive;
    const clips = createLogClips();
    const rows = Array.from({ length: 30 }, () => vi.fn());
    rows.forEach((listener) => rowOn(clips, listener));
    expect(clips.of('log-1')).toEqual([]);
    expect(clips.postIds()).toBeNull();
    await settled();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(rows.every((listener) => listener.mock.calls.length === 1)).toBe(true);
    expect(ids(clips.of('log-1')).map((id) => id.at(-1))).toEqual(['2', '1', '6']);
    expect(clips.of('log-2')).toHaveLength(1);
    expect(clips.of('log-3')).toEqual([]);
    expect([...(clips.postIds() ?? [])]).toEqual(['send']);
  });

  it('are read once more after a change, and a log that did not change keeps its list', async () => {
    const { archive, add, reads } = await library([{ tickUuid: 'log-1' }]);
    phone.archive = archive;
    const clips = createLogClips();
    rowOn(clips);
    await settled();
    const before = clips.of('log-1');
    await add({ tickUuid: 'log-2' });
    notifyArchive();
    await settled();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(clips.of('log-1')).toBe(before);
    expect(clips.of('log-2')).toHaveLength(1);
  });

  it('catch up with a change that lands in the middle of a read', async () => {
    const { archive, add } = await library([{ tickUuid: 'log-1' }]);
    phone.archive = archive;
    const clips = createLogClips();
    rowOn(clips);
    await add({ tickUuid: 'log-2' });
    notifyArchive();
    notifyArchive();
    await settled();
    await settled();
    expect(clips.of('log-2')).toHaveLength(1);
  });

  it('are not read while no row wants them, or without a library', async () => {
    const { archive, reads } = await library([{ tickUuid: 'log-1' }]);
    const clips = createLogClips();
    const stop = rowOn(clips);
    await settled();
    expect(clips.postIds()).toBeNull();
    stop();
    phone.archive = archive;
    notifyArchive();
    await settled();
    expect(reads).not.toHaveBeenCalled();
  });

  it('are never those of the account that just left', async () => {
    const mine = await library([{ tickUuid: 'log-1', postId: 'send' }]);
    phone.archive = mine.archive;
    const clips = createLogClips();
    rowOn(clips);
    await settled();
    expect(clips.of('log-1')).toHaveLength(1);
    phone.archive = (await library([])).archive;
    // Before anything was read again.
    expect([clips.of('log-1'), clips.postIds()]).toEqual([[], null]);
  });

  it('go on without one that can not be read', async () => {
    const { archive, db } = await library([{ tickUuid: 'log-1' }, { tickUuid: 'log-2' }]);
    db.prepare("UPDATE clips SET payload=json_set(payload,'$.width',-1) WHERE tick='log-1'").run();
    phone.archive = archive;
    const clips = createLogClips();
    rowOn(clips);
    await settled();
    expect([clips.of('log-1').length, clips.of('log-2').length]).toEqual([0, 1]);
  });
});
