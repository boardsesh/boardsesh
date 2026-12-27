// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../../lib/attempts/use-archive';
import type { ComparedVideos } from '../use-compared-videos';

const { phone } = vi.hoisted(() => ({
  phone: { archive: null as Archive | null, compared: null as ComparedVideos | null },
}));
vi.mock('../../../../lib/attempts/use-archive', () => ({
  useArchive: () => phone.archive,
  useArchiveRevision: () => 0,
}));
vi.mock('../use-compared-videos', () => ({
  useComparedVideos: (compares: boolean) => (compares ? phone.compared : null),
}));

import { useVideoStorage } from '../use-video-storage';
import { fakeLibrary, stored } from './fake-library';

const settle = () => act(async () => {});
const comparisonsOf = (bytes: number): ComparedVideos => ({
  count: 1,
  bytes,
  isDeleting: false,
  onDeleteAll: () => {},
});
/** The page of one account, and somebody else who signs in on it. Every answer the hook ever gave is in `given`. */
function openPage({ isLocked = false } = {}) {
  const mine = fakeLibrary([stored({ climbName: 'My Project', localBytes: 700_000_000 })], { count: 1, bytes: 1e6 });
  mine.now.isLocked = isLocked;
  const theirs = fakeLibrary([stored({ climbUuid: 'xyz', climbName: 'Their Project' })], undefined, 'them');
  phone.archive = mine.asArchive;
  const given: ReturnType<typeof useVideoStorage>[] = [];
  const page = renderHook(() => {
    const answer = useVideoStorage(true);
    given.push(answer);
    return answer;
  });
  const switchAccount = () => {
    mine.now.isCurrent = false;
    phone.archive = theirs.asArchive;
    phone.compared = null;
    given.length = 0;
    page.rerender();
  };
  return { mine, page, given, switchAccount };
}

beforeEach(() => Object.assign(phone, { archive: null, compared: comparisonsOf(80_000_000) }));
afterEach(cleanup);

it('knows nothing of the account before it, not for a single frame', async () => {
  const { page, given, switchAccount } = openPage();
  await settle();
  expect(page.result.current.bytes).toBe(781_000_000);
  switchAccount();
  expect(page.result.current).toMatchObject({ library: null, bytes: null, hasFailed: false });
  await settle();
  // Their library is read, their comparisons are not yet.
  expect(page.result.current.bytes).toBeNull();
  phone.compared = comparisonsOf(5_000_000);
  page.rerender();
  expect(page.result.current.bytes).toBe(85_000_000);
  expect(page.result.current.library?.projects.map(({ climbName }) => climbName)).toEqual(['Their Project']);
  expect(JSON.stringify(given.map(({ library, bytes }) => ({ library, bytes })))).not.toMatch(/My Project|78\d{7}/);
});

it('drops an answer that comes in after somebody else signed in', async () => {
  const { page, mine, given, switchAccount } = openPage();
  switchAccount();
  await settle();
  expect(mine.now.reads).toBe(1);
  expect(given.some(({ library }) => library?.projects[0]?.climbName === 'My Project')).toBe(false);
  expect(page.result.current.library?.projects[0]?.climbName).toBe('Their Project');
});

it('does not take over that the library of the account before it could not be read', async () => {
  const { page, switchAccount } = openPage({ isLocked: true });
  await settle();
  expect(page.result.current.hasFailed).toBe(true);
  switchAccount();
  expect(page.result.current.hasFailed).toBe(false);
  await settle();
  expect(page.result.current).toMatchObject({ hasFailed: false, library: { projects: [{ climbUuid: 'xyz' }] } });
});
