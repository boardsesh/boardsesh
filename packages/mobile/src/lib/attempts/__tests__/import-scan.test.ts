import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { endingScan, REST_AFTER_MS } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { needPhone } from '../scan-rests';
import { scanRun } from '../scan-run';
import type { Archive } from '../use-archive';

// The check when an import asks for it, and which video is being read whoever asked.

const flag = vi.hoisted(() => ({ isOn: false }));
const native = vi.hoisted(() => ({
  reserveEnding: vi.fn(() => 'token'),
  cancelEnding: vi.fn(),
  reviewEnding: vi.fn<(token: string, key: string, id: string) => Promise<EndingReading>>(),
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));

const clip = (id: string, patch: Partial<ReviewClip> = {}) =>
  ({ id, outcome: null, durationMs: 20_000, ...patch }) as ReviewClip;
const archive = { current: () => true, key: 'marco', owner: 'marco', uri: () => 'file:///movie.mp4' };
const mine = archive as unknown as Archive;
const read = () => native.reviewEnding.mock.calls.map(([, , id]) => id);
const look = (ids: string[]) => endingScan.look(mine, { clips: ids.map((id) => clip(id)) }, 'import');
const settle = () => vi.advanceTimersByTimeAsync(0);

let answers: ((reading: EndingReading) => void)[] = [];
/** The oldest read that is still open. */
const answer = async (reading: EndingReading = {}) => {
  answers.shift()?.(reading);
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  flag.isOn = false;
  answers = [];
  native.cancelEnding.mockReset().mockImplementation(() => answers.shift()?.({}));
  native.reviewEnding.mockReset().mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
});
afterEach(() => {
  endingScan.forget();
  vi.useRealTimers();
});

it('says which video is being read, and no other', async () => {
  endingScan.look(mine, { clips: [clip('a'), clip('b')] });
  await settle();
  expect(endingScan.isBeingRead('a')).toBe(false);
  void endingScan.start();
  await settle();
  expect([endingScan.isBeingRead('a'), endingScan.isBeingRead('b')]).toEqual([true, false]);
  await answer();
  expect([endingScan.isBeingRead('a'), endingScan.isBeingRead('b')]).toEqual([false, true]);
  const heard = vi.fn(() => endingScan.isBeingRead('b'));
  const detach = endingScan.subscribe(heard);
  endingScan.stop();
  detach();
  expect(heard).toHaveLastReturnedWith(false);
});

describe('for an import', () => {
  it('reads what comes in meanwhile, and leaves what the climber opened for last', async () => {
    look(['a', 'b', 'c']);
    await settle();
    void endingScan.start('import');
    await settle();
    endingScan.putLast('b');
    // The one that is read makes way at once.
    endingScan.putLast('a');
    await settle();
    expect(read()).toEqual(['a', 'c']);
    look(['a', 'b', 'c', 'd']);
    await settle();
    for (let count = 0; count < 4; count += 1) {
      await answer();
    }
    expect(read()).toEqual(['a', 'c', 'd', 'a', 'b']);
    expect(endingScan.state().run).toMatchObject({ asker: 'import', status: 'done', checked: 4, total: 4 });
  });

  it('goes on with another video when the climber answers the one that is read', async () => {
    look(['a', 'b']);
    await settle();
    void endingScan.start('import');
    await settle();
    endingScan.look(mine, { clips: [clip('a', { outcome: 'send' }), clip('b')] }, 'import');
    await settle();
    expect(endingScan.isBeingRead('b')).toBe(true);
    expect(endingScan.state().readings.has('a')).toBe(false);
  });

  it('does not try a video again by itself that could not be read', async () => {
    look(['a']);
    await settle();
    void endingScan.start('import');
    await settle();
    await answer({ unreadable: 1 } as EndingReading);
    await endingScan.start('import');
    expect(read()).toEqual(['a']);
    // A tap does.
    endingScan.look(mine, { clips: [clip('a')] });
    void endingScan.start();
    await settle();
    expect(read()).toEqual(['a', 'a']);
  });

  it('outlives a review that closes with the flag off, and waits while the review has the player open', async () => {
    look(['a', 'b']);
    await settle();
    let isInPlayer = false;
    const detach = endingScan.guard(() => isInPlayer);
    void endingScan.start('import');
    await settle();
    isInPlayer = true;
    endingScan.setAside();
    expect(endingScan.state().run?.status).toBe('set-aside');
    endingScan.freeForImport();
    await settle();
    expect(endingScan.state().isRunning).toBe(false);
    detach();
    endingScan.closeReview();
    await settle();
    expect(endingScan.state()).toMatchObject({ isRunning: true, run: { asker: 'import' } });
  });

  it('makes room for the camera with the flag off too', async () => {
    look(['a']);
    await settle();
    void endingScan.start('import');
    await settle();
    const done = needPhone();
    expect(endingScan.state().run?.status).toBe('interrupted');
    done();
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS);
    expect(endingScan.isBeingRead('a')).toBe(true);
  });

  it('says when no tap came before it, so the system is not asked for its card', async () => {
    look(['a']);
    await settle();
    void endingScan.start('import');
    await settle();
    expect(scanRun.now()).toEqual({ checked: 0, total: 1 });
    endingScan.stop();
    void endingScan.start('import', { isByItself: true });
    await settle();
    expect(scanRun.now()).toEqual({ checked: 0, total: 1, isByItself: true });
  });

  it('leaves nothing running or on a list when the import is over, and keeps what it found', async () => {
    look(['a', 'b']);
    await settle();
    void endingScan.start('import');
    await settle();
    await answer();
    endingScan.dropImport(mine);
    expect(endingScan.state()).toMatchObject({ isRunning: false, run: null });
    expect(endingScan.state().readings.get('a')?.state).toBe('checked');
  });
});
