import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryImport, startImport, stopImport } from '../import-job';
import { importJob, type Intake, type IntakeProgress } from '../import-job-state';
import { broughtInto } from '../review-session';

const phone = vi.hoisted(() => ({
  look: vi.fn(),
  space: { cache: { uri: 'file:///cache' }, availableDiskSpace: 0 },
  app: { currentState: 'active', listeners: new Set<(state: string) => void>() },
}));
vi.mock('expo-file-system', () => ({ Paths: phone.space }));
vi.mock('../../share-video/look-at-video', () => ({ lookAtVideo: phone.look }));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.app.currentState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      phone.app.listeners.add(listener);
      return { remove: () => phone.app.listeners.delete(listener) };
    },
  },
}));
import { notifyArchive } from '../changes';

type Load = { index: number; resolve: () => void; reject: (code: string) => void };
function library() {
  let id = 0;
  let current = true;
  return {
    current: vi.fn(() => current),
    findRecording: vi.fn(async (): Promise<string | null> => null),
    importForReview: vi.fn(async () => ({ id: 'clip-' + id++ }) as never),
    retire: () => {
      current = false;
      notifyArchive();
    },
  };
}
function camera(count: number, parallel = 2) {
  const loads: Load[] = [];
  let listener: (progress: IntakeProgress) => void = () => {};
  const intake = {
    items: Array.from({ length: count }, () => ({ bytes: 100 })),
    parallel,
    load: vi.fn(
      (index: number) =>
        new Promise<{ uri: string }>((resolve, reject) => {
          loads.push({
            index,
            resolve: () => resolve({ uri: 'video-' + index }),
            reject: (code) => reject(Object.assign(new Error('private/IMG_1.MOV'), { code })),
          });
        }),
    ),
    onProgress: vi.fn((next: typeof listener) => {
      listener = next;
      return () => {
        listener = () => {};
      };
    }),
    discard: vi.fn(),
    release: vi.fn(),
  } satisfies Intake;
  const load = (index: number) => loads.findLast((item) => item.index === index)!;
  return { intake, load, move: (progress: IntakeProgress) => listener(progress) };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const asked = (intake: { load: { mock: { calls: number[][] } } }) => intake.load.mock.calls.flat();

beforeEach(() => {
  vi.useFakeTimers();
  phone.space.availableDiskSpace = 10_000_000_000;
  phone.app.currentState = 'active';
  phone.look.mockResolvedValue({ video: { width: 720, height: 1280, seconds: 11.25 }, filmedMs: 1000 });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

describe('bringing videos in', () => {
  it('lands the first video alone, then two side by side, and leaves nothing behind', async () => {
    const archive = library();
    const { intake, load } = camera(4);
    expect(await startImport(archive, async () => intake, 'evening')).toBe('started');
    expect(asked(intake)).toEqual([0]);
    expect(importJob()).toMatchObject({ phase: 'importing', total: 4, landed: [] });
    load(0).resolve();
    await settle();
    expect(asked(intake)).toEqual([0, 1, 2]);
    expect(importJob()?.landed).toEqual(['clip-0']);
    load(2).resolve();
    await settle();
    expect(asked(intake)).toEqual([0, 1, 2, 3]);
    load(1).resolve();
    load(3).resolve();
    await settle();
    expect(archive.importForReview).toHaveBeenCalledTimes(4);
    expect(broughtInto('evening')).toHaveLength(4);
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledTimes(1);
    expect(intake.discard).toHaveBeenCalledTimes(4);
  });

  it('does not count videos chosen before the app was ended to the session that is open now', async () => {
    const { intake, load } = camera(1);
    await startImport(library(), async () => ({ ...intake, isRecovered: true }), 'later');
    load(0).resolve();
    await settle();
    expect(importJob()).toBeNull();
    expect(broughtInto('later')).toHaveLength(0);
  });

  it('ends like a pick they backed out of when every video was left out', async () => {
    const { intake } = camera(0);
    const linked = { landed: [], repeats: [] };
    expect(await startImport(library(), async () => ({ ...intake, linked }))).toBe('dismissed');
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledOnce();
  });

  it('keeps what was linked before Stop, for its session too', async () => {
    const { intake } = camera(2);
    const linked = { landed: ['early'], repeats: [] };
    const opened = startImport(
      library(),
      async () => {
        stopImport();
        return { ...intake, linked };
      },
      'stopped-trip',
    );
    expect(await opened).toBe('started');
    expect(importJob()).toBeNull();
    expect(intake.load).not.toHaveBeenCalled();
    expect(broughtInto('stopped-trip')).toEqual(['early']);
  });

  it('counts linked videos as landed, for the session too, and ends without a word', async () => {
    const { intake } = camera(0);
    const linked = { landed: ['one', 'two'], repeats: [] };
    expect(await startImport(library(), async () => ({ ...intake, linked }), 'trip')).toBe('started');
    expect(broughtInto('trip')).toHaveLength(2);
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledOnce();
  });

  it('copies the rest, and says afterwards that it did', async () => {
    const { intake, load } = camera(1);
    const linked = { landed: ['one'], repeats: ['known'] };
    await startImport(library(), async () => ({ ...intake, linked, copyReason: 'cloud' }));
    expect(importJob()).toMatchObject({ phase: 'importing', total: 3, landed: ['one'], repeats: 1 });
    load(0).resolve();
    await settle();
    expect(importJob()).toMatchObject({ phase: 'done', slots: [], copies: { count: 1, reason: 'cloud' } });
  });

  it('says nothing afterwards about copies with Photos turned off, and asks for no damaged one', async () => {
    const { intake, load } = camera(1);
    await startImport(library(), async () => ({ ...intake, copyReason: 'access' }));
    load(0).resolve();
    await settle();
    expect(importJob()).toBeNull();
    const damaged = { ...intake, items: [{ problem: 'damaged' as const }], linked: { landed: ['one'], repeats: [] } };
    await startImport(library(), async () => damaged);
    expect(intake.load).toHaveBeenCalledOnce();
    expect(importJob()).toMatchObject({ phase: 'done', slots: [{ state: 'failed', problem: 'damaged' }] });
  });

  it('keeps going past a failed video and brings only that one again', async () => {
    const archive = library();
    const { intake, load } = camera(3, 1);
    await startImport(archive, async () => intake);
    load(0).reject('offline');
    await settle();
    load(1).resolve();
    await settle();
    load(2).resolve();
    await settle();
    expect(importJob()).toMatchObject({ phase: 'done', slots: [{ index: 0, state: 'failed', problem: 'offline' }] });
    expect(JSON.stringify(importJob())).not.toContain('IMG_1');
    expect(intake.release).not.toHaveBeenCalled();
    retryImport();
    expect(importJob()?.phase).toBe('importing');
    load(0).resolve();
    await settle();
    expect(importJob()).toBeNull();
    expect(archive.importForReview).toHaveBeenCalledTimes(3);
  });

  it('reports an unknown phone error and an empty video, and only retries the first', async () => {
    const { intake, load } = camera(2, 1);
    await startImport(library(), async () => intake);
    load(0).reject('NSCocoaErrorDomain');
    await settle();
    phone.look.mockResolvedValue('empty');
    load(1).resolve();
    await settle();
    expect(importJob()?.slots.map(({ problem }) => problem)).toEqual(['unreadable', 'damaged']);
    retryImport();
    expect(asked(intake)).toEqual([0, 1, 0]);
    expect(intake.discard).toHaveBeenCalledWith('video-1');
  });

  it('pauses on a full phone, keeps what landed and carries on once there is room', async () => {
    const { intake, load } = camera(3, 1);
    await startImport(library(), async () => intake);
    phone.space.availableDiskSpace = 1_000;
    load(0).resolve();
    await settle();
    expect(asked(intake)).toEqual([0]);
    expect(importJob()).toMatchObject({
      phase: 'done',
      landed: ['clip-0'],
      slots: [{ problem: 'full' }, { problem: 'full' }],
    });
    phone.space.availableDiskSpace = 10_000_000_000;
    retryImport();
    expect(asked(intake)).toEqual([0, 1]);
  });

  it('leaves out only the video that does not fit', async () => {
    const archive = library();
    const { intake, load } = camera(2, 1);
    const items = [{ bytes: 4_000_000_000 }, { bytes: 100 }];
    phone.space.availableDiskSpace = 2_000_000_000;
    await startImport(archive, async () => ({ ...intake, items }));
    expect(asked(intake)).toEqual([1]);
    load(1).resolve();
    await settle();
    expect(importJob()).toMatchObject({ phase: 'done', landed: ['clip-0'], slots: [{ index: 0, problem: 'full' }] });
  });

  it('asks for no room for files that are on the phone already', async () => {
    const { intake } = camera(1);
    phone.space.availableDiskSpace = 1_000;
    await startImport(library(), async () => ({ ...intake, isCopied: true }));
    expect(asked(intake)).toEqual([0]);
  });

  it('keeps the copy when it could not be stored, so trying again needs no second download', async () => {
    const archive = library();
    archive.importForReview.mockRejectedValueOnce(new Error('disk'));
    const { intake, load } = camera(1);
    await startImport(archive, async () => intake);
    load(0).resolve();
    await settle();
    expect(importJob()?.slots).toMatchObject([{ problem: 'unreadable' }]);
    expect(intake.discard).not.toHaveBeenCalled();
    retryImport();
    await settle();
    expect(asked(intake)).toEqual([0]);
    expect(archive.importForReview).toHaveBeenCalledTimes(2);
    expect(importJob()).toBeNull();
  });

  it('calls a video damaged only when it could not be opened twice', async () => {
    const { intake, load } = camera(1);
    phone.look.mockResolvedValue('unreadable');
    await startImport(library(), async () => intake);
    load(0).resolve();
    await settle();
    expect(importJob()?.slots).toMatchObject([{ problem: 'unreadable' }]);
    retryImport();
    await settle();
    expect(importJob()?.slots).toMatchObject([{ problem: 'damaged' }]);
    expect(intake.discard).toHaveBeenCalledWith('video-0');
  });

  it('skips a video that is already here and says so until the next import', async () => {
    const archive = library();
    archive.findRecording.mockResolvedValueOnce('known');
    const { intake, load } = camera(1);
    await startImport(archive, async () => intake);
    load(0).resolve();
    await settle();
    expect(archive.importForReview).not.toHaveBeenCalled();
    expect(intake.discard).toHaveBeenCalledWith('video-0');
    expect(importJob()).toMatchObject({ phase: 'done', repeats: 1, slots: [] });
    stopImport();
    expect(importJob()).toBeNull();
  });
});

describe('what is shown while waiting', () => {
  it('reports only progress the phone gives, and calls a video slow after five quiet seconds', async () => {
    const { intake, move } = camera(1);
    await startImport(library(), async () => intake);
    const slot = () => importJob()?.slots[0];
    expect(slot()).toMatchObject({ state: 'loading', fraction: null, slow: false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(slot()).toMatchObject({ fraction: null, slow: true });
    move({ index: 0, fraction: 0.4, bytes: null });
    expect(slot()).toMatchObject({ fraction: 0.4, slow: false });
    // The same number again is no movement.
    await vi.advanceTimersByTimeAsync(4_000);
    move({ index: 0, fraction: 0.4, bytes: null });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(slot()?.slow).toBe(true);
  });

  it('lets others pass a video that is stuck, but never more than two of those', async () => {
    const { intake, load, move } = camera(6, 1);
    await startImport(library(), async () => intake);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked(intake)).toEqual([0, 1]);
    load(1).resolve();
    await settle();
    expect(asked(intake)).toEqual([0, 1, 2]);
    expect(importJob()?.landed).toEqual(['clip-0']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked(intake)).toEqual([0, 1, 2, 3]);
    // One moves again: what runs may finish, and nothing new joins.
    move({ index: 0, fraction: 0.4, bytes: null });
    load(3).resolve();
    await settle();
    expect(asked(intake)).toEqual([0, 1, 2, 3]);
    [0, 2].forEach((index) => load(index).resolve());
    await settle();
    [4, 5].forEach((index) => load(index)?.resolve());
    await settle();
    load(5).resolve();
    await settle();
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledTimes(1);
  });
});

describe('stopping', () => {
  it('keeps landed videos, frees the rest at once and ignores a file that arrives late', async () => {
    const archive = library();
    const { intake, load } = camera(3);
    await startImport(archive, async () => intake);
    load(0).resolve();
    await settle();
    stopImport();
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledTimes(1);
    load(1).resolve();
    await settle();
    expect(archive.importForReview).toHaveBeenCalledTimes(1);
    expect(intake.discard).toHaveBeenCalledWith('video-1');
    expect(importJob()).toBeNull();
  });

  it('ends with the login, and the next climber can import straight away', async () => {
    const archive = library();
    const { intake, load } = camera(2);
    await startImport(archive, async () => intake);
    archive.retire();
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledTimes(1);
    const next = library();
    const second = camera(1);
    expect(await startImport(next, async () => second.intake)).toBe('started');
    load(0).resolve();
    await settle();
    expect(archive.importForReview).not.toHaveBeenCalled();
    expect(importJob()?.archive).toBe(next);
  });

  it('drops a picker answer that comes after the climber stopped waiting', async () => {
    const { intake } = camera(2);
    let answer: (chosen: Intake) => void = () => {};
    const started = startImport(library(), () => new Promise((resolve) => (answer = resolve)));
    expect(importJob()?.phase).toBe('choosing');
    stopImport();
    answer(intake);
    expect(await started).toBe('dismissed');
    expect(intake.release).toHaveBeenCalledTimes(1);
    expect(intake.load).not.toHaveBeenCalled();
  });

  it('says how many were picked before the first of them is here', async () => {
    const { intake } = camera(2);
    let answer = () => {};
    let count = (_: number) => {};
    const started = startImport(library(), (_wanted, onPicked) => {
      count = onPicked;
      return new Promise((resolve) => (answer = () => resolve(intake)));
    });
    expect(importJob()).toMatchObject({ phase: 'choosing', total: 0 });
    count(2);
    expect(importJob()).toMatchObject({ phase: 'choosing', total: 2 });
    stopImport();
    count(3);
    expect(importJob()).toBeNull();
    answer();
    expect(await started).toBe('dismissed');
  });

  it('never runs two imports, and passes on a picker that could not open', async () => {
    const archive = library();
    await startImport(archive, async () => camera(1).intake);
    expect(await startImport(archive, async () => camera(1).intake)).toBe(false);
    stopImport();
    await expect(startImport(archive, () => Promise.reject(new Error('no picker')))).rejects.toThrow();
    expect(importJob()).toBeNull();
    expect(await startImport(archive, async () => null)).toBe('dismissed');
  });

  it('keeps what failed until new videos are chosen', async () => {
    const archive = library();
    const { intake, load } = camera(1);
    await startImport(archive, async () => intake);
    load(0).reject('offline');
    await settle();
    let answer: (chosen: Intake | null) => void = () => {};
    const open = () => new Promise<Intake | null>((resolve) => (answer = resolve));
    const dismissed = startImport(archive, open);
    expect(importJob()).toMatchObject({ phase: 'choosing', slots: [] });
    answer(null);
    expect(await dismissed).toBe('dismissed');
    expect(importJob()).toMatchObject({ phase: 'done', slots: [{ problem: 'offline' }] });
    retryImport();
    expect(asked(intake)).toEqual([0, 0]);
    load(0).reject('offline');
    await settle();
    const next = camera(1);
    const started = startImport(archive, open);
    answer(next.intake);
    expect(await started).toBe('started');
    expect(intake.release).toHaveBeenCalledTimes(1);
    expect(importJob()).toMatchObject({ phase: 'importing', total: 1 });
    stopImport();
    expect(importJob()).toBeNull();
  });

  it('drops what failed as well when the climber stops or signs out during the picker', async () => {
    const archive = library();
    const { intake, load } = camera(1);
    await startImport(archive, async () => intake);
    load(0).reject('offline');
    await settle();
    let answer: (chosen: null) => void = () => {};
    const started = startImport(archive, () => new Promise((resolve) => (answer = resolve)));
    archive.retire();
    answer(null);
    expect(await started).toBe('dismissed');
    expect(importJob()).toBeNull();
    expect(intake.release).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1])(
    'tries a video again when the phone was put away while reading it, after %i misses',
    async (misses) => {
      const archive = library();
      const { intake, load } = camera(1);
      if (misses) {
        phone.look.mockResolvedValueOnce('unreadable');
      }
      const goes = (state: string) => {
        phone.app.currentState = state;
        phone.app.listeners.forEach((listener) => listener(state));
      };
      phone.look.mockImplementationOnce(async () => {
        goes('background');
        goes('active');
        return 'unreadable';
      });
      await startImport(archive, async () => intake);
      load(0).resolve();
      await settle();
      if (misses) {
        retryImport();
        await settle();
      }
      expect(asked(intake)).toEqual([0]);
      expect(archive.importForReview).toHaveBeenCalledTimes(1);
      expect(importJob()).toBeNull();
    },
  );

  it('brings back what the phone cut short in the background', async () => {
    const { intake, load } = camera(1);
    await startImport(library(), async () => intake);
    phone.app.currentState = 'background';
    load(0).reject('cancelled');
    await settle();
    expect(importJob()?.phase).toBe('done');
    phone.app.currentState = 'active';
    phone.app.listeners.forEach((listener) => listener('active'));
    expect(asked(intake)).toEqual([0, 0]);
  });
});
