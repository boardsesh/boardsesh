// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImportRun } from '../../../lib/attempts/import-pipeline/state';
import type { Archive } from '../../../lib/attempts/use-archive';

type Container = { children?: ReactNode };
type Last = { line: string; onUndo: () => boolean };
const app = vi.hoisted(() => ({
  run: null as object | null,
  isPicking: false,
  isTaken: false,
  cards: null as number | null,
  again: vi.fn(),
  startCheck: vi.fn(),
  isReading: false,
  hold: null as string | null,
  detour: null as object | null,
  isAboutRun: vi.fn(),
  awake: vi.fn(),
  questions: vi.fn(),
  last: null as object | null,
  counted: vi.fn(),
  asking: vi.fn(),
  ask: vi.fn(),
}));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: Container) => <div>{children}</div> },
  FadeIn: { duration: () => undefined },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: ({ children }: Container) => <>{children}</> }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: app.awake }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../EmptyState', () => ({ EmptyState: ({ title }: { title: string }) => <p>{title}</p> }));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: Container) => <>{children}</> }));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../attempts/open-review', () => ({ holdWizard: () => () => {} }));
vi.mock('../../attempts/use-spoken-place', () => ({ useSpokenPlace: vi.fn() }));
vi.mock('../CheckDetours', () => ({ CheckDetour: () => <p>detour</p> }));
vi.mock('../CheckStep', () => ({ CheckStep: () => <p>check</p> }));
vi.mock('../PickIntro', () => ({ PickIntro: () => <p>intro</p> }));
vi.mock('../WorkingStep', () => ({
  WorkingStep: ({ notice }: { notice: string | null }) => <p>{['working', notice].filter(Boolean).join(' ')}</p>,
}));
vi.mock('../DoneView', () => ({
  DoneView: ({ onCheck, notice, last }: { onCheck: () => void; notice: string | null; last: Last | null }) => (
    <>
      <button onClick={onCheck}>done</button>
      {last ? <button onClick={last.onUndo}>{last.line}</button> : null}
      <p>{notice}</p>
    </>
  ),
}));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: vi.fn() }));
vi.mock('../use-check-text', () => ({ useCheckText: () => () => '' }));
vi.mock('../use-last-answer', () => ({ useLastAnswer: () => app.last }));
vi.mock('../use-count-steps', () => ({ useCountSteps: app.counted }));
vi.mock('../../attempts/use-run-questions', () => ({ useRunQuestions: app.questions }));
vi.mock('../use-import-run', () => ({ useCheckHold: () => app.hold }));
vi.mock('../../attempts/use-import-run', () => ({ useImportRun: () => app.run }));
vi.mock('../use-wizard-pick', () => ({
  useWizardPick: () => ({ gate: { step: null }, isPicking: app.isPicking, isTaken: app.isTaken, problem: null }),
}));
vi.mock('../use-done', () => ({ useDone: () => ({ saved: 0, notice: null, sheet: null, isReading: app.isReading }) }));
vi.mock('../use-check', () => ({
  useCheck: ({ isAboutRun, isAsking }: { isAboutRun: boolean; isAsking: boolean }) => {
    app.isAboutRun(isAboutRun);
    app.asking(isAsking);
    return {
      cardCount: app.cards,
      card: app.cards ? { id: 'card', type: 'which-climb', videoIds: [], question: { key: '' } } : undefined,
      waiting: [],
      context: { matches: new Map(), logs: new Map() },
      detour: app.detour,
      again: app.again,
    };
  },
}));
vi.mock('../../../lib/attempts/ending-scan-engine', () => ({ endingScan: { start: app.startCheck } }));
vi.mock('../../../lib/attempts/import-wizard/leftover-turns', () => ({ leftoverTurns: { ask: app.ask } }));
vi.mock('../../../lib/attempts/check-questions/read-videos', () => ({ readVideos: () => [] }));

import { ImportWizard, type ImportWizardProps } from '../ImportWizard';

const archive = { current: () => true } as unknown as Archive;
const runOf = (phase: ImportRun['phase']) => ({ id: 'run', phase, picked: 2, questions: [], filing: { autoFiled: 1 } });
const ui = (over: Partial<ImportWizardProps> = {}) => (
  <ImportWizard archive={archive} mode="add" surface="logbook" focused onClose={() => {}} {...over} />
);
const shows = (text: string) => expect(screen.getByText(text)).toBeTruthy();

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(app, {
    run: null,
    isPicking: false,
    isTaken: false,
    cards: null,
    detour: null,
    isReading: false,
    hold: null,
    last: null,
  });
});
afterEach(cleanup);

it('goes from the videos coming in to the questions to the end', () => {
  app.run = runOf('copying');
  const wizard = render(ui());
  shows('working');
  Object.assign(app, { run: runOf('needs-look'), cards: 1 });
  wizard.rerender(ui());
  shows('check');
  // The run files the last answer. That is no reason to go back.
  Object.assign(app, { run: runOf('ready'), cards: 0 });
  wizard.rerender(ui());
  shows('done');
  Object.assign(app, { run: runOf('needs-look'), cards: 1 });
  wizard.rerender(ui());
  shows('done');
  app.again.mockReturnValueOnce(new Set(['waiting']));
  fireEvent.click(screen.getByText('done'));
  expect(app.again).toHaveBeenCalledOnce();
  // Only a tap like this one lifts a Stop of the check, also one from before a restart.
  expect(app.startCheck).toHaveBeenCalledWith('import', { retryCloud: new Set(['waiting']) });
  expect(app.ask).toHaveBeenCalledOnce();
  shows('check');
});

it('keeps a question on screen while the run goes on around it', () => {
  Object.assign(app, { run: runOf('checking'), cards: 2 });
  const wizard = render(ui({ mode: 'resume', step: 'check' }));
  shows('check');
  Object.assign(app, { run: runOf('waiting'), cards: 1 });
  wizard.rerender(ui({ mode: 'resume', step: 'check' }));
  shows('check');
});

it('opens on the step of a message, also when it is open already', () => {
  Object.assign(app, { run: runOf('ready'), cards: 0 });
  const wizard = render(ui({ mode: 'resume', step: 'done' }));
  shows('done');
  Object.assign(app, { run: runOf('needs-look'), cards: 1 });
  act(() => wizard.rerender(ui({ mode: 'resume', step: 'done', asked: 'check' })));
  shows('check');
});

it('opens the last page of an import from before a restart, and stays there when Undo brings its run back', () => {
  Object.assign(app, { isReading: true });
  const last = ui({ mode: 'resume', step: 'done' });
  const wizard = render(last);
  shows('wizard.done.reading');
  Object.assign(app, { isReading: false, cards: 0 });
  wizard.rerender(ui({ mode: 'resume', step: 'done' }));
  shows('done');
  Object.assign(app, { run: runOf('matching'), cards: null });
  wizard.rerender(ui({ mode: 'resume', step: 'done' }));
  shows('done');
});

it.each([runOf('ready'), null])('says why the check waits in Low Power Mode, with and without a run', (run) => {
  Object.assign(app, { run, hold: 'low-power', cards: 0 });
  render(ui({ mode: 'resume', step: 'done' }));
  shows('wizard.done.lowPower');
});

it('says that an import was at work already', () => {
  Object.assign(app, { run: runOf('linking'), isTaken: true });
  render(ui());
  shows('working wizard.working.running');
});

it('asks about everything that waits from "Needs a look", and only about the import otherwise', () => {
  Object.assign(app, { run: runOf('ready'), cards: 1 });
  render(ui({ mode: 'resume' }));
  expect(app.isAboutRun).toHaveBeenLastCalledWith(false);
  shows('check');
  cleanup();
  render(ui({ mode: 'resume', step: 'check' }));
  expect(app.isAboutRun).toHaveBeenLastCalledWith(true);
});

it('keeps the screen on only while videos come in', () => {
  app.run = runOf('copying');
  const wizard = render(ui());
  expect(app.awake).toHaveBeenLastCalledWith(true, 'video-import');
  app.run = runOf('waiting');
  wizard.rerender(ui());
  expect(app.awake).toHaveBeenLastCalledWith(false, 'video-import');
});

it('keeps the climb picker open when the run answers its question meanwhile', () => {
  Object.assign(app, { run: runOf('needs-look'), cards: 1, detour: { is: 'climbs' } });
  const wizard = render(ui({ mode: 'resume', step: 'check' }));
  shows('detour');
  Object.assign(app, { run: runOf('ready'), cards: 0 });
  wizard.rerender(ui({ mode: 'resume', step: 'check' }));
  shows('detour');
});

it('no longer says what went wrong once the run moves on', () => {
  app.run = runOf('waiting');
  const wizard = render(ui());
  act(() => {
    app.questions.mock.lastCall![2]('did not work');
  });
  shows('working did not work');
  app.run = runOf('waiting');
  wizard.rerender(ui());
  shows('working did not work');
  app.run = runOf('copying');
  wizard.rerender(ui());
  shows('working');
});

it('goes back to the question when they take the last answer back at the end', () => {
  const onUndo = vi.fn(() => {
    app.cards = 1;
    return true;
  });
  Object.assign(app, { run: runOf('ready'), cards: 0, last: { line: 'Last answer: Attempt', onUndo } });
  render(ui({ mode: 'resume', step: 'done' }));
  fireEvent.click(screen.getByText('Last answer: Attempt'));
  expect(onUndo).toHaveBeenCalledOnce();
  shows('check');
});

it('stays on the last page when the tap took nothing back', () => {
  const last = { line: 'Last answer: Attempt', onUndo: () => false };
  Object.assign(app, { run: runOf('needs-look'), cards: 1, last });
  render(ui({ mode: 'resume', step: 'done' }));
  fireEvent.click(screen.getByText('Last answer: Attempt'));
  shows('done');
});

it('looks for tries only while the questions are on screen', () => {
  Object.assign(app, { run: runOf('needs-look'), cards: 1 });
  const wizard = render(ui({ mode: 'resume', step: 'check' }));
  expect(app.asking).toHaveBeenLastCalledWith(true);
  wizard.rerender(ui({ mode: 'resume', step: 'check', focused: false }));
  expect(app.asking).toHaveBeenLastCalledWith(false);
});
