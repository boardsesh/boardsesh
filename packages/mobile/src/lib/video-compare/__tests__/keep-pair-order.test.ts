import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comparison, ComparedWith } from '../comparison';
import type { PickedVideo } from '../new-comparison';

const { phone } = vi.hoisted(() => ({
  phone: { filmed: {} as Record<string, number>, kept: [] as { a: string; b: string }[] },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('../../clock', () => ({ nowMs: () => 5000 }));
vi.mock('../../share-video/filmed-at', () => ({ filmedAt: async (uri: string) => phone.filmed[uri] ?? null }));
vi.mock('../comparison-store', () => ({
  addComparison: async (_comparison: Comparison, uris: { a: string; b: string }) => {
    phone.kept.push(uris);
    return true;
  },
  dropOldVideos: async () => {},
  listComparisons: async () => [],
}));

import { keepPair } from '../keep-pair';
import { comparison } from './comparison-fixture';

const video = (uri: string, more: Partial<PickedVideo> = {}): PickedVideo => ({
  uri,
  seconds: 12,
  width: 1080,
  height: 1920,
  bytes: uri.length + 1,
  ...more,
});
const keep = async (picked: [PickedVideo, PickedVideo], other: ComparedWith = { kind: 'try' }) => {
  const { climb, owner } = comparison();
  return keepPair({ owner, climb, picked, other, stillWanted: () => true });
};

beforeEach(() => {
  phone.filmed = { 'early.mov': 1000, 'late.mov': 2000 };
  phone.kept = [];
});

describe('the order of two tries', () => {
  it.each([
    ['early.mov', 'late.mov'],
    ['late.mov', 'early.mov'],
  ])('puts the one filmed first on side a, picked as %s then %s', async (first, second) => {
    await keep([video(first), video(second)]);
    expect(phone.kept).toEqual([{ a: 'early.mov', b: 'late.mov' }]);
  });

  it('keeps the picked order when a file does not say when it was filmed', async () => {
    await keep([video('late.mov'), video('unknown.mov')]);
    expect(phone.kept).toEqual([{ a: 'late.mov', b: 'unknown.mov' }]);
  });

  it('goes by the library for its videos, and by the trim for two cuts of one recording', async () => {
    const cut = (startMs: number, filmedMs: number) => video('', { filmedMs, attempt: { id: 'one', startMs } });
    const kept = await keep([cut(30_000, 1000), cut(2_000, 1000)]);
    expect(kept?.comparison.videos.a.attempt?.startMs).toBe(2_000);
  });

  it("leaves the climber's own video on side a beside somebody else's", async () => {
    await keep([video('late.mov'), video('early.mov')], { kind: 'climber', name: 'Sam', reel: null });
    expect(phone.kept).toEqual([{ a: 'late.mov', b: 'early.mov' }]);
  });
});
