import { useCallback, useEffect, useState } from 'react';
import type { LibraryFilter } from './library-filter';
import type { useLibrary } from './use-library';

type Library = Pick<ReturnType<typeof useLibrary>, 'clips' | 'hasMore' | 'next'>;
/** What was there when a page was asked for. `isExtra` for the one that nobody asked for. */
type Asked = { filter: LibraryFilter; from: Library['clips'] | null; shown: number; isExtra: boolean };

const opened = (filter: LibraryFilter): Asked => ({ filter, from: null, shown: 0, isExtra: false });

/**
 * One page each time they get to the end. A page can hold nothing to show: the library still has the post of a video
 * that was taken down. The list doesn't get longer then, so it can't say that its end came up. That is worth one more
 * page, and after that it is up to them.
 */
export function useEndReached(filter: LibraryFilter, { clips, hasMore, next }: Library, shown: number) {
  const [last, setLast] = useState(() => opened(filter));
  const asked = last.filter === filter ? last : opened(filter);
  const addedNothing = hasMore && clips !== asked.from && shown <= asked.shown;
  const isStuck = addedNothing && asked.isExtra;
  const needsExtra = addedNothing && !asked.isExtra;
  const { shown: before } = asked;

  const ask = useCallback(
    (from: number, isExtra: boolean) => {
      if (next()) {
        setLast({ filter, from: clips, shown: from, isExtra });
      }
    },
    [next, filter, clips],
  );
  useEffect(() => {
    if (needsExtra) {
      ask(before, true);
    }
  }, [needsExtra, ask, before]);
  const showMore = useCallback(() => ask(shown, false), [ask, shown]);
  const onEndReached = useCallback(() => {
    // The end is still where it was, however often the list says so.
    if (!isStuck) {
      showMore();
    }
  }, [isStuck, showMore]);
  return { isStuck, onEndReached, showMore };
}
