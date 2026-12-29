import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { notifyArchive } from '../changes';
import { endingScan, REST_AFTER_MS } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { needPhone, whileScanRests } from '../scan-rests';
import { scanRun, type ScanEnd } from '../scan-run';
import type { Archive } from '../use-archive';

const { native, phone, flag } = vi.hoisted(() => ({
  flag: { isOn: true },
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<() => Promise<EndingReading>>(),
  },
  phone: {
    currentState: 'active',
    listeners: new Set<(state: string) => void>(),
    addEventListener(_: string, listener: (state: string) => void) {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
    go(state: string) {
      phone.currentState = state;
      phone.listeners.forEach((listener) => listener(state));
    },
  },
}));
vi.mock('react-native', () => ({ AppState: phone }));
vi.mock('../../long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));

const clip = (id: string, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  outcome: null,
  durationMs: 20_000,
  addedAt: 1,
  filmedMs: null,
  project: null,
  bytes: 1000,
  width: 540,
  height: 960,
  ...patch,
});
const isCurrent = vi.fn(() => true);
const archiveOf = (owner: string) =>
  ({ current: isCurrent, key: owner, owner, uri: () => 'file:///movie.mp4' }) as unknown as Archive;
const archive = archiveOf('marco');
const clips = [clip('a'), clip('b')];
const SEND: EndingReading = { anchorMs: 15_000, rank: 0.95 };
const checkedIds = () => native.reviewEnding.mock.calls.map((call: unknown[]) => call.at(-1));

/** The next read waits until the test answers it. */
function held() {
  const read = Promise.withResolvers<EndingReading>();
  native.reviewEnding.mockReturnValueOnce(read.promise);
  return read;
}

let ends: ScanEnd[] = [];
let stopHearing = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  native.reviewEnding.mockReset().mockResolvedValue({});
  isCurrent.mockReturnValue(true);
  phone.currentState = 'active';
  flag.isOn = true;
  ends = [];
  stopHearing = scanRun.onEnded((end) => ends.push(end));
});
afterEach(() => {
  endingScan.forget();
  stopHearing();
  vi.useRealTimers();
});

describe('the check of how videos end', () => {
  it('starts only when asked, and counts as it goes', async () => {
    const first = held();
    const second = held();
    endingScan.look(archive, { clips });
    expect(endingScan.state().run).toBeNull();
    const job = endingScan.start();
    expect(endingScan.state().run).toMatchObject({ owner: 'marco', status: 'running', checked: 0, total: 2 });
    first.resolve(SEND);
    await vi.waitFor(() => expect(endingScan.state().run).toMatchObject({ checked: 1, likely: 1 }));
    // A second tap does nothing.
    await endingScan.start();
    second.resolve({});
    await job;
    expect(endingScan.state()).toMatchObject({ isRunning: false, run: { status: 'done', checked: 2, total: 2 } });
    expect(ends).toEqual([{ finished: true, checked: 2, likely: 1 }]);
    expect(checkedIds()).toEqual(['a', 'b']);
  });

  it('says which video it has open, and none once it is through or stopped', async () => {
    const open = () => ['a', 'b'].filter(endingScan.isBeingRead);
    const first = held();
    const second = held();
    expect(open()).toEqual([]);
    endingScan.look(archive, { clips });
    const job = endingScan.start();
    await vi.waitFor(() => expect(open()).toEqual(['a']));
    first.resolve({});
    await vi.waitFor(() => expect(open()).toEqual(['b']));
    endingScan.stop();
    expect(open()).toEqual([]);
    second.resolve({});
    await job;
    held().resolve({});
    await endingScan.start();
    expect(open()).toEqual([]);
  });

  it('does not tell anyone about a look that changed nothing', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    const heard = vi.fn();
    const detach = endingScan.subscribe(heard);
    endingScan.look(archive, { clips: [...clips] });
    endingScan.look(archive, { clips: [...clips] });
    expect(heard).not.toHaveBeenCalled();
    detach();
  });

  it('goes on while a review that opens has not read its videos yet', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    endingScan.look(archive, null);
    expect(endingScan.isRunning(archive)).toBe(true);
    expect(endingScan.state().run?.total).toBe(2);
  });

  it('stops from anywhere, and goes on as the same run with only what is left', async () => {
    const second = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockResolvedValueOnce({}).mockReturnValueOnce(second.promise);
    endingScan.look(archive, { clips });
    const job = endingScan.start();
    await vi.waitFor(() => expect(native.reviewEnding).toHaveBeenCalledTimes(2));
    const { id } = endingScan.state().run!;
    endingScan.stop();
    expect(endingScan.state()).toMatchObject({ isRunning: false, run: { id, status: 'stopped', checked: 1 } });
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    // What the stopped read still comes back with no longer counts.
    second.resolve(SEND);
    await job;
    expect(endingScan.state().run).toMatchObject({ status: 'stopped', checked: 1, likely: 0 });
    await endingScan.start();
    expect(endingScan.state().run).toMatchObject({ id, status: 'done', checked: 2 });
    expect(checkedIds()).toEqual(['a', 'b', 'b']);
  });

  it.each([
    ['cooling', { unavailable: 1, cooling: 1 }],
    ['interrupted', { unavailable: 1 }],
  ] as const)('waits when a read comes back %s, and goes on from there', async (status, reading) => {
    native.reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce(reading);
    endingScan.look(archive, { clips });
    await endingScan.start();
    expect(endingScan.state()).toMatchObject({ isRunning: false, run: { status, checked: 1, total: 2 } });
    expect(ends).toEqual([{ finished: false, checked: 1, likely: 0 }]);
    await endingScan.start();
    expect(endingScan.state().run?.status).toBe('done');
    expect(checkedIds()).toEqual(['a', 'b', 'b']);
  });

  it('is interrupted when the app leaves and nothing keeps it running', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    phone.go('background');
    expect(endingScan.state().run?.status).toBe('interrupted');
  });

  it('is set aside for the player, and Stop ends that wait', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    endingScan.setAside();
    expect(endingScan.state().run?.status).toBe('set-aside');
    endingScan.stop();
    expect(endingScan.state().run?.status).toBe('stopped');
  });

  it('goes on after a pause as the same run, and reads no checked video again', async () => {
    native.reviewEnding.mockResolvedValueOnce(SEND);
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    await vi.waitFor(() => expect(checkedIds()).toEqual(['a', 'b']));
    const { id } = endingScan.state().run!;
    endingScan.setAside();
    expect(endingScan.state().run).toMatchObject({ id, status: 'set-aside', checked: 1, likely: 1 });
    await endingScan.start();
    expect(endingScan.state().run).toMatchObject({ id, status: 'done', checked: 2, likely: 1 });
    expect(checkedIds()).toEqual(['a', 'b', 'b']);
  });

  it('asks the open review before it starts', async () => {
    endingScan.look(archive, { clips });
    const detach = endingScan.guard(() => true);
    await endingScan.start();
    expect(native.reviewEnding).not.toHaveBeenCalled();
    detach();
    await endingScan.start();
    expect(endingScan.state().run?.status).toBe('done');
  });

  it('drops a stopped run once the climber answered the rest', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    endingScan.stop();
    endingScan.look(archive, { clips: clips.map(({ id }) => clip(id, { outcome: 'send', missing: true })) });
    expect(endingScan.state().run).toBeNull();
  });

  it('is a new run after one that finished', async () => {
    endingScan.look(archive, { clips });
    await endingScan.start();
    const { id } = endingScan.state().run!;
    endingScan.look(archive, { clips: [...clips, clip('c')] });
    await endingScan.start();
    expect(endingScan.state().run).toMatchObject({ status: 'done', checked: 3, total: 3 });
    expect(endingScan.state().run?.id).not.toBe(id);
  });

  it('keeps what it found when its run is cleared', async () => {
    endingScan.look(archive, { clips });
    await endingScan.start();
    endingScan.clearRun();
    expect(endingScan.state().run).toBeNull();
    expect([...endingScan.state().readings.keys()]).toEqual(['a', 'b']);
  });

  it('forgets everything when the account goes, with no word of what it found', async () => {
    const read = held();
    endingScan.look(archive, { clips });
    const job = endingScan.start();
    isCurrent.mockReturnValue(false);
    notifyArchive();
    expect(endingScan.state()).toMatchObject({ archive: null, isRunning: false, run: null });
    expect(ends).toEqual([{ finished: false, checked: 0, likely: 0 }]);
    read.resolve(SEND);
    await job;
    expect(endingScan.state().readings.size).toBe(0);
  });

  it('starts clean for another archive', () => {
    held();
    endingScan.look(archive, { clips });
    void endingScan.start();
    const other = archiveOf('ida');
    endingScan.look(other, null);
    expect(endingScan.isRunning(archive)).toBe(false);
    expect(endingScan.state()).toMatchObject({ archive: other, isRunning: false, run: null });
  });
});

describe('making room for the camera, a cut or an export', () => {
  const status = () => endingScan.state().run?.status;
  const wait = (ms = REST_AFTER_MS) => vi.advanceTimersByTimeAsync(ms);
  beforeEach(() => {
    vi.useFakeTimers();
    endingScan.look(archive, { clips });
  });

  it('pauses and goes on by itself, as the same run, a moment after the last of them', async () => {
    held();
    void endingScan.start();
    const { id } = endingScan.state().run!;
    const doneFilming = needPhone();
    expect(endingScan.state()).toMatchObject({ isRunning: false, run: { id, status: 'interrupted' } });
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    const doneCutting = needPhone();
    doneFilming();
    await wait();
    expect(status()).toBe('interrupted');
    doneCutting();
    await wait(REST_AFTER_MS - 1);
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(endingScan.state().run).toMatchObject({ id, status: 'done', checked: 2 });
  });

  it('does not go on between two cuts', async () => {
    held();
    void endingScan.start();
    needPhone()();
    await wait(REST_AFTER_MS / 2);
    const done = needPhone();
    await wait(REST_AFTER_MS * 2);
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    done();
  });

  it('waits for its turn when it is started meanwhile', async () => {
    const done = needPhone();
    await endingScan.start();
    expect(status()).toBe('interrupted');
    expect(native.reviewEnding).not.toHaveBeenCalled();
    done();
    await wait();
    expect(status()).toBe('done');
  });

  it('waits for the app to be in front', async () => {
    held();
    void endingScan.start();
    const done = needPhone();
    phone.go('background');
    done();
    await wait();
    expect(status()).toBe('interrupted');
    phone.go('active');
    await wait();
    expect(status()).toBe('done');
  });

  it.each(['stop', 'setAside', 'forget'] as const)('does not go on after %s', async (end) => {
    held();
    void endingScan.start();
    const done = needPhone();
    endingScan[end]();
    done();
    await wait();
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
  });

  it('lets go also when the work fails', async () => {
    held();
    void endingScan.start();
    await expect(whileScanRests(() => Promise.reject(new Error('cut')))).rejects.toThrow('cut');
    await wait();
    expect(status()).toBe('done');
  });

  it('makes no room with the flag off, as before', () => {
    flag.isOn = false;
    held();
    void endingScan.start();
    const done = needPhone();
    expect(status()).toBe('running');
    done();
  });
});
