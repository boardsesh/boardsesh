// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ImportRun, PipelineQuestion } from '../../../lib/attempts/import-pipeline/state';
import type { Archive } from '../../../lib/attempts/use-archive';

const app = vi.hoisted(() => ({
  start: vi.fn(),
  answer: vi.fn(async (_reply: unknown) => {}),
  pass: vi.fn(async (): Promise<unknown> => 'library'),
  choose: vi.fn(async (_question: unknown): Promise<string> => 'wait'),
  live: null as object | null,
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: { start: app.start, answer: app.answer, snapshot: () => app.live },
}));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: vi.fn() }));
vi.mock('../../../providers/dialog-provider', () => ({ useChoose: () => app.choose }));
vi.mock('../../attempts/use-import-gate', () => {
  const gate = { step: null, pass: app.pass };
  return { useImportGate: () => gate };
});
vi.mock('../../attempts/open-intake', () => ({
  openIntake: vi.fn(),
  hadNoRoom: async () => false,
  hadNoPicker: () => true,
}));

import { useRunQuestions } from '../../attempts/use-run-questions';
import { useWizardPick } from '../use-wizard-pick';

const archive = { current: () => true } as unknown as Archive;
const runOf = (id: string, phase: ImportRun['phase'], over = {}) =>
  ({ id, phase, picked: 3, questions: [], ...over }) as unknown as ImportRun;
const onClose = vi.fn();
const settle = () => act(async () => {});
function open(run: ImportRun | null, mode: 'add' | 'resume' = 'add') {
  const intent = { archive, mode, surface: 'logbook' } as const;
  return renderHook(({ run: now }) => useWizardPick({ intent, run: now, isInFront: true, onClose }), {
    initialProps: { run },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  app.live = null;
  app.pass.mockResolvedValue('library');
});

it('opens the picker by itself, and is through with it as soon as something was picked', async () => {
  let finish = (_outcome: string) => {};
  app.start.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const pick = open(runOf('before', 'ready'));
  await settle();
  expect(app.start).toHaveBeenCalledOnce();
  // Still the one from before.
  expect(pick.result.current.isPicking).toBe(true);
  pick.rerender({ run: runOf('new', 'copying') });
  expect(pick.result.current.isPicking).toBe(false);
  await act(async () => finish('started'));
  expect(onClose).not.toHaveBeenCalled();
});

it('shows the import that is at work instead of a second one', async () => {
  const pick = open(runOf('one', 'copying'));
  await settle();
  expect(app.start).not.toHaveBeenCalled();
  expect(pick.result.current).toMatchObject({ isTaken: true, isPicking: false });
});

it('closes when they pick nothing, or leave before the picker', async () => {
  app.start.mockResolvedValue('dismissed');
  open(null);
  await settle();
  expect(onClose).toHaveBeenCalledOnce();
  app.pass.mockResolvedValue(null);
  app.start.mockClear();
  open(null);
  await settle();
  expect(app.start).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('says that the picker did not open, and tries again', async () => {
  app.start.mockRejectedValueOnce(new Error('none')).mockResolvedValue('started');
  const pick = open(null);
  await settle();
  expect(pick.result.current.problem).toBe('bulk.arriving.noPicker');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => pick.result.current.again());
  expect(pick.result.current).toMatchObject({ problem: null, isPicking: false });
});

it('opens no picker for "Needs a look"', async () => {
  const pick = open(null, 'resume');
  await settle();
  expect(app.start).not.toHaveBeenCalled();
  expect(pick.result.current.isPicking).toBe(false);
});

const data: PipelineQuestion = { about: 'mobile-data', count: 3 };
const access: PipelineQuestion = { about: 'photos-access', count: 2 };

it('asks each question of a run once, in a dialog, and hands the answer on', async () => {
  const problem = vi.fn();
  app.live = { id: 'one' };
  const first = runOf('one', 'waiting', { questions: [data, access] });
  const hook = renderHook(({ run, isInFront }) => useRunQuestions(run, isInFront, problem), {
    initialProps: { run: first, isInFront: false },
  });
  await settle();
  expect(app.choose).not.toHaveBeenCalled();
  hook.rerender({ run: first, isInFront: true });
  await settle();
  hook.rerender({ run: { ...first, questions: [{ ...data }, access] }, isInFront: true });
  await settle();
  expect(app.choose).toHaveBeenCalledOnce();
  expect(app.answer).toHaveBeenCalledWith({ about: 'mobile-data', answer: 'wait' });
  app.choose.mockResolvedValue('leave');
  hook.rerender({ run: { ...first, questions: [access] }, isInFront: true });
  await settle();
  expect(app.answer).toHaveBeenLastCalledWith({ about: 'photos-access', answer: 'leave' });
});

it('drops an answer for a run that another one replaced', async () => {
  app.live = { id: 'two' };
  renderHook(() => useRunQuestions(runOf('one', 'waiting', { questions: [data] }), true, vi.fn()));
  await settle();
  expect(app.choose).toHaveBeenCalledOnce();
  expect(app.answer).not.toHaveBeenCalled();
});
