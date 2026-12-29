import { beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  archive: null as object | null,
  job: null as { phase: string; slots: object[] } | null,
  isWizardOn: false,
  run: null as object | null,
}));
const showReview = vi.hoisted(() => vi.fn());
const openAllVideos = vi.hoisted(() => vi.fn());
vi.mock('../../../../components/attempts/open-review', () => ({ showReview }));
vi.mock('../../../../components/attempts/open-attempts', () => ({ openAllVideos }));
vi.mock('../../../attempts/ending-scan-engine', () => ({ endingScan: { hasReview: () => false } }));
vi.mock('../../../attempts/import-pipeline/flag', () => ({ isImportWizardOn: () => app.isWizardOn }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({ importPipeline: { snapshot: () => app.run } }));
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
  app.isWizardOn = false;
  app.run = null;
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
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'check');
  app.archive = library(0);
  await openImported('done');
  expect(showReview).toHaveBeenCalledOnce();
  expect(openAllVideos).toHaveBeenCalledWith('alex');
});

it('opens the last page of an import that has one, also with nothing left to look at', async () => {
  app.run = {};
  await openImported('done');
  expect(showReview).not.toHaveBeenCalled();
  app.isWizardOn = true;
  await openImported('done');
  expect(showReview).toHaveBeenCalledWith(app.archive, false, 'done');
  app.run = null;
  await openImported('done');
  expect(showReview).toHaveBeenCalledOnce();
});

it('opens nothing for somebody who signed out', async () => {
  app.archive = library(2, false);
  await openImported();
  app.archive = null;
  await openImported();
  expect(showReview).not.toHaveBeenCalled();
  expect(openAllVideos).not.toHaveBeenCalled();
});
