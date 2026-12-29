import { describe, expect, it, vi } from 'vitest';
import type { BoardPresenceClient } from '@boardsesh/board-presence-react';
import type { VideoTick } from '../../../db/queries/video-ticks-local';
import type { NamedLog } from '../log-names';
import {
  loadMatchInputs,
  loggedSince,
  matchClips,
  mergeTicks,
  type LogFeedPage,
  type MatchInputReaders,
} from '../match-inputs';
import { readWallDisplays, wallRetentionMs, wallSnapshot } from '../match-wall';
import type { ReviewClip } from '../review';
import { backfillWallHistory } from '../wall-backfill';

const now = Date.now();
const hour = 60 * 60_000;
const board = { uuid: 'wall', boardId: 12, boardType: 'kilter', layoutId: 8, angle: 40 };
const led = {
  climbUuid: 'tall',
  seq: 8,
  name: 'Tall Order',
  sentAt: new Date(now - 20_000).toISOString(),
  angle: 40,
  mirrored: true,
};
const clips: ReviewClip[] = Array.from({ length: 10 }, (_, index) => ({
  id: 'recording-' + index,
  filmedMs: now - index * 1000,
  addedAt: now,
  durationMs: 20_000,
  bytes: 5000,
  width: 720,
  height: 1280,
  project: null,
  outcome: null,
}));
const tick = (over: Partial<VideoTick> = {}): VideoTick => ({
  uuid: 'tick',
  climbedAt: new Date(now + 60_000).toISOString(),
  climbUuid: 'tall',
  climbName: 'Tall Order',
  boardType: 'kilter',
  layoutId: 8,
  angle: 40,
  isMirror: true,
  sessionId: 'session',
  status: 'send',
  ...over,
});
const page = (items: VideoTick[], hasMore = false): LogFeedPage => ({ userAscentsFeed: { items, hasMore } });

function readers(over: Partial<MatchInputReaders> = {}): MatchInputReaders {
  return {
    userId: 'owner',
    isCurrent: () => true,
    offline: false,
    filmedAt: clips.map((clip) => clip.filmedMs!),
    readLocalTicks: vi.fn(async () => []),
    readFeedPages: vi.fn(async () => undefined),
    readFiledOutcomes: vi.fn(async () => new Map()),
    readSessionLogNames: vi.fn(async () => []),
    readDisplays: () => [],
    ...over,
  };
}

async function load(over: Partial<MatchInputReaders> = {}, batch: ReviewClip[] = clips) {
  const inputs = await loadMatchInputs(readers(over));
  return { inputs: inputs!, ...matchClips(inputs!, batch) };
}

describe('loading match inputs', () => {
  it('reads each source once, and matches from a wall display', async () => {
    const sources = readers({ readDisplays: () => readWallDisplays(board, [led], now) });
    const inputs = await loadMatchInputs(sources);
    const { matches } = matchClips(inputs!, clips);
    expect(matches.size).toBe(10);
    expect(matches.get(clips[0].id)?.suggested?.project.climbName).toBe('Tall Order');
    expect(sources.readLocalTicks).toHaveBeenCalledTimes(1);
    expect(sources.readFeedPages).toHaveBeenCalledTimes(1);
    expect(sources.readFiledOutcomes).toHaveBeenCalledTimes(1);
  });

  it('keeps a synced board ID on the matching local tick only, outside the filed project', async () => {
    const row = tick({ uuid: 'log', climbedAt: new Date(now).toISOString(), sessionId: null });
    const edited = { ...row, uuid: 'edited', climbUuid: 'new' };
    const { matches } = await load({
      readLocalTicks: async () => [row, edited],
      readFeedPages: async () => [
        page([
          { ...row, boardId: 19 },
          { ...row, uuid: 'edited', boardId: 30 },
        ]),
      ],
    });
    const match = matches.get(clips[0].id)!;
    expect(match.candidates.map(({ boardId }) => boardId)).toEqual([19, undefined]);
    expect(match.dayLogs?.[0].boardId).toBe(19);
    expect(match.candidates[0].project).not.toHaveProperty('boardId');
  });

  it('calls no log the closest or the next when a closer one can be on a page that is not here', async () => {
    const row = (uuid: string, at: number) =>
      tick({ uuid, climbUuid: uuid, climbName: uuid, climbedAt: new Date(at).toISOString(), sessionId: null });
    const first = now - 20 * hour;
    const items = [row('last', now), row('first', first)];
    const filmed = (id: string, filmedMs: number) => ({ ...clips[0], id, filmedMs });
    const batch = [
      filmed('long before', first - 3 * hour),
      filmed('before', first - hour / 2),
      filmed('after', first + 3 * hour),
    ];
    const read = async (hasMore: boolean) => {
      const { matches } = await load(
        { readLocalTicks: async () => null, readFeedPages: async () => [page(items, hasMore)] },
        batch,
      );
      return batch.map(({ id }) => {
        const { next, nearest } = matches.get(id)!;
        return [next?.project.tickUuid, nearest?.project.tickUuid];
      });
    };
    expect(await read(true)).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, 'first'],
    ]);
    expect(await read(false)).toEqual([
      [undefined, 'first'],
      ['first', undefined],
      [undefined, 'first'],
    ]);
  });

  it('asks the server for nothing offline', async () => {
    const sources = readers({ offline: true, readLocalTicks: async () => [tick({ climbName: null })] });
    await loadMatchInputs(sources);
    expect(sources.readFeedPages).not.toHaveBeenCalled();
    expect(sources.readSessionLogNames).not.toHaveBeenCalled();
  });

  it('names a log whose board is not on the phone, by its session', async () => {
    const named: NamedLog = { uuid: 'tick', boardType: 'kilter', climbUuid: 'tall', climbName: 'Named', layoutId: 8 };
    const readSessionLogNames = vi.fn(async () => [named]);
    const { matches } = await load({
      readLocalTicks: async () => [tick({ climbName: null, layoutId: null })],
      readSessionLogNames,
    });
    expect(readSessionLogNames).toHaveBeenCalledWith('session');
    expect(matches.get(clips[0].id)?.suggested?.project.climbName).toBe('Named');
  });

  it('leaves out a log that is being deleted', async () => {
    const { logs } = await load({ readLocalTicks: async () => [tick()], deletedTicks: new Set(['tick']) });
    expect(logs.size).toBe(0);
  });

  it('drops a wall display past its retention', async () => {
    const displays = readWallDisplays(board, [led], now);
    const inputs = await loadMatchInputs(readers({ readDisplays: () => displays }));
    expect(matchClips(inputs!, clips, now + wallRetentionMs).matches.get(clips[0].id)?.suggested).toBeNull();
  });

  it('stops proposing a send for the videos left behind once the send of that log is filed', async () => {
    const readLocalTicks = async () => [tick()];
    const before = await load({ readLocalTicks });
    expect(before.outcomes.get(clips[0].id)?.outcome).toBe('send');
    const after = await load(
      { readLocalTicks, readFiledOutcomes: async () => new Map([['tick', { send: clips[0].filmedMs! }]]) },
      clips.slice(1),
    );
    expect(after.outcomes.get(clips[1].id)?.outcome).toBe('try');
  });

  it.each([0, 15_000])('never selects a take %i ms earlier on a read failure or a filed attempt', async (gap) => {
    const readLocalTicks = async () => [tick({ status: 'flash' })];
    const copies = [{ ...clips[0], id: 'edit' }];
    const failed = await load(
      {
        readLocalTicks,
        readFiledOutcomes: async () => {
          throw new Error('Archive unavailable');
        },
      },
      copies,
    );
    expect(failed.matches.get('edit')?.suggested?.project.tickUuid).toBe('tick');
    expect(failed.outcomes.size).toBe(0);
    const filed = await load(
      { readLocalTicks, readFiledOutcomes: async () => new Map([['tick', { attempts: new Set([now + gap]) }]]) },
      copies,
    );
    expect(filed.outcomes.size).toBe(0);
  });

  it('hands nothing on once the account is gone', async () => {
    let current = true;
    const inputs = await loadMatchInputs(
      readers({
        isCurrent: () => current,
        readLocalTicks: async () => {
          current = false;
          return [tick()];
        },
      }),
    );
    expect(inputs).toBeNull();
  });

  it('hands nothing on when the account goes while the names are on their way', async () => {
    let current = true;
    const inputs = await loadMatchInputs(
      readers({
        isCurrent: () => current,
        readLocalTicks: async () => [tick({ climbName: null })],
        readSessionLogNames: async () => {
          current = false;
          return [];
        },
      }),
    );
    expect(inputs).toBeNull();
  });
});

describe('a read that fails', () => {
  const refuse = async (): Promise<never> => {
    throw new Error('Read failed');
  };
  const oldest = tick().climbedAt;

  it('goes by the newest logs when the phone logbook cannot be read', async () => {
    const { inputs } = await load({ readLocalTicks: refuse, readFeedPages: async () => [page([tick()], true)] });
    expect(inputs.ticks.map(({ uuid }) => uuid)).toEqual(['tick']);
    expect(inputs.since).toBe(Date.parse(oldest));
  });

  it('keeps the phone logbook when the newest logs cannot be read', async () => {
    const { inputs } = await load({ readLocalTicks: async () => [tick()], readFeedPages: refuse });
    expect(inputs.ticks.map(({ uuid }) => uuid)).toEqual(['tick']);
    expect(inputs.since).toBe(-Infinity);
  });

  it('matches from the logs when the wall displays cannot be read', async () => {
    const { inputs, matches } = await load({ readLocalTicks: async () => [tick()], readDisplays: refuse });
    expect(inputs.displays).toEqual([]);
    expect(matches.get(clips[0].id)?.suggested?.project.tickUuid).toBe('tick');
  });

  it('keeps the names that did arrive when another session cannot be named', async () => {
    const nameless = tick({ climbName: null });
    const other = tick({ uuid: 'other', climbName: null, sessionId: 'refused' });
    const named: NamedLog = { uuid: 'tick', boardType: 'kilter', climbUuid: 'tall', climbName: 'Named', layoutId: 8 };
    const { inputs } = await load({
      readLocalTicks: async () => [nameless, other],
      readSessionLogNames: async (sessionId) => (sessionId === 'refused' ? refuse() : [named]),
    });
    expect(inputs.ticks.map(({ climbName }) => climbName)).toEqual(['Named', null]);
  });
});

describe('merging the phone logbook with the newest logs', () => {
  const remote = tick({ climbName: 'Server name', layoutId: 1, sessionId: 'server' });
  const merged = (local: VideoTick) => mergeTicks([local], [page([remote])], new Set())[0];

  it('keeps the name, layout and session the phone has', () => {
    expect(merged(tick({ climbName: 'Phone name', layoutId: 2, sessionId: 'phone' }))).toMatchObject({
      climbName: 'Phone name',
      layoutId: 2,
      sessionId: 'phone',
    });
  });

  it('fills the ones the phone lacks from the server', () => {
    expect(merged(tick({ climbName: null, layoutId: null, sessionId: null }))).toMatchObject({
      climbName: 'Server name',
      layoutId: 1,
      sessionId: 'server',
    });
  });
});

describe('how far back the logs are complete', () => {
  const at = (climbedAt: string) => tick({ climbedAt });
  const early = '2026-01-01T10:00:00.000Z';
  const late = '2026-02-01T10:00:00.000Z';

  it('is the oldest log across all pages while there are more', () => {
    expect(loggedSince(null, [page([at(early)], true), page([at(late)], true)])).toBe(Date.parse(early));
  });

  it('is unbounded once the last page is on hand', () => {
    expect(loggedSince(null, [page([at(late)], true), page([at(early)])])).toBe(-Infinity);
  });

  it('skips a log with no readable time', () => {
    expect(loggedSince(null, [page([at('not a date'), at(late)], true)])).toBe(Date.parse(late));
  });
});

describe('wall backfill', () => {
  const login = () => ({ current: () => true });
  const client = (fetchHistoryPage: ReturnType<typeof vi.fn>) =>
    ({ fetchHistoryPage }) as unknown as BoardPresenceClient;

  it('asks once, without recording metadata, and keeps what the wall showed', async () => {
    const archive = login();
    const fetchHistoryPage = vi.fn().mockResolvedValue({ entries: [led] });
    await backfillWallHistory(archive, { client: client(fetchHistoryPage), boardId: 12, board });
    expect(fetchHistoryPage.mock.calls).toEqual([[12, { boardUuid: 'wall', limit: 100 }]]);
    expect(wallSnapshot(archive).read()).toHaveLength(1);
  });

  it('retires a cached display when the server withdraws board access, and keeps it on a signal drop', async () => {
    const archive = login();
    wallSnapshot(archive).add(readWallDisplays(board, [led], now), now);
    const request = (error: unknown) => ({
      client: client(vi.fn().mockRejectedValue(error)),
      boardId: 12,
      board,
    });
    await backfillWallHistory(archive, request(new Error('offline')));
    expect(wallSnapshot(archive).read()).toHaveLength(1);
    await backfillWallHistory(archive, request([{ extensions: { code: 'NOT_FOUND' } }]));
    expect(wallSnapshot(archive).read()).toHaveLength(0);
  });

  it.each([
    ['answer', async () => ({ entries: [led] })],
    [
      'refusal',
      async () => {
        throw [{ extensions: { code: 'NOT_FOUND' } }];
      },
    ],
  ])('ignores an %s that arrives after the account is gone', async (_kind, answer) => {
    const seeded = readWallDisplays(board, [{ ...led, climbUuid: 'earlier' }], now);
    let current = true;
    const archive = { current: () => current };
    wallSnapshot(archive).add(seeded, now);
    const fetchHistoryPage = vi.fn(() => {
      current = false;
      return answer();
    });
    await backfillWallHistory(archive, { client: client(fetchHistoryPage), boardId: 12, board });
    expect(wallSnapshot(archive).read()).toEqual(seeded);
  });

  it('ignores an answer that arrives after it was cancelled', async () => {
    const archive = login();
    const fetchHistoryPage = vi.fn().mockResolvedValue({ entries: [led] });
    await backfillWallHistory(archive, { client: client(fetchHistoryPage), boardId: 12, board }, () => true);
    expect(wallSnapshot(archive).read()).toEqual([]);
  });
});
