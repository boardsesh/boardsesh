import { expect, it, vi } from 'vitest';
import type { VideoTick } from '../../../../db/queries/video-ticks-local';
import { loadMatchInputs, type MatchInputReaders, type MatchRead } from '../../match-inputs';

const filmed = Date.parse('2026-06-01T18:00:00Z');
const nameless: VideoTick = {
  uuid: 'tick',
  climbedAt: new Date(filmed).toISOString(),
  climbUuid: 'tall',
  climbName: null,
  boardType: 'kilter',
  layoutId: null,
  angle: 40,
  isMirror: false,
  sessionId: 'evening',
  status: 'send',
};
const named = [{ uuid: 'tick', boardType: 'kilter', climbUuid: 'tall', climbName: 'Named', layoutId: 8 }] as Awaited<
  ReturnType<MatchInputReaders['readSessionLogNames']>
>;
const readers = (over: Partial<MatchInputReaders> = {}): MatchInputReaders => ({
  userId: 'owner',
  isCurrent: () => true,
  offline: false,
  filmedAt: [filmed],
  readLocalTicks: async () => [nameless],
  readFeedPages: async () => [{ userAscentsFeed: { hasMore: false, items: [] } }],
  readFiledOutcomes: async () => new Map(),
  readSessionLogNames: async () => named,
  readDisplays: () => [],
  ...over,
});
const failing = () => Promise.reject(new Error('no'));

it.each<[MatchRead, Partial<MatchInputReaders>]>([
  ['logbook', { readLocalTicks: failing }],
  ['feed', { readFeedPages: failing }],
  ['filed', { readFiledOutcomes: failing }],
  ['names', { readSessionLogNames: failing }],
  ['displays', { readDisplays: failing }],
])('says that the %s could not be read, which is not the same as empty', async (part, over) => {
  expect((await loadMatchInputs(readers(over)))?.failed).toEqual([part]);
  expect((await loadMatchInputs(readers()))?.failed).toEqual([]);
});

it('goes by the names that arrived earlier when there is no signal, and asks for none', async () => {
  const readSessionLogNames = vi.fn(async () => named);
  const offline = readers({ offline: true, readSessionLogNames, readKnownLogNames: () => named });
  const inputs = await loadMatchInputs(offline);
  expect(inputs?.ticks).toMatchObject([{ climbName: 'Named', layoutId: 8 }]);
  expect(inputs?.failed).toEqual([]);
  expect(readSessionLogNames).not.toHaveBeenCalled();
});
