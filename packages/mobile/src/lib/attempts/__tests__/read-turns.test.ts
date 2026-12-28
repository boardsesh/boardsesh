import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../review';
import type { Archive } from '../use-archive';

// Find tries reads through the same native scanner as the check of how videos end, so its readings carry which
// processor read them, and one that started in front stops when the app goes to the background (`PoseCompute.swift`).

const { native } = vi.hoisted(() => ({
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    endingNeedsCooling: vi.fn(() => false),
    reviewTurns: vi.fn<() => Promise<Record<string, number>>>(),
  },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));

import { readTurns } from '../read-ending';
import { turnBreaks } from '../turns';

const clip = { id: 'a', durationMs: 90_000 } as ReviewClip;
const archive = { current: () => true, key: 'owner', uri: () => 'file:///movie.mp4' } as unknown as Archive;
const reading = {
  count: 2,
  durationMs: 90_000,
  before0: 10_000,
  split0: 20_000,
  after0: 30_000,
  before1: 45_000,
  split1: 50_000,
  after1: 54_000,
};

beforeEach(() => vi.clearAllMocks());

describe('Find tries with the app moving', () => {
  it('reads the tries of a reading that says which processor read it', async () => {
    native.reviewTurns.mockResolvedValueOnce({ ...reading, device: 0 });
    const raw = await readTurns(archive, clip, new AbortController().signal);
    expect(raw).toEqual(reading);
    expect(turnBreaks(raw, 90_000)).toHaveLength(2);
  });

  it('shows a read the app moved under as one that could not look, with Try again, never as no tries', async () => {
    native.reviewTurns.mockResolvedValueOnce({ unavailable: 1, movedAway: 1, device: 0 });
    const raw = await readTurns(archive, clip, new AbortController().signal);
    const result = turnBreaks(raw, 90_000);
    expect(result).toBe('failed');
    expect(result).not.toEqual([]);
  });
});
