import { expect, it } from 'vitest';
import {
  noProgress,
  nothingFiled,
  unmatched,
  type ImportRun,
  type RunVideo,
  type RunVideoState,
} from '../../import-pipeline/state';
import { gridColumns, runItems } from '../run-items';

const video = (state: RunVideoState, over: Partial<RunVideo> = {}): RunVideo => ({
  state,
  clipId: null,
  assetId: null,
  problem: null,
  cause: null,
  provenance: null,
  ...over,
});
const runOf = (videos: RunVideo[], over: Partial<ImportRun> = {}): ImportRun => ({
  id: 'run',
  startedAt: 0,
  phase: 'copying',
  picked: videos.length,
  progress: noProgress,
  videos,
  copies: {},
  questions: [],
  waitingFor: null,
  match: null,
  check: null,
  isReduced: false,
  isOffline: false,
  filing: nothingFiled,
  sessionId: null,
  preset: null,
  ...over,
});
const looks = (run: ImportRun, fraction: number | null = null) =>
  runItems(run, () => fraction).map(({ look, progress }) => [look, progress]);

it('has a ring for each video, from the queue to filed', () => {
  const videos = [
    video('unlanded'),
    video('landed', { clipId: 'a' }),
    video('landed', { clipId: 'b', provenance: 'auto' }),
    video('repeat', { clipId: 'c' }),
    video('held'),
    video('failed'),
    video('left-out'),
  ];
  expect(looks(runOf(videos))).toEqual([
    ['queued', null],
    ['running', 0.6],
    ['done', 1],
    ['done', 1],
    ['waiting', null],
    ['failed', null],
    ['failed', null],
  ]);
});

it('follows a video on its way in, and never past what is left to do for it', () => {
  expect(looks(runOf([video('unlanded')]), 0.5)).toEqual([['running', 0.3]]);
  expect(looks(runOf([video('unlanded')], { phase: 'stopped' }), 0.5)).toEqual([['queued', null]]);
});

it('is through with a video that has a question', () => {
  const match = unmatched({ isLogbookKnown: true, sure: new Set(), needLook: new Set(['a']) });
  const run = runOf([video('landed', { clipId: 'a' }), video('landed', { clipId: 'b' })], { phase: 'checking', match });
  expect(looks(run)).toEqual([
    ['done', 1],
    ['running', 0.6],
  ]);
});

it('keeps a few videos big and fits more on a wide page', () => {
  expect([1, 2, 4, 12].map((count) => gridColumns(count, 390))).toEqual([1, 2, 2, 3]);
  expect(gridColumns(12, 672)).toBe(4);
  expect(gridColumns(0, 390)).toBe(1);
});
