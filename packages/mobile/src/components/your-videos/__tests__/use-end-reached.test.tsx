// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { Attempt } from '../../../lib/attempts/types';
import { EVERYTHING, type LibraryFilter } from '../library-filter';
import { useEndReached } from '../use-end-reached';
import { useLibrary } from '../use-library';

// The real paging of the library, with a filter on top that leaves out posts that are gone.

vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 1 }));

const PAGE = 40;
const POSTED: LibraryFilter = { ...EVERYTHING, show: 'posted' };
/** For each page of the library, how many of its posts are still up. */
let pages: number[] = [];
const list = vi.fn<Archive['list']>(async ({ offset = 0 }) => {
  const page = offset / PAGE;
  return page < pages.length
    ? Array.from(
        { length: PAGE },
        (_, index) => ({ id: `${page}-${index}`, postId: index < pages[page] ? 'up' : 'gone' }) as Attempt,
      )
    : [];
});
const archive = {
  list,
  extent: async () => ({ count: 0, angles: [] }),
  current: () => true,
} as unknown as Archive;

async function open(filter = POSTED) {
  const view = renderHook(
    (wanted: LibraryFilter) => {
      const library = useLibrary(archive, null, wanted);
      const shown = library.clips.filter(({ postId }) => postId === 'up').length;
      return { shown, ...useEndReached(wanted, library, shown) };
    },
    { initialProps: filter },
  );
  await act(async () => {});
  const after = async (what: () => void) => {
    list.mockClear();
    await act(async () => what());
    return list.mock.calls.length;
  };
  const now = () => view.result.current;
  return {
    now,
    reach: () => after(() => now().onEndReached()),
    ask: () => after(() => now().showMore()),
    filterBy: (next: LibraryFilter) => after(() => view.rerender(next)),
  };
}

beforeEach(() => {
  list.mockClear();
});

describe('a library whose posts are gone', () => {
  it('reads one page of its own accord and never the rest', async () => {
    pages = [0, 0, 0, 0, 0];
    const { now, reach, ask } = await open();
    expect([list.mock.calls.length, now().shown, now().isStuck]).toEqual([2, 0, true]);
    // The list can say it is at its end as often as it likes.
    expect([await reach(), await reach()]).toEqual([0, 0]);
    expect([await ask(), now().isStuck]).toEqual([2, true]);
    // The last page, and the empty one that says so.
    expect([await ask(), now().isStuck]).toEqual([2, false]);
    expect(await ask()).toBe(0);
  });

  it('reads one more after each end that added nothing, and shows the rows there are', async () => {
    pages = [5, 0, 0, 0, 0, 3];
    const { now, reach, ask } = await open();
    expect([list.mock.calls.length, now().isStuck]).toEqual([1, false]);
    expect([await reach(), now().shown, now().isStuck]).toEqual([2, 5, true]);
    expect([await reach(), await ask(), now().isStuck]).toEqual([0, 2, true]);
    expect([await ask(), now().shown, now().isStuck]).toEqual([1, 8, false]);
  });

  it('is one page for each end while there are rows', async () => {
    pages = [40, 1, 40, 40];
    const { now, reach } = await open();
    expect([await reach(), await reach(), now().shown]).toEqual([1, 1, 81]);
  });

  it('starts over with another filter', async () => {
    pages = [0, 0, 0, 0, 0];
    const { now, filterBy } = await open();
    expect([await filterBy({ ...POSTED, angle: 40 }), now().isStuck]).toEqual([2, true]);
  });
});
