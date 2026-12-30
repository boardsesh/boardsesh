// @vitest-environment jsdom
// The live card: which import it is about, and that it is not there without one.
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeImportHeroViewProps } from '../HomeImportHeroView';

const phone = vi.hoisted(() => ({
  isWizardOn: true,
  archive: null as object | null,
  run: null as object | null,
  record: undefined as object | undefined,
  actions: {} as Record<string, () => void>,
  summary: { count: 0 },
  job: null as { phase: string } | null,
  waiting: [] as { id: string }[],
  sends: [] as { id: string }[],
  reads: vi.fn(),
  track: vi.fn(),
  open: vi.fn(),
  post: vi.fn(),
  view: null as HomeImportHeroViewProps | null,
}));
vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('../../../../lib/analytics', () => ({ track: phone.track }));
vi.mock('../../../../lib/attempts/import-pipeline/flag', () => ({ isImportWizardOn: () => phone.isWizardOn }));
vi.mock('../../../../lib/attempts/import-job-state', () => ({
  useImportJob: () => phone.job,
  isImporting: (job: { phase: string } | null) => job !== null && job.phase !== 'done',
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../../lib/long-tasks/adapters/open-imported', () => ({ openImported: phone.open }));
vi.mock('../../../../lib/long-tasks/hooks', () => ({
  useTask: () => phone.record,
  useTaskActions: () => phone.actions,
}));
vi.mock('../../../attempts/open-review', () => ({
  useReviewSummary: () => {
    phone.reads('summary');
    return phone.summary;
  },
}));
vi.mock('../../../attempts/use-import-run', () => ({ useImportRun: () => phone.run }));
vi.mock('../../../attempts/use-waiting-clips', () => ({
  useWaitingClips: () => {
    phone.reads('clips');
    return { clips: phone.waiting };
  },
}));
vi.mock('../../../attempts/AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string } }) => createElement('img', { alt: attempt.id }),
}));
vi.mock('../../../task-progress/task-words', () => ({
  useTaskWords: () => ({ title: () => 'title', status: () => 'status' }),
}));
vi.mock('../../../import-wizard/use-sends-to-post', () => ({
  useSendsToPost: () => ({ ids: [], clips: phone.waiting, covers: phone.sends, post: phone.post }),
}));
vi.mock('../HomeImportHeroView', () => ({
  HomeImportHeroView: (props: HomeImportHeroViewProps) => {
    phone.view = props;
    return createElement('div', { 'data-testid': 'hero' }, props.stills as ReactNode);
  },
}));

import { importRun } from '../../../../dev/fixtures/import-run';
import { nothingFiled, phasesOf, unmatched, type ImportRun } from '../../../../lib/attempts/import-pipeline/state';
import { importRunFacts } from '../../../../lib/long-tasks/adapters/import-run-record';
import { HomeImportHero } from '../HomeImportHero';

const clip = (id: string) => ({ id, durationMs: 14_000, coverMs: 0 });
const show = () =>
  act(async () => {
    render(createElement(HomeImportHero));
    await vi.dynamicImportSettled();
  });
const stills = () => screen.queryAllByRole('img').map((still) => still.getAttribute('alt'));

function importIs(run: ImportRun) {
  phone.run = run;
  phone.record = importRunFacts(run, {
    phases: phasesOf(true),
    inTheAir: 0,
    scan: null,
    isKeptRunning: false,
    isAway: false,
    canRetry: false,
    goesOnLater: false,
  });
}
const needsLook = () =>
  importRun('needs-look', {
    match: unmatched({ isLogbookKnown: true, sure: new Set<string>(), needLook: new Set(['video-2', 'video-3']) }),
    filing: { ...nothingFiled, needsLook: 2, autoFiled: 10 },
  });

beforeEach(() => {
  phone.isWizardOn = true;
  phone.archive = { owner: 'alex' };
  phone.run = null;
  phone.record = undefined;
  phone.actions = {};
  phone.summary = { count: 0 };
  phone.job = null;
  phone.waiting = ['video-0', 'video-2', 'video-3'].map(clip);
  phone.sends = [];
  phone.view = null;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('without an import', () => {
  it('draws nothing and reads nothing', async () => {
    await show();
    expect(document.body.textContent).toBe('');
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(phone.reads).not.toHaveBeenCalled();
  });

  it.each([
    ['there is no library', () => (phone.archive = null)],
    ['the picker is open', () => importIs({ ...importRun('picking'), picked: 0 })],
    [
      'its task was cleared',
      () => {
        importIs(importRun('ready'));
        phone.record = undefined;
      },
    ],
  ])('draws nothing while %s', async (_, set) => {
    set();
    await show();
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(phone.reads).not.toHaveBeenCalled();
  });
});

describe('with an import of the wizard', () => {
  it('opens Check from what needs a look, with those videos', async () => {
    importIs(needsLook());
    await show();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 2, filed: 10 });
    expect(phone.view?.onHide).toBeUndefined();
    expect(stills()).toEqual(['video-2', 'video-3']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['check', 'home']]);
    expect(phone.track.mock.calls).toEqual([['Home Section Tapped', { section: 'jumpBackIn', target: 'import' }]]);
  });

  it('opens Working while videos come in', async () => {
    importIs(importRun('copying', { landed: 1 }));
    await show();
    expect(phone.view?.state.kind).toBe('importing');
    expect(stills()).toEqual(['video-0']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['working', 'home']]);
  });

  it('offers the sends once it is done, and goes with its task', async () => {
    const clear = vi.fn();
    phone.actions = { clear };
    phone.sends = [clip('video-3')];
    importIs(importRun('ready'));
    await show();
    expect(phone.view?.state).toEqual({ kind: 'done', title: 'title', toPost: 1 });
    expect(stills()).toEqual(['video-3']);
    phone.view?.onPost?.();
    expect(phone.post).toHaveBeenCalledOnce();
    expect(phone.track.mock.calls).toEqual([['Home Section Tapped', { section: 'jumpBackIn', target: 'post' }]]);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['done', 'home']]);
    expect(phone.view?.onHide).toBe(clear);
  });

  it('tries again through its task', async () => {
    const retry = vi.fn();
    phone.actions = { retry, clear: vi.fn() };
    importIs(importRun('failed', { landed: 0, rest: 'failed' }));
    await show();
    expect(phone.view).toMatchObject({ state: { kind: 'ended', canRetry: true }, onRetry: retry });
    expect(phone.view?.onHide).toBe(phone.actions.clear);
  });
});

describe('with the flag off', () => {
  beforeEach(() => {
    phone.isWizardOn = false;
  });

  it('counts what waits in review', async () => {
    phone.summary = { count: 3 };
    await show();
    expect(phone.view?.state).toEqual({ kind: 'look', count: 3, filed: 0, status: null, progress: null });
    expect(stills()).toEqual(['video-0', 'video-2', 'video-3']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['check', 'home']]);
  });

  it.each([
    ['nothing waits', 0, null],
    ['they still come in, which "Running now" says', 3, { phase: 'importing' }],
  ])('draws nothing while %s', async (_, count, job) => {
    phone.summary = { count };
    phone.job = job;
    await show();
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(phone.reads).not.toHaveBeenCalledWith('clips');
  });
});
