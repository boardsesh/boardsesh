// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closed, fileOf, has, hasRead, openingsOf, openOwn, releases, starts, startLibrary } from './attempt-harness';
import { list as swipes } from './fake-list';
import { alive, press, settled } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { newest } from '../../video-compare/__tests__/fake-video';
import { library } from './fake-library';
import { attemptPages, ownVideoStore, type OwnPage, type OwnVideos } from '../own-videos';

// Swiping from one log to the next: one list, with posted videos and private attempts mixed.

const posted = (id: string, name: string): OwnPage => ({
  kind: 'posted',
  video: shownRow(row({ id, isMine: true, climbName: name })),
  seeAttempts: null,
});
const attempt = (id: string) => attemptPages([has(id)], null)[0];
const page = (index: number) => within(screen.getByTestId(`page ${index}`));
const onScreen = () => screen.getAllByTestId(/^page \d+$/).length;

function listOf(pages: readonly OwnPage[], { start = 0, ...more }: Partial<OwnVideos & { start: number }> = {}) {
  const store = ownVideoStore({ pages, rest: 'all', canLoad: false, ...more });
  const loadMore = vi.fn();
  return { store, loadMore, own: { owner: 'alex', start, now: store.now, subscribe: store.subscribe, loadMore } };
}
const become = (store: ReturnType<typeof ownVideoStore>, next: OwnVideos) => act(async () => store.become(next));

beforeEach(startLibrary);
afterEach(cleanup);

it('starts in the middle, goes both ways, and names the climb of each log', async () => {
  const pages = [attempt('mon'), attempt('tue'), posted('wed', 'Slow Burn')];
  await openOwn(listOf(pages, { start: 1 }).own);
  await starts('tue');
  expect(page(1).getByTestId('page-words').textContent).toContain('Climb tue');
  await swipes.dragsTo(0);
  await starts('mon');
  expect(page(0).getByTestId('page-words').textContent).toContain('Climb mon');
  await swipes.dragsTo(1);
  await swipes.dragsTo(2);
  expect(page(2).getByTestId('page-words').textContent).toContain('Slow Burn');
});

it('loads the attempt of the next log before the swipe, with two players at most', async () => {
  await openOwn(listOf([attempt('mon'), attempt('tue'), attempt('wed')]).own);
  await starts('mon');
  await hasRead('mon');
  await starts('tue');
  expect(alive()).toHaveLength(2);
  await swipes.dragsTo(1);
  expect(newest(fileOf('tue')).playing).toBe(true);
  await hasRead('tue');
  await starts('wed');
  expect(alive()).toHaveLength(2);
  expect([releases('mon'), openingsOf('wed').length]).toEqual([[1], 1]);
});

it('asks for the next logs with two videos to go, and has the last page only after all of them', async () => {
  const pages = [attempt('a'), attempt('b'), attempt('c'), attempt('d')];
  const { store, loadMore, own } = listOf(pages, { rest: 'coming', canLoad: true });
  await openOwn(own);
  await swipes.dragsTo(1);
  expect(loadMore).not.toHaveBeenCalled();
  await swipes.dragsTo(2);
  expect(loadMore).toHaveBeenCalledOnce();
  await become(store, { pages, rest: 'coming', canLoad: false });
  await swipes.dragsTo(3);
  expect(loadMore).toHaveBeenCalledOnce();
  await become(store, { pages: [...pages, attempt('e')], rest: 'all', canLoad: false });
  await swipes.dragsTo(4);
  expect(page(4).getByTestId('page-words').textContent).toContain('Climb e');
  await swipes.dragsTo(5);
  expect(screen.getByTestId('end-title').textContent).toContain('That was the last one');
});

it('says when there was nothing in the next logs, and looks further when they ask', async () => {
  const { loadMore, own } = listOf([attempt('a')], { rest: 'paused' });
  await openOwn(own);
  await swipes.dragsTo(1);
  expect(screen.getByTestId('end-title').textContent).toContain('No videos in the next part of your logbook');
  expect(loadMore).not.toHaveBeenCalled();
  press('Keep looking');
  expect(loadMore).toHaveBeenCalledOnce();
});

it('leads to My attempts from the one video whose log has more, and from no other', async () => {
  const seen = vi.fn();
  const own = listOf([{ ...posted('one', 'One'), seeAttempts: seen }, posted('two', 'Two')]).own;
  await openOwn(own);
  await swipes.dragsTo(1);
  expect(page(1).queryByRole('button', { name: 'All my attempts' })).toBeNull();
  await swipes.dragsTo(0);
  fireEvent.click(page(0).getAllByRole('button', { name: 'All my attempts' })[0]);
  await settled();
  expect(seen).toHaveBeenCalledOnce();
});

it('plays posted ones without a library, and closes when the library of an attempt is gone', async () => {
  library.archive = null;
  await openOwn({ ...listOf([posted('one', 'One')]).own, owner: null });
  expect([closed.mock.calls.length, onScreen()]).toEqual([0, 2]);
  cleanup();
  await openOwn(listOf([posted('one', 'One')]).own);
  expect(closed).toHaveBeenCalled();
});
