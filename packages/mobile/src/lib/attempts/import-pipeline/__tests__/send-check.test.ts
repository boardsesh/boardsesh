import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../../modules/attempt-storage/src';
import { phoneStorage } from '../../__tests__/linked-archive';
import { notifyArchive } from '../../changes';
import { createEndingScan } from '../../ending-scan-engine';
import { stopImport } from '../../import-job';
import { scanRun } from '../../scan-run';
import { checkAgainMs, type CheckPorts } from '../send-check';
import { phasesOf } from '../state';
import { aPhone, copies, filmed, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';

const appState = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    listeners,
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
});
vi.mock('react-native', () => ({ AppState: appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** Contradicts a logged attempt, and supports a logged send. */
const LIKE_A_SEND: EndingReading = { anchorMs: 8000, rank: 0.95 };

const reads: { id: string; answer: (reading: EndingReading) => Promise<void> }[] = [];
let isHot = false;
beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
  reads.length = 0;
  isHot = false;
  appState.currentState = 'active';
  phoneStorage.now = {
    reserveEnding: () => 'token',
    cancelEnding: vi.fn(),
    endingNeedsCooling: () => isHot,
    reviewEnding: (_token: string, _key: string, id: string) =>
      new Promise((resolve) =>
        reads.push({
          id,
          answer: async (reading) => {
            resolve(reading);
            await settle();
          },
        }),
      ),
  };
});
const scans: ReturnType<typeof createEndingScan>[] = [];
afterEach(() => {
  scans.splice(0).forEach((scan) => scan.forget());
  stopImport();
  vi.useRealTimers();
});

/** An iPhone, whose check and power mode the tests drive. */
async function anIPhone() {
  const power = { isLow: false, listeners: new Set<() => void>(), away: new Set<() => void>() };
  const listenTo = (those: Set<() => void>) => (listener: () => void) => {
    those.add(listener);
    return () => {
      those.delete(listener);
    };
  };
  const aCheck = (): CheckPorts => {
    const scan = createEndingScan();
    scans.push(scan);
    return {
      scan,
      isLowPower: async () => power.isLow,
      subscribeLowPower: listenTo(power.listeners),
      subscribeAway: listenTo(power.away),
    };
  };
  const world = await aPhone({ check: aCheck() });
  const clipIds = () => world.run()?.videos.map(({ clipId }) => clipId ?? '') ?? [];
  return Object.assign(world, {
    scan: () => scans[scans.length - 1],
    clipIds,
    check: () => world.run()?.check,
    /** What is said about each video, in the order they were filmed. */
    checks: () => clipIds().map((id) => world.run()?.check?.videos.get(id)),
    go: async (state: 'active' | 'background') => {
      world.app.isInFront = state === 'active';
      appState.currentState = state;
      appState.listeners.forEach((listener) => listener(state));
      if (state === 'background') {
        power.away.forEach((listener) => listener());
        await settle();
      } else {
        await world.tell('front');
      }
    },
    setLowPower: async (isLow: boolean) => {
      power.isLow = isLow;
      power.listeners.forEach((listener) => listener());
      await settle();
    },
    /** The app starts again. */
    relaunch: () => {
      scans.splice(0).forEach((scan) => scan.forget());
      reads.length = 0;
      world.restart({ check: aCheck() });
    },
    /** Picks this many, and all of them land. */
    bringIn: async (count: number, from = filmed) => {
      const { intake, land } = copies(count);
      await world.pipeline.start(picks(intake));
      for (let index = 0; index < count; index += 1) {
        await land(index, { filmedMs: from + index * 1000 });
      }
    },
  });
}

describe('the check of an import', () => {
  it('starts by itself after the match is shown, and decides how the run ends', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    const phases: string[] = [];
    world.pipeline.subscribe(() => {
      const phase = world.run()?.phase;
      if (phase && phases.at(-1) !== phase) {
        phases.push(phase);
      }
    });
    await world.bringIn(2);
    expect(phases).toEqual(['picking', 'linking', 'copying', 'matching', 'checking']);
    expect(world.storedRuns()).toMatchObject([{ phase: 'checking' }]);
    expect(world.run()).toMatchObject({ progress: { checking: { done: 0, total: 2 } }, check: { hold: null } });
    expect(world.run()?.match?.sure.size).toBe(2);
    expect(world.checks()).toEqual(['reading', 'waiting']);
    // The pick came just before, so iOS may be asked for its card.
    expect(scanRun.now()).toEqual({ checked: 0, total: 2 });
    await reads[0].answer({});
    expect(world.checks()).toEqual(['checked', 'reading']);
    expect(world.run()?.progress.checking).toEqual({ done: 1, total: 2 });
    await reads[1].answer(LIKE_A_SEND);
    const [first, second] = world.clipIds();
    expect(world.run()).toMatchObject({ phase: 'needs-look' });
    expect(world.run()?.match).toMatchObject({ sure: new Set([first]), needLook: new Set([second]) });
    expect(world.check()?.hints.get(second)?.priority).toBe('check');
  });

  it('ends ready when nothing it found speaks against the logbook, and applies no trim', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(1);
    await reads[0].answer({ anchorMs: 8000, rank: 0.1, trimStartMs: 2000, trimEndMs: 9900 });
    expect(world.run()?.phase).toBe('ready');
    const [id] = world.clipIds();
    expect(world.scan().state().readings.get(id)?.isTrimUsed).toBeUndefined();
    expect(await world.archive.reviewClips()).toMatchObject([{ outcome: null, project: null }]);
  });

  it('reads the take before a logged send first, and one that nothing explains before a logged attempt', async () => {
    const world = await anIPhone();
    const at = (ms: number) => new Date(filmed + ms).toISOString();
    world.app.ticks = [
      tick({ uuid: 'try', climbedAt: at(500), climbUuid: 'other' }),
      tick({ uuid: 'send', climbedAt: at(4 * minute), status: 'send' }),
    ];
    const { intake, land } = copies(3);
    await world.pipeline.start(picks(intake));
    await land(0);
    await land(1, { filmedMs: filmed + 40 * minute });
    await land(2, { filmedMs: filmed + 3 * minute });
    for (let count = 0; count < 3; count += 1) {
      await reads[count].answer({});
    }
    const [tried, unexplained, sent] = world.clipIds();
    expect(reads.map(({ id }) => id)).toEqual([sent, unexplained, tried]);
  });

  it('leaves the videos alone that the climber answers, and puts the one they open last', async () => {
    const world = await anIPhone();
    await world.bringIn(4);
    const [first, second, third, fourth] = world.clipIds();
    world.pipeline.opened(second);
    await world.archive.updateReview([third], { outcome: 'try' });
    await world.tell('library');
    await reads[0].answer({});
    await reads[1].answer({});
    await reads[2].answer({});
    expect(reads.map(({ id }) => id)).toEqual([first, fourth, second]);
    expect(world.run()?.phase).toBe('needs-look');
  });
});

describe('when it may read', () => {
  it('waits for the app to be in front, and then asks for no card', async () => {
    const world = await anIPhone();
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake));
    await world.go('background');
    await land(0);
    await land(1);
    expect(world.run()).toMatchObject({ phase: 'checking', check: { hold: 'away' } });
    expect(reads).toEqual([]);
    await world.go('active');
    expect(world.checks()).toEqual(['reading', 'waiting']);
    expect(scanRun.now()).toMatchObject({ isByItself: true });
  });

  it('goes on by itself after the app was left in the middle', async () => {
    const world = await anIPhone();
    await world.bringIn(2);
    await reads[0].answer({});
    await world.go('background');
    expect(world.check()?.hold).toBe('away');
    await world.go('active');
    expect(world.checks()).toEqual(['checked', 'reading']);
  });

  it('says that the phone cools down, and tries again after a while', async () => {
    const world = await anIPhone();
    isHot = true;
    await world.bringIn(1);
    expect(world.run()).toMatchObject({ phase: 'checking', check: { hold: 'cooling' } });
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect([world.check()?.hold, reads.length]).toEqual(['cooling', 0]);
    isHot = false;
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect([world.check()?.hold, reads.length]).toEqual([null, 1]);
    expect(scanRun.now()).toMatchObject({ isByItself: true });
  });

  it('ends without it in Low Power Mode, and comes back once that is off', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.setLowPower(true);
    await world.bringIn(1);
    expect(world.run()).toMatchObject({ phase: 'ready', check: { hold: 'low-power' } });
    expect(reads).toEqual([]);
    await world.setLowPower(false);
    expect(world.run()).toMatchObject({ phase: 'checking', check: { hold: null } });
    await reads[0].answer(LIKE_A_SEND);
    expect(world.run()?.phase).toBe('needs-look');
  });

  it('is no phase of a phone without a check', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const { intake, land } = copies(1);
    await world.pipeline.start(picks(intake));
    await land(0);
    expect(world.run()).toMatchObject({ phase: 'ready', check: null });
    expect(reads).toEqual([]);
    expect([phasesOf(true).at(-1), phasesOf(false).at(-1), world.pipeline.phases]).toEqual([
      'checking',
      'matching',
      phasesOf(false),
    ]);
  });
});

describe('what ends it', () => {
  it('stops with the run', async () => {
    const world = await anIPhone();
    await world.bringIn(2);
    world.pipeline.stop();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'stopped', check: null });
    expect(world.scan().state()).toMatchObject({ isRunning: false, run: null });
    await world.go('background');
    await world.go('active');
    expect(reads).toHaveLength(1);
  });

  it('ends the run with what is known when the climber only stops the check', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(2);
    world.scan().stop();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', check: { hold: null } });
    await world.go('background');
    await world.go('active');
    expect(reads).toHaveLength(1);
  });

  it('stops and forgets when the account changes', async () => {
    const world = await anIPhone();
    await world.bringIn(2);
    await reads[0].answer({});
    world.retire();
    notifyArchive();
    await world.tell('library');
    expect(world.run()).toBeNull();
    expect(world.scan().state()).toMatchObject({ archive: null, isRunning: false, run: null });
    expect(world.scan().state().readings.size).toBe(0);
    await world.go('active');
    expect(reads).toHaveLength(2);
  });

  it('makes way for another import, whose videos are checked instead', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    const before = world.run()?.id;
    expect(await world.pipeline.start(async () => null)).toBe('dismissed');
    expect(world.run()).toMatchObject({ id: before, phase: 'checking' });
    await world.bringIn(2, filmed + 20 * minute);
    expect(world.run()?.id).not.toBe(before);
    expect(world.checks()).toEqual(['reading', 'waiting']);
  });
});

it('matches again once the phone is online, while the check goes on', async () => {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  world.app.isOffline = true;
  await world.bringIn(2);
  expect(world.run()).toMatchObject({ phase: 'checking', isOffline: true, match: { sure: new Set() } });
  world.app.isOffline = false;
  await world.tell('network');
  expect(world.run()).toMatchObject({ phase: 'checking', isOffline: false });
  expect(world.run()?.match?.sure.size).toBe(2);
  await reads[0].answer({});
  await reads[1].answer({});
  expect(reads).toHaveLength(2);
  expect(world.run()?.phase).toBe('ready');
});

describe('after a restart', () => {
  it('reads only what was not read, once the app is in front, and asks for no card', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(3);
    const [, second, third] = world.clipIds();
    await reads[0].answer(LIKE_A_SEND);
    world.relaunch();
    world.app.isInFront = false;
    expect(await world.pipeline.resume()).toBe('later');
    expect(reads).toEqual([]);
    await world.go('active');
    expect(world.checks()).toEqual(['checked', 'reading', 'waiting']);
    // What was found before is part of the match from the start.
    expect(world.run()?.match?.needLook.size).toBe(1);
    expect(scanRun.now()).toEqual({ checked: 1, total: 3, isByItself: true });
    await reads[0].answer({});
    await reads[1].answer({});
    expect(reads.map(({ id }) => id)).toEqual([second, third]);
    expect(world.run()?.phase).toBe('needs-look');
  });

  it('does not start at all when everything was read', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    await reads[0].answer({});
    expect(world.run()?.phase).toBe('needs-look');
    world.relaunch();
    await world.pipeline.resume();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'needs-look', progress: { checking: { done: 1, total: 1 } } });
    expect(reads).toEqual([]);
  });
});
