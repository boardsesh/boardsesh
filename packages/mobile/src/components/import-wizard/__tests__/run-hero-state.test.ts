import { expect, it, vi } from 'vitest';
import type { TaskRecord } from '@boardsesh/long-tasks';

vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({ importPipeline: {} }));
vi.mock('../../../lib/attempts/ending-scan-engine', () => ({}));

import { importRun } from '../../../dev/fixtures/import-run';
import { nothingFiled, phasesOf, unmatched, type ImportRun } from '../../../lib/attempts/import-pipeline/state';
import { importRunFacts, type RunSurroundings } from '../../../lib/long-tasks/adapters/import-run-record';
import { heroVideoIds, runHeroState } from '../run-hero-state';

const around: RunSurroundings = {
  phases: phasesOf(true),
  inTheAir: 0,
  scan: null,
  isKeptRunning: false,
  isAway: false,
  canRetry: false,
  goesOnLater: false,
};
const said = { title: 'title', status: 'status' };
const recordOf = (run: ImportRun): TaskRecord => ({ ...importRunFacts(run, around), owner: 'alex', updatedAt: 1 });
const stateOf = (run: ImportRun, canRetry = false) => runHeroState(run, recordOf(run), said, canRetry);
const needing = (ids: string[], isLogbookKnown = true) => ({
  match: unmatched({ isLogbookKnown, sure: new Set<string>(), needLook: new Set(ids) }),
  filing: { ...nothingFiled, needsLook: ids.length, autoFiled: 9 },
});

it('says how far it is while videos come in', () => {
  expect(stateOf(importRun('copying', { landed: 6 }))).toMatchObject({
    kind: 'importing',
    ...said,
    progress: { tone: 'active', fraction: expect.any(Number) },
  });
});

it('freezes the bar while it waits for a signal', () => {
  const run = importRun('waiting', { waitingFor: 'logbook', isOffline: true });
  expect(stateOf(run)).toMatchObject({ kind: 'importing', progress: { tone: 'frozen' } });
});

it('counts what needs a look, with the share that has a climb', () => {
  const run = importRun('needs-look', needing(['video-0', 'video-1', 'video-2']));
  const videos = run.videos.map((video, at) => (at < 9 ? { ...video, provenance: 'logbook' as never } : video));
  expect(stateOf({ ...run, videos })).toEqual({
    kind: 'look',
    count: 3,
    filed: 9,
    status: null,
    progress: { fraction: 0.75, tone: 'active' },
  });
  // An empty bar says nothing.
  expect(stateOf(run)).toMatchObject({ kind: 'look', progress: null });
});

it('asks for the look while it still checks, but never before it knows the logbook', () => {
  expect(stateOf(importRun('checking', needing(['video-0'])))).toMatchObject({
    kind: 'look',
    count: 1,
    status: 'status',
  });
  expect(stateOf(importRun('matching', needing(['video-0'], false)))).toMatchObject({ kind: 'importing' });
});

it('has a question, and videos that were left out, in the words of the import', () => {
  const asks = importRun('waiting', { questions: [{ about: 'mobile-data', count: 2 }], waitingFor: 'answer' });
  expect(stateOf(asks)).toEqual({ kind: 'question', title: 'title' });
  expect(stateOf(importRun('needs-look', { landed: 9, rest: 'left-out' }))).toEqual({
    kind: 'question',
    title: 'title',
  });
});

it('is over once it failed or was stopped', () => {
  expect(stateOf(importRun('failed', { landed: 0, rest: 'failed' }), true)).toEqual({
    kind: 'ended',
    ...said,
    canRetry: true,
  });
  expect(stateOf(importRun('stopped', { landed: 4 }))).toMatchObject({ kind: 'ended', canRetry: false });
});

it('shows the videos to look at, else those that came in', () => {
  const run = importRun('needs-look', needing(['video-7']));
  expect(heroVideoIds(run, 'look')).toEqual(['video-7']);
  expect(heroVideoIds(run, 'question')).toHaveLength(12);
  expect(heroVideoIds({ ...run, match: null }, 'look')).toHaveLength(12);
});
