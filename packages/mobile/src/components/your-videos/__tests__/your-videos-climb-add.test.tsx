// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { archive, has, open, press, putAway, startPhone } from './your-videos-harness';

import type { ImportRun, RunVideo } from '../../../lib/attempts/import-pipeline/state';
import { noProgress } from '../../../lib/attempts/import-pipeline/state';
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
  isReduced: false,
  isOffline: false,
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

it('asks what the run asks and hands the answer back', async () => {
  mount();
  show(aRun({ phase: 'waiting', questions: [{ about: 'copies', count: 60, bytes: null }] }));
  press('linking.copy');
  expect(phone.answer).toHaveBeenCalledWith({ about: 'copies', answer: 'copy' });
});

it('says what was here already and what is on another climb, once', async () => {
  phone.reviewClips.mockResolvedValue([{ id: 'waits', project }]);
  phone.byIds.mockResolvedValue([
    { ...project, climbUuid: 'other', climbName: 'Next door', postId: null },
    { ...project, tickUuid: null, postId: null },
  ]);
  mount();
  show(aRun());
  const videos = [video('repeat', 'waits'), video('repeat', 'away'), video('repeat', 'here'), video('failed')];
  show(aRun({ phase: 'needs-look', picked: 4, videos }));
  const note = 'bulk.arriving.repeats 2 linking.elsewhere 1 Next door linking.elsewhereMove 1';
  expect(await screen.findByText(note)).toBeTruthy();
  expect(screen.getByText('attempts.importPartial 3 4')).toBeTruthy();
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
