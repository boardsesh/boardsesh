import { expect, it, vi } from 'vitest';
import type { TaskRecord } from '@boardsesh/long-tasks';

vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({ importPipeline: {} }));
vi.mock('../../../lib/attempts/ending-scan-engine', () => ({}));

import { importRun } from '../../../dev/fixtures/import-run';
import { nothingFiled, phasesOf, unmatched, type ImportRun } from '../../../lib/attempts/import-pipeline/state';
import { importRunFacts, type RunSurroundings } from '../../../lib/long-tasks/adapters/import-run-record';
import { openVideoIds, otherVideoIds, runHeroPlan } from '../run-hero-state';

const around: RunSurroundings = {
  phases: phasesOf(true),
  inTheAir: 0,
  scan: null,
  isKeptRunning: false,
  importTier: { is: 'needs-app-open' },
  isAway: false,
  canRetry: false,
  goesOnLater: false,
};
const said = { title: 'title', status: 'status' };
type Seen = {
  skipped?: string[];
  leftOut?: string[];
  waiting?: string[] | null;
  canRetry?: boolean;
  isCleared?: boolean;
};
function planOf(run: ImportRun, { skipped = [], leftOut = [], waiting = [], canRetry = false, isCleared }: Seen = {}) {
  const record: TaskRecord = { ...importRunFacts(run, around), owner: 'alex', updatedAt: 1 };
  const pass = { skipped: new Set(skipped), leftOut: new Set(leftOut) };
  const clips = waiting?.map((id) => ({ id }));
  return runHeroPlan(run, {
    task: isCleared ? undefined : { record, ...said, canRetry },
    openCount: openVideoIds(run, pass).length,
    otherCount: clips ? otherVideoIds(run, clips, pass).length : null,
  });
}
const needing = (ids: string[], isLogbookKnown = true) => ({
  match: unmatched({ isLogbookKnown, sure: new Set<string>(), needLook: new Set(ids) }),
  filing: { ...nothingFiled, needsLook: ids.length, autoFiled: 9 },
});
const waitsForAll = (count: number) => ({
  state: { kind: 'look', count, filed: 0, status: null, progress: null },
  opens: 'waiting',
});

it('says how far it is while videos come in, whatever else waits', () => {
  expect(planOf(importRun('copying', { landed: 6 }), { waiting: ['old'] })).toMatchObject({
    state: { kind: 'importing', ...said, progress: { tone: 'active', fraction: expect.any(Number) } },
    opens: 'working',
  });
});

it('freezes the bar while it waits for a signal', () => {
  const run = importRun('waiting', { waitingFor: 'logbook', isOffline: true });
  expect(planOf(run)).toMatchObject({ state: { kind: 'importing', progress: { tone: 'frozen' } }, opens: 'working' });
});

it('counts what needs a look, with the share that has a climb', () => {
  const run = importRun('needs-look', needing(['video-0', 'video-1', 'video-2']));
  const videos = run.videos.map((video, at) => (at < 9 ? { ...video, provenance: 'logbook' as never } : video));
  expect(planOf({ ...run, videos }, { waiting: ['old'] })).toEqual({
    state: { kind: 'look', count: 3, filed: 9, status: null, progress: { fraction: 0.75, tone: 'active' } },
    opens: 'check',
  });
  // An empty bar says nothing.
  expect(planOf(run)).toMatchObject({ state: { kind: 'look', progress: null } });
});

it('asks for the look while it still checks, but never before it knows the logbook', () => {
  expect(planOf(importRun('checking', needing(['video-0'])))).toMatchObject({
    state: { kind: 'look', count: 1, status: 'status' },
    opens: 'check',
  });
  expect(planOf(importRun('matching', needing(['video-0'], false)))).toMatchObject({ state: { kind: 'importing' } });
});

it('has a question in the words of the import', () => {
  const asks = importRun('waiting', { questions: [{ about: 'mobile-data', count: 2 }], waitingFor: 'answer' });
  expect(planOf(asks)).toEqual({ state: { kind: 'question', title: 'title' }, opens: 'check' });
});

it('leaves out what they skipped or left out, and is done when that is all there is', () => {
  const run = importRun('needs-look', needing(['video-0', 'video-1', 'video-2']));
  const waiting = ['video-0', 'video-1', 'video-2'];
  expect(planOf(run, { waiting, skipped: ['video-0'] })).toMatchObject({ state: { kind: 'look', count: 2 } });
  expect(planOf(run, { waiting, skipped: ['video-0'], leftOut: ['video-1', 'video-2'] })).toBe('done');
});

it('counts all that waits once the import itself has no questions', () => {
  const ready = importRun('ready');
  expect(planOf(ready, { waiting: ['old-1', 'old-2', 'old-3'], skipped: ['old-3'] })).toEqual(waitsForAll(2));
  // One of its own that is on its way out of review.
  expect(planOf(ready, { waiting: ['video-0'] })).toBe('done');
  expect(planOf(ready, { waiting: null })).toBeNull();
});

it('asks for the videos of an import that was stopped, as nothing files them any more', () => {
  const run = importRun('stopped', { landed: 8 });
  const waiting = run.videos.flatMap(({ clipId }) => clipId ?? []);
  expect(planOf(run, { waiting })).toEqual(waitsForAll(8));
  expect(planOf(run)).toEqual({ state: { kind: 'ended', ...said, canRetry: false }, opens: 'done' });
});

it('says first that nothing came in', () => {
  const run = importRun('failed', { landed: 0, rest: 'failed' });
  const ended = { state: { kind: 'ended', ...said, canRetry: true }, opens: 'done' };
  expect(planOf(run, { canRetry: true, waiting: ['old'] })).toEqual(ended);
});

it('is still done when its task was cleared, and says no more of one that failed', () => {
  expect(planOf(importRun('ready'), { isCleared: true })).toBe('done');
  const failed = importRun('failed', { landed: 0, rest: 'failed' });
  expect(planOf(failed, { isCleared: true })).toBeNull();
  expect(planOf(failed, { isCleared: true, waiting: ['old'] })).toEqual(waitsForAll(1));
});
