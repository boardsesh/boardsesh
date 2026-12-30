import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../archive';
import type { Attempt } from '../types';

const phone = vi.hoisted(() => ({
  attempts: [] as unknown[],
  pages: [] as number[],
  edits: [] as unknown[],
  /** As it is in the library. */
  payload: null as object | null,
  isTheirs: true,
  isSignedIn: true,
}));
const archive = {
  current: () => phone.isTheirs,
  change: async (ids: readonly string[], work: (id: string) => Promise<void>) => {
    await Promise.all(ids.map(work));
  },
  catalog: { find: async () => phone.payload && { payload: JSON.stringify(phone.payload) } },
  edit: async (...edit: unknown[]) => void phone.edits.push(edit),
  list: async ({ limit, offset }: { limit: number; offset: number }) => {
    phone.pages.push(offset);
    return phone.attempts.slice(offset, offset + limit);
  },
} as unknown as Archive;
vi.mock('../use-archive', () => ({ currentArchive: () => (phone.isSignedIn ? archive : null) }));

import { postFates } from '../../climb-videos/post-fates';
import { postLinks } from '../post-links';
import { markPublished, movePublishedAttempt } from '../published-attempt';

const CLIMB = { boardName: 'kilter', climbUuid: 'abc' };
const LOG = { uuid: 'log-2', angle: 45, isMirror: true };
const attempt = (id: string, changes: Partial<Attempt> = {}) => ({ id, tickUuid: 'log-1', postId: null, ...changes });

beforeEach(() => {
  Object.assign(phone, {
    attempts: [],
    pages: [],
    edits: [],
    payload: { outcome: 'send' },
    isTheirs: true,
    isSignedIn: true,
  });
});

it('keeps what was posted of an attempt, and files it under the log it went on', async () => {
  await markPublished(archive, attempt('1'), 'post', LOG);
  expect(phone.edits).toEqual([
    ['1', { postId: 'post', tickUuid: 'log-2', sessionId: null, angle: 45, isMirror: true }],
  ]);
  expect(postLinks.ids()).toEqual([]);
});

it('leaves it where it is filed when that is the log, or when nobody knows the log', async () => {
  await markPublished(archive, attempt('1'), 'post', { ...LOG, uuid: 'log-1' });
  await markPublished(archive, attempt('1'), 'post', null);
  expect(phone.edits).toEqual([
    ['1', { postId: 'post' }],
    ['1', { postId: 'post' }],
  ]);
});

it('finds the attempt of a video that went to another log, however many there are, and keeps its post', async () => {
  phone.attempts = Array.from({ length: 60 }, (_, index) => attempt(String(index)));
  phone.attempts[55] = attempt('55', { postId: 'post' });
  await movePublishedAttempt('post', CLIMB, LOG);
  expect(phone.pages).toEqual([0, 50]);
  expect(phone.edits).toEqual([['55', expect.objectContaining({ postId: 'post', tickUuid: 'log-2' })]]);
});

it('finds it by the new id of its post too, and gives it that one', async () => {
  phone.attempts = [attempt('1', { postId: 'before' })];
  postFates.sentAgain('alex', new Map([['before', 'post']]));
  await movePublishedAttempt('post', CLIMB, LOG);
  postFates.renamed(['before']);
  expect(phone.edits).toEqual([['1', expect.objectContaining({ postId: 'post', tickUuid: 'log-2' })]]);
});

it('has nothing to note for one that left the library meanwhile, and does not try again', async () => {
  phone.payload = null;
  await markPublished(archive, attempt('1'), 'post', LOG);
  expect([phone.edits, postLinks.ids()]).toEqual([[], []]);
});

it('notes the post of a linked video too when its address is not known', async () => {
  await markPublished(archive, attempt('1', { link: 'here' }), 'post', null);
  expect(phone.edits).toEqual([['1', { postId: 'post' }]]);
});

describe('a send that was filed on timing alone', () => {
  const auto = { outcome: 'send', filedBy: { climb: 'log', label: 'auto' } };

  it.each([
    ['is theirs once they posted it from the page that asks', { checkFinishBeforePost: true as const }, auto, true],
    ['stays unseen when no page asked', {}, auto, false],
    ['stays unseen when its post moves', { checkFinishBeforePost: true as const, postId: 'post' }, auto, false],
    [
      'is left alone when it is an attempt by now',
      { checkFinishBeforePost: true as const },
      { ...auto, outcome: 'try' },
      false,
    ],
    [
      'is left alone when another iPhone check asked',
      { checkFinishBeforePost: true as const },
      { outcome: 'send' },
      false,
    ],
  ])('%s', async (_, changes, payload, isTheirs) => {
    phone.payload = payload;
    await markPublished(archive, attempt('1', changes), 'post', null);
    expect(phone.edits).toEqual([['1', { postId: 'post', ...(isTheirs && { outcome: 'send' }) }]]);
  });
});

it('changes nothing without such an attempt, without an archive, or after they signed out', async () => {
  phone.attempts = [attempt('1')];
  await movePublishedAttempt('post', CLIMB, LOG);
  phone.attempts = [attempt('1', { postId: 'post' })];
  phone.isTheirs = false;
  await movePublishedAttempt('post', CLIMB, LOG);
  phone.isSignedIn = false;
  await movePublishedAttempt('post', CLIMB, LOG);
  expect(phone.edits).toEqual([]);
});
