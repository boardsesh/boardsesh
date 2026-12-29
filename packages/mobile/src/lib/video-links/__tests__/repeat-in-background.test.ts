import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoLink } from '../../../../modules/video-intake/src/library-contract';
import { postingWork } from '../../background-work/shared-work';
import { finishDecision } from '../finish-accuracy';
import type { FinishMeasurement } from '../finish-summary';
import type { FinishBatch, measureFinishes } from '../measure-finishes';
import { canRepeatInBackground, repeatInBackground } from '../repeat-in-background';

const mock = vi.hoisted(() => ({
  state: 'active',
  changes: new Set<(state: string) => void>(),
  expire: vi.fn<() => void>(),
  available: vi.fn<() => boolean>(),
  begin: vi.fn<() => Promise<boolean>>(),
  update: vi.fn(),
  end: vi.fn(),
  measure: vi.fn<typeof measureFinishes>(),
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return mock.state;
    },
    addEventListener: (_event: string, change: (state: string) => void) => {
      mock.changes.add(change);
      return { remove: () => mock.changes.delete(change) };
    },
  },
}));
vi.mock('../../../../modules/background-work/src/index', () => ({
  isAvailable: mock.available,
  begin: mock.begin,
  update: mock.update,
  end: mock.end,
  keeperOf: () => 'running',
  onKeeperChange: vi.fn(),
  retry: vi.fn(),
  onExpiring: vi.fn(),
  onAction: vi.fn(),
  onExpired: (expire: () => void) => {
    mock.expire = vi.fn(expire);
  },
}));
vi.mock('../measure-finishes', () => ({ measureFinishes: mock.measure }));

const move = (state: string) => {
  mock.state = state;
  for (const change of mock.changes) {
    change(state);
  }
};

const batch: FinishBatch = {
  requested: 1,
  videos: [
    {
      link: 'ph://private' as VideoLink,
      version: { durationMs: 26000, width: 480, height: 640, bytes: null, edited: false, editedAtMs: null },
    },
  ],
};
function measurement(policy: 'automatic' | 'neuralEngine'): FinishMeasurement {
  return {
    requested: 1,
    group: 'mixed',
    status: 'complete',
    skipped: 0,
    elapsedMs: 1000,
    samples: [
      {
        durationMs: 26000,
        openMs: 25,
        scanMs: 600,
        ...finishDecision({ anchorMs: 18543, rank: 0.894 }, 26000, 26000, policy),
      },
    ],
  };
}
const first = measurement('automatic');
const again = measurement('neuralEngine');
const start = (job = new AbortController()) => repeatInBackground(batch, first, job, vi.fn());

beforeEach(() => {
  vi.useFakeTimers();
  mock.state = 'active';
  mock.available.mockReturnValue(true);
  mock.begin.mockResolvedValue(true);
  mock.measure.mockImplementation(async (_batch, _group, _signal, progress) => {
    progress(1);
    return again;
  });
});
afterEach(() => {
  expect(mock.changes.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('waits for the task and the move, uses the original order and keeps the card aggregate-only', async () => {
  const result = start();
  await vi.advanceTimersByTimeAsync(0);
  move('inactive');
  expect(mock.measure).not.toHaveBeenCalled();
  move('background');
  expect((await result).report).toContain('Prefer Neural Engine');
  expect(mock.measure).toHaveBeenCalledWith(batch, 'mixed', expect.any(AbortSignal), expect.any(Function));
  expect(mock.end).toHaveBeenCalledWith(true);
  expect(mock.update).toHaveBeenLastCalledWith(expect.objectContaining({ fraction: 1 }));
  expect(JSON.stringify(mock.update.mock.calls)).not.toMatch(/ph:|18543|0\.894/);
});

it('uses marks only for the completed comparison, never the scan or progress card', async () => {
  const selection = {
    requested: 2,
    videos: [batch.videos[0], { ...batch.videos[0], link: 'ph://second' as VideoLink }],
  };
  const marked = { ...first, requested: 2, samples: [...first.samples, ...first.samples] };
  mock.measure.mockResolvedValueOnce({ ...again, requested: 2, samples: [...again.samples, ...again.samples] });
  const result = repeatInBackground(selection, marked, new AbortController(), vi.fn(), [true, false]);
  await vi.advanceTimersByTimeAsync(0);
  move('background');
  expect((await result).report).toContain('Tester labels · Sends 1 · Attempts 1');
  expect(mock.measure).toHaveBeenCalledExactlyOnceWith(
    selection,
    'mixed',
    expect.any(AbortSignal),
    expect.any(Function),
  );
  expect(JSON.stringify(mock.update.mock.calls)).not.toMatch(/ph:|18543|0\.894|Tester labels|false alarms/i);
});

it('does not start a read when the app is already away, an old build has no task or the task is refused', async () => {
  move('background');
  expect((await start()).report).toBeUndefined();
  move('active');
  mock.available.mockReturnValue(false);
  expect(canRepeatInBackground(first)).toBe(false);
  expect((await start()).report).toBeUndefined();
  expect(mock.begin).not.toHaveBeenCalled();
  mock.available.mockReturnValue(true);
  mock.begin.mockResolvedValueOnce(false);
  move('active');
  expect((await start()).report).toBeUndefined();
  expect(mock.measure).not.toHaveBeenCalled();
});

it('does not read while waiting for handover, even if the phone locks immediately', async () => {
  let allow!: (accepted: boolean) => void;
  mock.begin.mockReturnValueOnce(
    new Promise((resolve) => {
      allow = resolve;
    }),
  );
  const job = new AbortController();
  const result = start(job);
  move('background');
  await vi.advanceTimersByTimeAsync(0);
  expect(mock.measure).not.toHaveBeenCalled();
  allow(true);
  expect((await result).report).toBeTruthy();
  expect(mock.end).toHaveBeenCalledExactlyOnceWith(true);
});

it('ends the request if the tester never locks their phone or stops while waiting', async () => {
  const result = start();
  await vi.advanceTimersByTimeAsync(15000);
  expect((await result).note).toContain('15 seconds');
  const job = new AbortController();
  const stopped = start(job);
  job.abort();
  expect((await stopped).report).toBeUndefined();
  expect(mock.measure).not.toHaveBeenCalled();
  expect(mock.end.mock.calls).toEqual([[false], [false]]);
});

it('does not publish a cancelled comparison when the task arrives after Stop', async () => {
  let allow!: (accepted: boolean) => void;
  mock.begin.mockReturnValueOnce(
    new Promise((resolve) => {
      allow = resolve;
    }),
  );
  const job = new AbortController();
  const pending = start(job);
  job.abort();
  move('background');
  allow(true);
  expect((await pending).report).toBeUndefined();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.measure).not.toHaveBeenCalled();
  expect(mock.end).toHaveBeenCalledExactlyOnceWith(false);
});

it('rejects a late move even when the timer was suspended while inactive', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(500);
  const result = start();
  move('inactive');
  clock.mockReturnValue(16000);
  move('background');
  expect((await result).note).toContain('15 seconds');
  expect(mock.measure).not.toHaveBeenCalled();
  clock.mockRestore();
});

it('holds the tester slot through cleanup after expiry, even if another screen opens', async () => {
  let finish!: (reading: FinishMeasurement) => void;
  mock.measure.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = start();
  move('background');
  await vi.advanceTimersByTimeAsync(0);
  expect(mock.measure).toHaveBeenCalledOnce();
  mock.expire();
  move('active');
  expect((await start()).report).toBeUndefined();
  expect(mock.begin).toHaveBeenCalledOnce();
  finish(again);
  expect((await pending).report).toBeUndefined();
  const next = start();
  move('background');
  expect((await next).report).toContain('Prefer Neural Engine');
  expect(mock.end).toHaveBeenCalledExactlyOnceWith(true);
});

it.each(['foreground', 'expired', 'unmount'])('discards late results after %s', async (reason) => {
  const job = new AbortController();
  mock.measure.mockImplementationOnce(async (_batch, _group, signal) => {
    if (reason === 'foreground') {
      move('inactive');
    } else if (reason === 'expired') {
      mock.expire();
    } else {
      job.abort();
    }
    expect(signal.aborted).toBe(true);
    return again;
  });
  const result = start(job);
  move('background');
  expect((await result).report).toBeUndefined();
  expect(job.signal.aborted).toBe(true);
  expect(mock.end.mock.calls).toEqual(reason === 'expired' ? [] : [[false]]);
});

it('keeps an existing post running and its share of the card when the repeat fails', async () => {
  await postingWork.begin({ title: 'Posting', subtitle: '1 video' });
  mock.measure.mockRejectedValueOnce(new Error('private path'));
  const result = start();
  move('background');
  expect(await result).toEqual({ note: expect.stringContaining('unavailable') });
  expect(postingWork.isOnCard()).toBe(true);
  expect(mock.end).not.toHaveBeenCalled();
  postingWork.end(true);
  expect(mock.end).toHaveBeenCalledExactlyOnceWith(true);
});

it('does not present repeat data for an interrupted scan, skipped clip, foreground read or cooling', async () => {
  for (const invalid of [
    first,
    { ...again, status: 'cooling' as const },
    { ...again, status: 'interrupted' as const },
    { ...again, skipped: 1, samples: [], skipCounts: { verification: 1 } },
  ]) {
    mock.measure.mockResolvedValueOnce(invalid);
    move('active');
    const result = start();
    move('background');
    expect((await result).report).toBeUndefined();
  }
  expect(mock.end.mock.calls).toEqual([[false], [false], [false], [false]]);
});
