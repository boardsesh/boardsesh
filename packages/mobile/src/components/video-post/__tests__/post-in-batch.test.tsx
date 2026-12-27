// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import { log, open, OPEN, phone, row, settled, tap, who } from './post-on-log-harness';
import type { ApprovedLog } from '../use-log-to-post';

// One video of a selection. Its page looks like that of any other post, and only the last tap is another one.

const add = vi.fn<(edit: object, log: ApprovedLog) => void>();
/** The page of a saved attempt that is filed under these logs, or none. */
const review = (logUuids?: string[], chosen: ApprovedLog | null = null) =>
  open(
    3,
    { ...(logUuids && { logUuids }) },
    {
      owner: 'alex',
      edit: defaultEdit(19_000),
      current: () => true,
      onQueued: () => {},
      batch: { kind: 'select', chosen, revisiting: chosen !== null, add, takeBack: () => {} },
    },
  );
const approve = async () => {
  await tap('Add to selection');
  const approved = add.mock.lastCall?.[1];
  if (!approved) {
    throw new Error('Nothing was added');
  }
  return approved;
};
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add to selection' });

beforeEach(() => {
  add.mockReset();
  phone.logbook = [log('today', 4), log('steep', 300, { angle: 55, is_mirror: true })];
  phone.audiences = { today: 'only_me', steep: 'followers' };
});

it('names the log that the attempt is filed under, and says who can watch before it is added', async () => {
  await review(['steep']);
  expect(who()).toMatch(/^Only your followers can watch this/);
  const approved = await approve();
  expect(approved).toMatchObject({ uuid: 'steep', audience: 'followers', target: { climb: { angle: 55 } } });
  expect(await approved.settle()).toMatchObject({ uuid: 'steep' });
  expect([phone.saves, phone.posts]).toEqual([[], []]);
});

it('gives two attempts two logs', async () => {
  await review(['steep']);
  const { uuid: first } = await approve();
  cleanup();
  await review(['today']);
  expect([first, (await approve()).uuid]).toEqual(['steep', 'today']);
});

it('makes a new log only once the selection is posted, without the gym, and the same one every time', async () => {
  phone.logbook = [];
  await review();
  await tap('Tries: 1');
  await tap(/^Everyone can watch this/);
  await tap('Only me');
  const approved = await approve();
  expect(approved).toMatchObject({ uuid: null, audience: 'only_me', privacyRevision: 3 });
  expect(phone.saves).toEqual([]);
  cleanup();
  expect(await approved.settle()).toMatchObject({ uuid: approved.newUuid, audience: 'only_me' });
  expect(phone.saves).toMatchObject([{ uuid: approved.newUuid, attemptCount: 2, privacy: { audience: 'only_me' } }]);
  expect(phone.saves[0]).not.toHaveProperty('boardUuid');
});

it('opens again with everything they chose', async () => {
  phone.logbook = [];
  await review();
  await tap('Tries: 1');
  await tap(/^Everyone can watch this/);
  await tap('Only me');
  const chosen = await approve();
  cleanup();
  phone.logbook = [log('today', 3)];
  await review(undefined, chosen);
  expect(row()).toContain('New log');
  expect(who()).toMatch(/^Only you can watch this/);
  const { settle: _first, ...first } = chosen;
  const { settle: _second, ...second } = await approve();
  expect(second).toEqual(first);
});

it('asks who can see a new log again when the settings changed since', async () => {
  phone.logbook = [];
  await review();
  await tap(/^Everyone can watch this/);
  await tap('Only me');
  const chosen = await approve();
  cleanup();
  phone.account = { ...OPEN, privacyRevision: 4 };
  await review(undefined, chosen);
  // Nothing says "everyone" for somebody who said nobody, and the choice is open at once.
  expect([who(), button().disabled]).toEqual([expect.stringMatching(/^Only you can watch this/), true]);
  await tap('Followers');
  expect(button().disabled).toBe(false);
  expect(await approve()).toMatchObject({ audience: 'followers', privacyRevision: 4 });
});

it.each([
  [false, 'Getting your logs'],
  [true, 'Your logs didn’t load. Check your signal.'],
])('never leaves the log to the server: it waits for the logbook (%s)', async (listFailed, words) => {
  Object.assign(phone, { logbook: [], fetched: new Set(), listFailed });
  const { again } = await review();
  expect([row(), button().disabled]).toEqual([`Your logbook${words}`, true]);
  Object.assign(phone, { logbook: [log('today', 3)], fetched: new Set(['abc']), listFailed: false });
  again();
  await settled();
  expect(button().disabled).toBe(false);
  expect((await approve()).uuid).toBe('today');
});

it('waits for a log that is still being saved, and for a grade', async () => {
  phone.logbook = [log('temp-1', 3)];
  await review();
  expect(button().disabled).toBe(true);
  cleanup();
  Object.assign(phone, { logbook: [], needsGrade: true });
  await review();
  expect(button().disabled).toBe(true);
});
