// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archive, has, open, press, putAway, startPhone } from './your-videos-harness';

import type { ImportRun, RunVideo } from '../../../lib/attempts/import-pipeline/state';
import { noProgress, nothingFiled } from '../../../lib/attempts/import-pipeline/state';
import { YourVideos } from '../YourVideos';
import { film, other, project } from './clips';
import { phone } from './your-videos-phone';

const add = 'attempts.addToClimb';

const video = (state: RunVideo['state'], clipId: string | null = null): RunVideo => ({
  state,
  clipId,
  assetId: null,
  problem: null,
  cause: null,
  provenance: null,
});
const aRun = (over: Partial<ImportRun> = {}): ImportRun => ({
  id: 'run',
  startedAt: 0,
  phase: 'copying',
  picked: 3,
  progress: { ...noProgress, copying: { done: 1, total: 3 } },
  videos: [],
  copies: {},
  questions: [],
  waitingFor: null,
  match: null,
  check: null,
  isReduced: false,
  isOffline: false,
  filing: nothingFiled,
  sessionId: null,
  preset: { climb: project },
  ...over,
});
const show = (next: ImportRun) =>
  act(() => {
    phone.run = next;
    phone.listeners.forEach((listener) => listener());
  });
const mount = () => render(<YourVideos archive={archive} project={project} session={null} onClose={vi.fn()} />);

beforeEach(() => {
  startPhone();
  phone.isWizardOn = true;
});
afterEach(() => {
  cleanup();
  putAway();
});

it('is the old import, under its old name, with the flag off', () => {
  phone.isWizardOn = false;
  open();
  expect(has(add)).toBe(false);
  press('attempts.import');
  expect(phone.pick).toHaveBeenCalledWith();
  expect(phone.start).not.toHaveBeenCalled();
});

it('starts a run with the climb and no result, and opens the picker without a limit', async () => {
  open();
  expect(has('attempts.import')).toBe(false);
  press(add);
  await waitFor(() => expect(phone.start).toHaveBeenCalledTimes(1));
  const [opener, options] = phone.start.mock.calls[0];
  expect(options).toStrictEqual({ preset: { climb: { ...project, sessionId: null } } });
  const opening = { archive, wanted: () => true };
  await (opener as (opening: unknown) => Promise<unknown>)(opening);
  expect(phone.open).toHaveBeenCalledWith({ ...opening, way: { kind: 'link' }, recovers: false });
  expect(phone.track).toHaveBeenCalledWith(expect.objectContaining({ properties: { surface: 'climb' } }));
  expect(phone.pick).not.toHaveBeenCalled();
});

it('starts nothing when they go back from the intro', async () => {
  phone.gate.mockResolvedValueOnce(null);
  open();
  press(add);
  await waitFor(() => expect(phone.gate).toHaveBeenCalled());
  expect(phone.start).not.toHaveBeenCalled();
});

it('says that another import is running', async () => {
  phone.start.mockResolvedValueOnce('busy');
  open();
  press(add);
  expect(await screen.findByText('bulk.arriving.busy')).toBeTruthy();
  expect(phone.pick).not.toHaveBeenCalled();
});

it.each(['off', 'unavailable'])('falls back to the old import when the pipeline is %s', async (outcome) => {
  phone.start.mockResolvedValueOnce(outcome);
  open();
  press(add);
  await waitFor(() => expect(phone.pick).toHaveBeenCalledWith({ kind: 'link' }));
});

it('shows how far the run is while the page stays usable', () => {
  mount();
  show(aRun());
  expect(screen.getByText('bulk.importing 2 3 bulk.arriving.keepsGoing 3')).toBeTruthy();
  press('late');
  expect(has('attempts.move')).toBe(true);
  press('bulk.arriving.stop');
  expect(phone.stop).toHaveBeenCalled();
});

it('says nothing about the run of another climb', () => {
  mount();
  show(aRun({ preset: { climb: other } }));
  expect(has('bulk.arriving.stop')).toBe(false);
});

const asking = (question: ImportRun['questions'][number]) => aRun({ phase: 'waiting', questions: [question] });
/** The run is the one the pipeline still has, which an answer is checked against. */
const waitFor60 = () => {
  mount();
  show(asking({ about: 'copies', count: 60, bytes: null }));
};

it('only says that a run waits, and copies nothing before the dialog is answered', async () => {
  let decide: (answer: string) => void = () => {};
  phone.choose.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        decide = resolve;
      }),
  );
  waitFor60();
  expect(screen.getByText('bulk.arriving.asks 60')).toBeTruthy();
  expect(has('linking.copy')).toBe(false);
  press('bulk.arriving.answer');
  expect(phone.choose).toHaveBeenCalledWith(expect.objectContaining({ title: 'wizard.ask.roomTitle 60' }));
  await act(async () => {});
  expect(phone.answer).not.toHaveBeenCalled();
  await act(async () => decide('copy'));
  expect(phone.answer).toHaveBeenCalledWith({ about: 'copies', answer: 'copy' });
});

it('leaves them out when the dialog is cancelled', async () => {
  waitFor60();
  press('bulk.arriving.answer');
  await waitFor(() => expect(phone.answer).toHaveBeenCalledWith({ about: 'copies', answer: 'leave' }));
});

it.each([
  [true, 'use-data'],
  [false, 'wait'],
])('uses mobile data only after a yes in the dialog: %s', async (_isYes, answer) => {
  phone.choose.mockResolvedValueOnce(answer);
  mount();
  show(asking({ about: 'mobile-data', count: 2 }));
  expect(phone.answer).not.toHaveBeenCalled();
  press('bulk.arriving.answer');
  await waitFor(() => expect(phone.answer).toHaveBeenCalledWith({ about: 'mobile-data', answer }));
});

it('asks for Photos access without offering a copy', async () => {
  phone.choose.mockResolvedValueOnce('give-access');
  mount();
  show(asking({ about: 'photos-access', count: 4 }));
  press('bulk.arriving.answer');
  await waitFor(() => expect(phone.answer).toHaveBeenCalledWith({ about: 'photos-access', answer: 'give-access' }));
  const [[{ options }]] = phone.choose.mock.calls as [[{ options: { value: string }[] }]];
  expect(options.map(({ value }) => value)).toEqual(['give-access', 'leave']);
});

it('drops an answer to a run that another one replaced', async () => {
  let decide: (answer: string) => void = () => {};
  phone.choose.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        decide = resolve;
      }),
  );
  waitFor60();
  press('bulk.arriving.answer');
  show(aRun({ id: 'next' }));
  await act(async () => decide('copy'));
  expect(phone.answer).not.toHaveBeenCalled();
});

const over = (videos: RunVideo[], over_: Partial<ImportRun> = {}) => {
  mount();
  show(aRun());
  show(aRun({ phase: 'needs-look', picked: videos.length, videos, ...over_ }));
};

it('says how many were added and opens the review of this climb only', async () => {
  phone.reviewClips.mockResolvedValue([
    { id: 'one', project },
    { id: 'two', project },
    { id: 'theirs', project: other },
  ]);
  over([video('landed', 'one'), video('landed', 'two')]);
  expect(await screen.findByText('bulk.arriving.added 2')).toBeTruthy();
  press('bulk.arriving.answer');
  expect(phone.review).toHaveBeenLastCalledWith(archive, 'resume', 'library', undefined, new Set(['theirs']));
  // The row above the list counts the same ones and opens the same review.
  press('2 to sort');
  expect(phone.review).toHaveBeenLastCalledWith(archive, 'resume', 'library', undefined, new Set(['theirs']));
});

it('says how many of them did not come in', async () => {
  phone.reviewClips.mockResolvedValue([{ id: 'one', project }]);
  over([video('landed', 'one'), video('failed'), video('left-out')]);
  expect(await screen.findByText('bulk.arriving.addedSome 1 3')).toBeTruthy();
});

it('does not count the ones they left out themselves, also after they left and came back', async () => {
  phone.reviewClips.mockResolvedValue([{ id: 'one', project }]);
  const chosen: RunVideo = { ...video('left-out'), provenance: 'user' };
  // Mounted only now: the answer was given on an earlier visit.
  phone.run = asking({ about: 'mobile-data', count: 1 });
  mount();
  show(aRun({ phase: 'needs-look', picked: 2, videos: [video('landed', 'one'), chosen] }));
  expect(await screen.findByText('bulk.arriving.added 1')).toBeTruthy();
});

it('says what was here already and what is on another climb, and counts none of them as added', async () => {
  phone.reviewClips.mockResolvedValue([{ id: 'waits', project }]);
  phone.byIds.mockResolvedValue([
    { ...project, climbUuid: 'other', climbName: 'Next door', postId: null },
    { ...project, tickUuid: null, postId: null },
  ]);
  over([video('repeat', 'waits'), video('repeat', 'away'), video('repeat', 'here')]);
  const note = 'bulk.arriving.repeats 2 linking.elsewhere 1 Next door linking.elsewhereMove 1';
  expect(await screen.findByText(note)).toBeTruthy();
  expect(screen.queryByText(/bulk\.arriving\.added/)).toBeNull();
  expect(phone.byIds).toHaveBeenCalledTimes(1);
});

it('shows the videos of this climb that wait to be sorted', async () => {
  phone.reviewClips.mockResolvedValue([
    { id: 'mine', project },
    { id: 'theirs', project: other },
    { id: 'open', project: null },
  ]);
  phone.clips = [film('late', 9)];
  mount();
  expect(await screen.findByText('1 to sort')).toBeTruthy();
});
