// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  change,
  closeSheet,
  log,
  OPEN,
  openOneOfSeveral,
  phone,
  row,
  serverError,
  settled,
  tap,
} from './post-on-log-harness';
import type { ApprovedPlace } from '../use-place-to-post';

// The log of one of several sends. Its page looks like that of any other post, and nothing goes up from it.

const next = vi.fn<(place: ApprovedPlace) => void>();
/** The page of a saved send that is filed under these logs, or none. */
const review = (logUuids?: string[], approved: ApprovedPlace | null = null) =>
  openOneOfSeveral(3, { ...(logUuids && { logUuids }) }, approved, next);
const approve = async () => {
  await tap('Next');
  const approved = next.mock.lastCall?.[0];
  if (!approved) {
    throw new Error('Nothing was approved');
  }
  return approved;
};
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Next' });
const verdict = () => screen.getByRole('status').textContent;

beforeEach(() => {
  next.mockReset();
  phone.logbook = [log('today', 4), log('steep', 300, { angle: 55, is_mirror: true })];
  phone.audiences = { today: 'only_me', steep: 'followers' };
});

it('names the log that the attempt is filed under, and says who can watch before the yes', async () => {
  await review(['steep']);
  expect(row()).toContain(' · Only your followers can watch');
  const { log: approved, board } = await approve();
  expect(approved).toMatchObject({ uuid: 'steep', audience: 'followers', target: { climb: { angle: 55 } } });
  expect(await approved.settle(board?.uuid ?? null)).toMatchObject({ uuid: 'steep' });
  expect([phone.saves, phone.posts]).toEqual([[], []]);
});

it('gives two attempts two logs', async () => {
  await review(['steep']);
  const { log: first } = await approve();
  cleanup();
  await review(['today']);
  expect([first.uuid, (await approve()).log.uuid]).toEqual(['steep', 'today']);
});

it('makes a new log only once all of them are posted, on the board of the page, and the same one every time', async () => {
  phone.logbook = [];
  await review();
  await tap('Tries: 1');
  await change();
  await tap('Only me');
  const { log: approved, board } = await approve();
  expect(approved).toMatchObject({ uuid: null, audience: 'only_me', privacyRevision: 3 });
  expect(phone.saves).toEqual([]);
  cleanup();
  expect(await approved.settle(board?.uuid ?? null)).toMatchObject({ uuid: approved.newUuid, audience: 'only_me' });
  expect(phone.saves).toMatchObject([{ uuid: approved.newUuid, attemptCount: 2, privacy: { audience: 'only_me' } }]);
  expect(phone.saves[0]).toHaveProperty('boardUuid', 'board-1');
});

it('opens again with everything they chose', async () => {
  phone.logbook = [];
  await review();
  await tap('Tries: 1');
  await change();
  await tap('Only me');
  const chosen = await approve();
  cleanup();
  phone.logbook = [log('today', 3)];
  await review(undefined, chosen);
  expect(row()).toContain('New log');
  expect(row()).toContain(' · Only you can watch');
  const { settle: _first, ...first } = chosen.log;
  const { settle: _second, ...second } = (await approve()).log;
  expect(second).toEqual(first);
});

it('asks who can see a new log again when the settings changed since', async () => {
  phone.logbook = [];
  await review();
  await change();
  await tap('Only me');
  const chosen = await approve();
  cleanup();
  phone.account = { ...OPEN, privacyRevision: 4 };
  await review(undefined, chosen);
  // Nothing says "everyone" for somebody who said nobody.
  expect([row(), button().disabled]).toEqual([expect.stringContaining(' · Only you can watch'), true]);
  await change();
  await tap('Followers');
  expect(button().disabled).toBe(false);
  expect((await approve()).log).toMatchObject({ audience: 'followers', privacyRevision: 4 });
});

it.each([
  [false, 'Getting your logs'],
  [true, 'Your logs didn’t load. Check your signal.'],
])('never leaves the log to the server: it waits for the logbook (%s)', async (listFailed, words) => {
  Object.assign(phone, { logbook: [], fetched: new Set(), listFailed });
  const { again } = await review();
  expect([row(), button().disabled]).toEqual([`${words} · 40° · Whoever can see your log can watch`, true]);
  Object.assign(phone, { logbook: [log('today', 3)], fetched: new Set(['abc']), listFailed: false });
  again();
  await settled();
  expect(button().disabled).toBe(false);
  expect((await approve()).log.uuid).toBe('today');
});

it('waits for a log that is still being saved, and for a grade', async () => {
  phone.logbook = [log('temp-1', 3)];
  await review();
  expect(button().disabled).toBe(true);
  cleanup();
  Object.assign(phone, { logbook: [], needsGrade: true });
  await review();
  // The page with Post says that, and waits for it.
  expect([button().disabled, screen.getByTestId('can-post').textContent]).toEqual([false, 'false']);
});

it.each([
  ['another log', async () => change().then(() => tap('Sent in 4 · 55°', 'radio'))],
  ['a new log', async () => change().then(() => tap('New log', 'radio'))],
])('is not what they said yes to any more with %s, and is again when they pick the old one', async (_what, choose) => {
  await review();
  const approved = await approve();
  cleanup();
  await review(undefined, approved);
  expect(verdict()).toBe('as approved');
  await choose();
  expect(verdict()).toBe('changed');
  await tap('Sent in 4 · 40°', 'radio');
  await closeSheet();
  expect(verdict()).toBe('as approved');
});

it('is not that either once more people can see the log, or when a new log says something else', async () => {
  await review();
  const approved = await approve();
  cleanup();
  phone.audiences = { today: 'public' };
  await review(undefined, approved);
  expect(verdict()).toBe('changed');
  cleanup();
  phone.logbook = [];
  await review();
  const fresh = await approve();
  cleanup();
  await review(undefined, fresh);
  expect(verdict()).toBe('as approved');
  await tap('Tries: 1');
  expect(verdict()).toBe('changed');
});

it('stays that when a new log could not be saved', async () => {
  phone.logbook = [];
  phone.save = () => Promise.reject(serverError('INTERNAL_SERVER_ERROR'));
  await review();
  const approved = await approve();
  await expect(approved.log.settle('board-1')).rejects.toThrow();
  cleanup();
  await review(undefined, approved);
  expect(verdict()).toBe('as approved');
});

it('counts another log as a change, until they pick the first one again', async () => {
  const edit = () => screen.getByTestId('log-edit').textContent;
  await review(['today']);
  await approve();
  expect(edit()).toBe('as opened');
  await change();
  await tap('Sent in 4 · 55°', 'radio');
  expect(edit()).toBe('theirs');
  await tap('Sent in 4 · 40°', 'radio');
  expect(edit()).toBe('as opened');
});

it('counts what they say about a new log as a change', async () => {
  phone.logbook = [];
  await review();
  await tap('Tries: 1');
  expect(screen.getByTestId('log-edit').textContent).toBe('theirs');
});
