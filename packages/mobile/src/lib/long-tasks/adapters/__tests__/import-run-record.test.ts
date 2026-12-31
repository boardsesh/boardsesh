import type { TaskState } from '@boardsesh/long-tasks';
import { describe, expect, it, vi } from 'vitest';
import type { ScanRunStatus } from '../../../attempts/ending-scan-engine';
import type { ImportRun, RunPhase } from '../../../attempts/import-pipeline/state';

vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' }, availableDiskSpace: 1e10 } }));

import { importRunFacts, importStep } from '../import-run-record';
import { around, checkingRun, matched, PHASES, runOf, video, videos, words } from './import-run-fixture';

const facts = (run: ImportRun, over?: Parameters<typeof around>[0]) => importRunFacts(run, around(over));
const at = (phase: string, over: Partial<ImportRun> = {}) => runOf({ ...over, phase: phase as RunPhase });
const progressOf = (run: ImportRun, over?: Parameters<typeof around>[0]) => {
  const { progress } = facts(run, over);
  if (progress.type !== 'phases') {
    throw new Error('no phases');
  }
  return { ...progress, step: progress.phases[progress.current]?.id };
};

describe('what an import is doing', () => {
  it.each([
    ['picking', 'getting', words('run.getting')],
    ['linking', 'getting', words('run.getting')],
    ['copying', 'copying', words('run.bringing')],
    ['fetching-cloud', 'fetching-cloud', { namespace: 'video', key: 'cloud.gettingSome' }],
    ['matching', 'matching', words('run.matching')],
  ])('is at %s in the step %s', (phase, step, said) => {
    const progress = progressOf(at(phase));
    expect(progress.step).toBe(step);
    expect(progress.phases[progress.current].words).toEqual(said);
    expect(progress.phases.map(({ id }) => id)).toEqual(['getting', 'copying', 'fetching-cloud', 'matching']);
    expect(facts(at(phase)).state).toEqual({ is: 'running' });
  });

  it('counts, with the part of a video that is on its way', () => {
    const run = runOf({ progress: { ...runOf().progress, copying: { done: 3, total: 12 } } });
    const progress = progressOf(run, { inTheAir: 1.5 });
    expect(progress.phases[1].words).toEqual(words('run.bringingCount', { done: 3, total: 12 }));
    expect(progress.phaseFraction).toBe(4.5 / 12);
    expect(progressOf(run, { inTheAir: 50 }).phaseFraction).toBe(1);
  });

  it('has no fraction before anything moved, and none for a step without a count', () => {
    const counted = runOf({ progress: { ...runOf().progress, copying: { done: 0, total: 12 } } });
    expect(progressOf(counted).phaseFraction).toBeNull();
    expect(progressOf(at('matching')).phaseFraction).toBeNull();
  });

  it('shows a phase that this version has never heard of as work, after the ones it knows', () => {
    const run = at('polishing');
    const progress = progressOf(run);
    expect(facts(run)).toMatchObject({ state: { is: 'running' }, tier: { is: 'needs-app-open' }, canStop: true });
    expect(progress).toMatchObject({ step: 'polishing', phaseFraction: null });
    expect(progress.phases.at(-1)?.words).toEqual(words('run.working'));
    // In its own place once the pipeline names it.
    const known = progressOf(run, { phases: [...PHASES.slice(0, 2), 'polishing', ...PHASES.slice(2)] });
    expect(known.phases.map(({ id }) => id)).toEqual(['getting', 'polishing', 'copying', 'fetching-cloud', 'matching']);
    // The name of something that every object has is no phase either.
    expect(progressOf(at('constructor')).step).toBe('constructor');
  });

  it('keeps the time the import started and where its videos end up', () => {
    expect(facts(runOf())).toMatchObject({
      id: 'video-import:one',
      kind: 'video-import',
      createdAt: runOf().startedAt,
      home: { path: '/my-attempts' },
      notifyOnDone: 'when-away',
      title: words('arriving.title', { count: 12 }),
      confirmStop: false,
      canPause: false,
    });
  });
});

describe('the check for sends', () => {
  const run = checkingRun(4, 12);
  it('is a step with a count', () => {
    const progress = progressOf(run, { scan: 'running' });
    expect(progress).toMatchObject({ step: 'checking', phaseFraction: 4 / 12 });
    expect(progress.phases.at(-1)?.words).toEqual(words('run.checkingCount', { done: 4, total: 12 }));
  });

  it.each<[ScanRunStatus | null, boolean, object]>([
    ['running', false, { is: 'running' }],
    ['running', true, { is: 'running' }],
    ['cooling', false, { is: 'paused', by: 'heat' }],
    ['interrupted', true, { is: 'paused', by: 'system' }],
    ['set-aside', false, { is: 'paused', by: 'system' }],
    [null, false, { is: 'running' }],
    [null, true, { is: 'paused', by: 'system' }],
  ])('with a check that is %s and the app away: %s', (scan, isAway, state) => {
    expect(facts(run, { scan, isAway }).state).toEqual(state);
  });

  it('says when the climber paused it, whatever else is in the way', () => {
    const check = { hold: 'paused', videos: new Map(), hints: new Map(), withdrawn: new Set<string>() } as const;
    const paused = { ...run, check };
    expect(facts(paused, { scan: 'set-aside', isAway: true }).state).toEqual({ is: 'paused', by: 'user' });
  });

  it('is still at it while the run waits for the check', () => {
    const waiting = { ...run, phase: 'waiting', waitingFor: 'send-check' } as unknown as ImportRun;
    expect(facts(waiting, { scan: 'cooling' }).state).toEqual({ is: 'paused', by: 'heat' });
    expect(progressOf(waiting).step).toBe('checking');
  });
});

describe('what keeps it going', () => {
  it('uses the service through matching and drops the promise as soon as work stops', () => {
    const importTier = { is: 'keeps-going', via: 'foreground-service' } as const;
    expect(facts(at('copying'), { importTier }).tier).toEqual(importTier);
    expect(facts(at('matching'), { importTier }).tier).toEqual(importTier);
    for (const phase of ['waiting', 'needs-look', 'ready', 'stopped', 'failed']) {
      expect(facts(at(phase), { importTier }).tier).toEqual({ is: 'needs-app-open' });
    }
  });

  it('is the system card only while the check runs on it', () => {
    const kept = { is: 'keeps-going', via: 'system-card' };
    const open = { is: 'needs-app-open' };
    expect(facts(checkingRun(1, 3), { scan: 'running', isKeptRunning: true }).tier).toEqual(kept);
    expect(facts(checkingRun(1, 3), { scan: 'running' }).tier).toEqual(open);
    expect(facts(checkingRun(1, 3), { scan: 'cooling', isKeptRunning: true }).tier).toEqual(open);
  });

  it.each(['linking', 'copying', 'fetching-cloud', 'matching'])(
    'needs the app open for %s when only the check has the card',
    (phase) => {
      expect(facts(at(phase), { isKeptRunning: true }).tier).toEqual({ is: 'needs-app-open' });
    },
  );
});

describe('an import that waits', () => {
  const landed = videos(12, 'landed');
  it('needs the climber for videos and for a question, and says how many', () => {
    const look = facts(runOf({ phase: 'needs-look', videos: landed, match: matched(3) }));
    expect(look.state).toEqual({ is: 'waiting', reason: 'climber-answer' });
    expect(look.title).toEqual(words('run.readyNeedLook', { ready: 9, count: 3 }));
    const question = { about: 'mobile-data', count: 4 } as const;
    const asks = facts(
      runOf({ phase: 'waiting', waitingFor: 'answer', videos: landed, match: matched(0), questions: [question] }),
    );
    expect(asks.state).toEqual({ is: 'waiting', reason: 'climber-answer' });
    expect(asks.title).toEqual(words('run.readyQuestion', { ready: 12, count: 1 }));
  });

  it('says it alone when none is ready, and names those that did not come', () => {
    const all = facts(runOf({ phase: 'needs-look', videos: landed, match: matched(12) }));
    expect(all.title).toEqual(words('run.needLookAlone', { count: 12 }));
    const short = [...videos(10, 'landed'), ...videos(2, 'failed', { problem: 'offline' })];
    // One that was here before waits for the climb of this import. It takes nothing from what came in.
    const before = [
      ...videos(4, 'landed').map((one) => ({ ...one, clipId: 'new' })),
      ...videos(1, 'repeat', { clipId: 'clip-0' }),
    ];
    const again = facts(runOf({ phase: 'needs-look', videos: before, match: matched(1) }));
    expect(again.title).toEqual(words('run.readyNeedLook', { ready: 4, count: 1 }));
    const left = facts(runOf({ phase: 'needs-look', videos: short, match: matched(0) }));
    expect(left.title).toEqual(words('run.readyLeftOut', { ready: 10, count: 2 }));
  });

  it.each([
    [
      { waitingFor: 'logbook', isOffline: true },
      { is: 'waiting', reason: 'signal' },
    ],
    [{ waitingFor: 'logbook' }, { is: 'waiting', reason: 'server' }],
    [{ waitingFor: 'logbook', isReduced: true }, { is: 'queued' }],
    [{ waitingFor: 'later' as never }, { is: 'queued' }],
  ] as const)('says what else it waits for: %j', (patch, state) => {
    const run = facts(runOf({ phase: 'waiting', videos: landed, match: matched(0), ...patch }));
    expect(run.state).toEqual(state);
    expect(run.title).toEqual(words('arriving.title', { count: 12 }));
    expect(run.canStop).toBe(true);
  });
});

describe('an import that is over', () => {
  it('needs a look for one that it filed and that the check doubts since', () => {
    const filing = { autoFiled: 12, undone: 0, needsLook: 1, beingRead: 0 };
    const run = facts(runOf({ phase: 'needs-look', videos: videos(12, 'landed'), match: matched(0), filing }));
    expect(run.title).toEqual(words('run.readyNeedLook', { ready: 11, count: 1 }));
  });

  it('says that they are on their climbs, or that they were here before', () => {
    const run = runOf({ phase: 'ready', videos: videos(12, 'landed'), match: matched(0) });
    expect(facts(run)).toMatchObject({
      state: { is: 'done' },
      title: words('run.onClimbs', { count: 12 }),
      notifyOnDone: 'when-away',
      canStop: false,
    });
    const again = runOf({ phase: 'ready', videos: videos(3, 'repeat'), match: matched(0) });
    expect(facts(again).title).toEqual(words('arriving.repeats', { count: 3 }));
  });

  it('says why nothing came in, how far it got, and whether it can be tried again', () => {
    const run = runOf({ phase: 'failed', videos: videos(12, 'failed', { problem: 'offline' }) });
    const progressBefore = progressOf(runOf());
    const failed = facts(run, { canRetry: true, progressBefore });
    expect(failed.state).toEqual({
      is: 'failed',
      reason: words('arriving.offline', { count: 12 }),
      isRetryable: true,
    });
    expect(failed.title).toEqual(words('run.stoppedNone'));
    const some = [...videos(5, 'landed'), ...videos(7, 'failed', { problem: 'offline' })];
    expect(facts(runOf({ phase: 'failed', videos: some })).title).toEqual(
      words('run.stoppedAt', { done: 5, count: 12 }),
    );
    expect(failed.progress).toBe(progressBefore);
    expect(facts(run).progress).toEqual({ type: 'unknown' });
    const left = runOf({ phase: 'failed', videos: [video('left-out'), video('left-out')] });
    expect(facts(left).state).toMatchObject({ reason: words('run.leftOut', { count: 2 }), isRetryable: false });
  });

  it('is stopped with how far it got, and paused while its copies come again', () => {
    expect(facts(runOf({ phase: 'stopped' }))).toMatchObject({ state: { is: 'stopped' }, canStop: false });
    const run = runOf({ phase: 'failed', videos: videos(1, 'failed', { problem: 'unreadable' }) });
    expect(facts(run, { goesOnLater: true })).toMatchObject({
      state: { is: 'waiting', reason: 'app-open' },
      canStop: false,
    });
  });
});

it.each<[TaskState, string]>([
  [{ is: 'running' }, 'working'],
  [{ is: 'queued' }, 'working'],
  [{ is: 'paused', by: 'heat' }, 'working'],
  [{ is: 'waiting', reason: 'signal' }, 'working'],
  [{ is: 'waiting', reason: 'climber-answer' }, 'check'],
  [{ is: 'done' }, 'done'],
  [{ is: 'stopped' }, 'done'],
  [{ is: 'failed', reason: { namespace: 'video', key: 'bulk.run.leftOut' }, isRetryable: false }, 'done'],
])('leads from %j to the step %s', (state, step) => {
  expect(importStep(state)).toBe(step);
});
