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
import { isPhoneNeeded } from '../scan-rests';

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
    const scan = await readTurns(archive, clip, new AbortController().signal);
    expect(scan?.breaks).toEqual([
      { before: 10_000, at: 20_000, after: 30_000 },
      { before: 45_000, at: 50_000, after: 54_000 },
    ]);
  });

  it('shows a read the app moved under as one that could not look, with Try again, never as no tries', async () => {
    native.reviewTurns.mockResolvedValueOnce({ unavailable: 1, movedAway: 1, device: 0 });
    const scan = await readTurns(archive, clip, new AbortController().signal);
    expect(scan?.breaks).toBe('failed');
  });

  it('still needs agreement to the millisecond for an archive file', async () => {
    native.reviewTurns.mockResolvedValueOnce({ ...reading, durationMs: clip.durationMs - 2 });
    const scan = await readTurns(archive, clip, new AbortController().signal);
    expect(scan?.breaks).toBe('failed');
  });

  it('makes the check of how videos end rest before it takes the reader, and lets it go on after', async () => {
    const rests: boolean[] = [];
    native.reserveEnding.mockImplementationOnce(() => {
      rests.push(isPhoneNeeded());
      return 'token';
    });
    native.reviewTurns.mockImplementationOnce(async () => {
      rests.push(isPhoneNeeded());
      throw new Error('codec');
    });
    await expect(readTurns(archive, clip, new AbortController().signal)).rejects.toThrow('codec');
    expect([...rests, isPhoneNeeded()]).toEqual([true, true, false]);
  });

  it('lets that check go on after a Cancel that the phone never answers', async () => {
    native.reviewTurns.mockReturnValueOnce(new Promise(() => {}));
    const stopping = new AbortController();
    void readTurns(archive, clip, stopping.signal);
    await vi.waitFor(() => expect(native.reviewTurns).toHaveBeenCalled());
    expect(isPhoneNeeded()).toBe(true);
    stopping.abort();
    expect(isPhoneNeeded()).toBe(false);
  });
});
