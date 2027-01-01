// @vitest-environment jsdom
// The live card: which import it is about, and that it is not there without one.
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeImportHeroViewProps } from '../HomeImportHeroView';

const phone = vi.hoisted(() => ({
  isLongTasksOn: true,
  archive: null as { key: string } | null,
  run: null as object | null,
  isSettled: true,
  ready: null as { id: string; videoIds: string[] } | null,
  isSummaryKnown: true,
  pass: null as { skipped: Set<string>; leftOut: Set<string> } | null,
  /** Whether a video that waits has a card in Check. */
  hasCards: false,
  isSendsKnown: true,
  heard: new Set<() => void>(),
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
vi.mock('../../../../lib/attempts/import-job-state', () => ({
  useImportJob: () => phone.job,
  isImporting: (job: { phase: string } | null) => job !== null && job.phase !== 'done',
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({
  useArchive: () => phone.archive,
  currentArchive: () => phone.archive,
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: () => {}, remove: () => {} }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') }),
}));
vi.mock('../../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    snapshot: () => phone.run,
    pass: () => phone.pass,
    isResumeSettled: () => phone.isSettled,
    readyImport: () => phone.ready,
    subscribe: (listener: () => void) => {
      phone.heard.add(listener);
      return () => phone.heard.delete(listener);
    },
  },
}));
vi.mock('../../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => phone.isLongTasksOn }));
vi.mock('../../../import-wizard/use-check-context', () => ({
  useCheckContext: () => ({ context: {}, isReading: false }),
}));
vi.mock('../../../../lib/attempts/check-questions/queue', () => ({
  newPass: {},
  buildQueue: (videos: { id: string }[]) => ({
    cards: phone.hasCards ? videos.map(({ id }) => ({ id, videoIds: [id] })) : [],
    unasked: [],
  }),
}));
vi.mock('../../../../lib/long-tasks/adapters/open-imported', () => ({ openImported: phone.open }));
vi.mock('../../../../lib/long-tasks/hooks', () => ({
  useTask: () => phone.record,
  useTaskActions: () => phone.actions,
}));
vi.mock('../../../attempts/open-review', () => ({
  useReviewSummary: () => {
    phone.reads('summary');
    return { ...phone.summary, isKnown: phone.isSummaryKnown };
  },
}));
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
vi.mock('../../../import-wizard/use-run-parts', () => ({ useRunParts: () => [] }));
vi.mock('../../../import-wizard/use-sends-to-post', () => ({
  useSendsToPost: () => ({
    // One of them was deleted since.
    ids: ['one', 'two', 'gone'],
    count: phone.isSendsKnown ? 2 : null,
    clips: phone.waiting,
    covers: phone.sends,
    isKnown: phone.isSendsKnown,
    post: phone.post,
  }),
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
import { hiddenImportCard } from '../../../../lib/attempts/hidden-import-card';
import { HomeImportHero } from '../HomeImportHero';

const clip = (id: string) => ({ id, durationMs: 14_000, coverMs: 0 });
const show = async () => {
  const { rerender } = await act(async () => {
    const screen = render(createElement(HomeImportHero));
    await vi.dynamicImportSettled();
    return screen;
  });
  let visit = 0;
  return {
    again: () => {
      visit += 1;
      return act(async () => rerender(createElement(HomeImportHero, { key: visit })));
    },
  };
};
const tell = () => act(async () => phone.heard.forEach((listener) => listener()));
const tapped = () => phone.track.mock.calls.map(([, sent]) => (sent as { target: string }).target);
const stills = () => screen.queryAllByRole('img').map((still) => still.getAttribute('alt'));

function importIs(run: ImportRun) {
  phone.run = run;
  phone.record = importRunFacts(run, {
    phases: phasesOf(true),
    inTheAir: 0,
    scan: null,
    isKeptRunning: false,
    importTier: { is: 'needs-app-open' },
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

// Its first import takes longer than a render, and it is drawn a moment later.
beforeAll(() => import('../../../import-wizard/HomeRunHero'));
beforeEach(() => {
  phone.archive = { key: 'alex' };
  phone.isLongTasksOn = true;
  phone.isSettled = true;
  phone.ready = null;
  phone.isSummaryKnown = true;
  phone.pass = null;
  phone.hasCards = false;
  phone.isSendsKnown = true;
  hiddenImportCard.forget();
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
  it('draws nothing and reads no videos', async () => {
    await show();
    expect(document.body.textContent).toBe('');
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(phone.reads).not.toHaveBeenCalledWith('clips');
  });

  it.each([
    ['there is no library', () => (phone.archive = null)],
    ['the picker is open', () => importIs({ ...importRun('picking'), picked: 0 })],
    [
      'the last launch can have left one',
      () => {
        phone.isSettled = false;
        phone.summary = { count: 3 };
      },
    ],
  ])('draws nothing while %s', async (_, set) => {
    set();
    await show();
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(phone.reads).not.toHaveBeenCalledWith('clips');
  });
});

describe('after restarting with a finished import', () => {
  beforeEach(() => {
    phone.ready = { id: 'last', videoIds: ['one', 'two'] };
    phone.sends = [clip('one')];
  });

  it('offers the sends, opens Done and respects the ✕', async () => {
    const { again } = await show();
    expect(phone.view?.state).toEqual({ kind: 'done', title: 'wizard.done.saved 2', toPost: 1, places: 2 });
    expect(stills()).toEqual(['one']);
    phone.view?.onPost?.();
    expect(phone.post).toHaveBeenCalledOnce();
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['done', 'home']]);
    await act(async () => phone.view?.onHide?.());
    await again();
    expect(screen.queryByTestId('hero')).toBeNull();
  });

  it('gives review priority and disappears with the last available send', async () => {
    phone.isSummaryKnown = false;
    const { again } = await show();
    expect(screen.queryByTestId('hero')).toBeNull();
    phone.summary = { count: 2 };
    phone.isSummaryKnown = true;
    await again();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 2 });
    phone.summary = { count: 0 };
    phone.isSendsKnown = false;
    await again();
    expect(screen.queryByTestId('hero')).toBeNull();
    phone.isSendsKnown = true;
    await again();
    expect(phone.view?.state).toMatchObject({ kind: 'done', toPost: 1 });
    phone.sends = [];
    await again();
    expect(screen.queryByTestId('hero')).toBeNull();
  });
});

describe('with an import of the wizard', () => {
  it('opens Check from what needs a look, with those videos', async () => {
    importIs(needsLook());
    await show();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 2, filed: 10 });
    expect(stills()).toEqual(['video-2', 'video-3']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['check', 'home']]);
    expect(phone.track.mock.calls).toEqual([['Home Section Tapped', { section: 'jumpBackIn', target: 'importCheck' }]]);
  });

  it('opens Working while videos come in', async () => {
    importIs(importRun('copying', { landed: 1 }));
    await show();
    expect(phone.view?.state.kind).toBe('importing');
    expect(stills()).toEqual(['video-0']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['working', 'home']]);
  });

  it('has no ✕ while it comes in', async () => {
    importIs(importRun('copying', { landed: 1 }));
    await show();
    expect(phone.view?.onHide).toBeUndefined();
    phone.view?.onOpen();
    expect(tapped()).toEqual(['importWorking']);
  });

  it('is done once they skipped or left out the rest', async () => {
    importIs(needsLook());
    await show();
    phone.pass = { skipped: new Set(['video-2']), leftOut: new Set(['video-3']) };
    await tell();
    expect(phone.view?.state.kind).toBe('done');
  });

  it('offers the sends once it is done', async () => {
    phone.waiting = [];
    phone.sends = [clip('video-3')];
    importIs(importRun('ready'));
    await show();
    expect(phone.view?.state).toEqual({ kind: 'done', title: 'wizard.done.saved 2', toPost: 1, places: 2 });
    expect(stills()).toEqual(['video-3']);
    phone.view?.onPost?.();
    expect(phone.post).toHaveBeenCalledOnce();
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([['done', 'home']]);
    expect(tapped()).toEqual(['post', 'importDone']);
  });

  it('says how many sends there are only once that is known', async () => {
    phone.waiting = [];
    phone.isSendsKnown = false;
    importIs(importRun('ready'));
    await show();
    expect(phone.view?.state).toEqual({ kind: 'done', title: 'attempts.import', toPost: null, places: 3 });
    expect(stills()).toEqual([]);
  });

  it('keeps the sends when the activity sheet clears its finished task, until its own ✕', async () => {
    phone.waiting = [];
    phone.sends = [clip('video-3')];
    const clear = vi.fn();
    phone.actions = { clear };
    importIs(importRun('ready'));
    const { again } = await show();
    phone.record = undefined;
    phone.actions = {};
    await again();
    expect(phone.view?.state).toMatchObject({ kind: 'done', toPost: 1 });
    phone.actions = { clear };
    await again();
    await act(async () => phone.view?.onHide?.());
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(clear).toHaveBeenCalledOnce();
    expect(tapped()).toEqual(['importHide']);
  });

  it.each([
    ['done, with videos of an earlier one', importRun('ready'), ['old-1', 'old-2']],
    ['stopped, with its own', importRun('stopped', { landed: 2 }), ['video-0', 'video-1']],
  ])('counts what waits after an import that is %s', async (_, run, waiting) => {
    phone.waiting = waiting.map(clip);
    importIs(run);
    await show();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 2 });
    expect(stills()).toEqual(waiting);
    phone.view?.onOpen();
    // Without a step, which would open the last import alone.
    expect(phone.open.mock.calls).toEqual([[undefined, 'home']]);
    expect(tapped()).toEqual(['importCheck']);
  });

  it('goes with its ✕ until the next import, whatever still waits', async () => {
    importIs(needsLook());
    const { again } = await show();
    await act(async () => phone.view?.onHide?.());
    expect(screen.queryByTestId('hero')).toBeNull();
    // It is over, or not known any more after a restart.
    phone.summary = { count: 3 };
    importIs(importRun('ready'));
    await again();
    expect(screen.queryByTestId('hero')).toBeNull();
    phone.run = null;
    await again();
    expect(screen.queryByTestId('hero')).toBeNull();
    importIs({ ...needsLook(), id: 'next' });
    await again();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 2 });
    expect(screen.queryByTestId('hero')).not.toBeNull();
  });

  it('tries again through its task', async () => {
    const retry = vi.fn();
    phone.actions = { retry, clear: vi.fn() };
    importIs(importRun('failed', { landed: 0, rest: 'failed' }));
    await show();
    expect(phone.view).toMatchObject({ state: { kind: 'ended', canRetry: true } });
    phone.view?.onRetry?.();
    expect(retry).toHaveBeenCalledOnce();
    expect(tapped()).toEqual(['importRetry']);
  });

  it.each([
    [true, 'check'],
    [false, 'working'],
  ])('waits for the logbook, with questions: %s', async (hasCards, step) => {
    phone.hasCards = hasCards;
    importIs(importRun('waiting', { waitingFor: 'logbook', isOffline: true }));
    await show();
    // No count: without the logbook it is not to be trusted.
    expect(phone.view?.state).toMatchObject({ kind: 'importing', canCheck: hasCards });
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([[step, 'home']]);
  });
});

describe('with videos in review and no import', () => {
  it('counts them once it is known that the last launch left no import', async () => {
    phone.summary = { count: 3 };
    phone.isSettled = false;
    await show();
    expect(screen.queryByTestId('hero')).toBeNull();
    phone.isSettled = true;
    await tell();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 3 });
    await act(async () => phone.view?.onHide?.());
    expect(screen.queryByTestId('hero')).toBeNull();
  });

  it('starts anew for another account', async () => {
    phone.summary = { count: 3 };
    const { again } = await show();
    await act(async () => phone.view?.onHide?.());
    phone.archive = { key: 'sam' };
    phone.summary = { count: 1 };
    await again();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 1 });
  });

  it('opens the review of all of them', async () => {
    phone.summary = { count: 3 };
    await show();
    expect(phone.view?.state).toEqual({ kind: 'look', count: 3, filed: 0, status: null, progress: null });
    expect(stills()).toEqual(['video-0', 'video-2', 'video-3']);
    phone.view?.onOpen();
    expect(phone.open.mock.calls).toEqual([[undefined, 'home']]);
  });

  it('stays while others come in where nothing else on Home says so', async () => {
    phone.summary = { count: 3 };
    phone.job = { phase: 'importing' };
    phone.isLongTasksOn = false;
    await show();
    expect(phone.view?.state).toMatchObject({ kind: 'look', count: 3 });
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
