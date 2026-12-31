import { beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  archive: null as object | null,
  job: null as { phase: string; slots: object[] } | null,
  run: null as object | null,
  filed: [] as object[],
  ready: null as object | null,
}));
const showReview = vi.hoisted(() => vi.fn());
const openAllVideos = vi.hoisted(() => vi.fn());
vi.mock('../../../../components/attempts/open-review', () => ({ showReview }));
vi.mock('../../../../components/attempts/open-attempts', () => ({ openAllVideos }));
vi.mock('../../../attempts/ending-scan-engine', () => ({ endingScan: { hasReview: () => false } }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({
  importPipeline: { snapshot: () => app.run, readyImport: () => app.ready, filedForYou: async () => app.filed },
}));
vi.mock('../../../attempts/use-archive', () => ({ currentArchive: () => app.archive }));
vi.mock('../../../attempts/import-job-state', async (load) => ({
  ...(await load<typeof import('../../../attempts/import-job-state')>()),
  importJob: () => app.job,
}));

import { openImported } from '../open-imported';

const library = (count: number, isCurrent = true) => ({
  owner: 'alex',
  current: () => isCurrent,
  reviewSummary: async () => ({ count, bytes: 0 }),
});

beforeEach(() => {
  vi.clearAllMocks();
  app.archive = library(0);
  app.job = null;
  app.run = null;
  app.filed = [];
  app.ready = null;
});

it('opens the review while videos come in, wait there or did not come', async () => {
  app.job = { phase: 'importing', slots: [{}] };
  await openImported();
  app.job = { phase: 'done', slots: [{}] };
  await openImported();
  app.job = null;
  app.archive = library(2);
  await openImported();
  expect(showReview).toHaveBeenCalledTimes(3);
  expect(openAllVideos).not.toHaveBeenCalled();
});

it('opens Your videos once they are all sorted: an empty review would open Photos', async () => {
  await openImported();
  expect(openAllVideos).toHaveBeenCalledWith('alex');
  expect(showReview).not.toHaveBeenCalled();
});

it('says which step of an import to open, unless nothing is left to show there', async () => {
  app.archive = library(2);
  await openImported('check');
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'check', 'library');
  app.archive = library(0);
  await openImported('done');
  expect(showReview).toHaveBeenCalledOnce();
  expect(openAllVideos).toHaveBeenCalledWith('alex');
});

it('says where it was opened from', async () => {
  app.archive = library(2);
  await openImported('check', 'home');
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'check', 'home');
});

it('opens the last page of an import that has one, also with nothing left to look at', async () => {
  app.run = {};
  await openImported('done');
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'done', 'library');
  app.run = null;
  await openImported('done');
  expect(showReview).toHaveBeenCalledOnce();
});

it.each(['done', 'check'] as const)(
  'has the last page after a restart while Undo has something, from %s',
  async (step) => {
    app.filed = [{ id: 'a' }];
    await openImported(step);
    expect(showReview).toHaveBeenCalledWith(app.archive, false, 'done', 'library');
    expect(openAllVideos).not.toHaveBeenCalled();
  },
);

it('opens Done from Home when the climber answered every question before restarting', async () => {
  app.ready = { id: 'last', videoIds: ['one'] };
  await openImported('done', 'home');
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'done', 'home');
  expect(openAllVideos).not.toHaveBeenCalled();
});

it('opens Your videos once nothing can be taken back', async () => {
  await openImported('done');
  expect(openAllVideos).toHaveBeenCalledOnce();
  expect(showReview).not.toHaveBeenCalled();
});

it('opens nothing for somebody who signed out', async () => {
  app.archive = library(2, false);
  await openImported();
  app.archive = null;
  await openImported();
  expect(showReview).not.toHaveBeenCalled();
  expect(openAllVideos).not.toHaveBeenCalled();
});
