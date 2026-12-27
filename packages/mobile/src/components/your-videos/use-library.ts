import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIST_AT_MOST } from '../../lib/attempts/catalog';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { Attempt, AttemptProject, AttemptQuery, LibraryExtent } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { filterQuery, scopeOf, type LibraryFilter } from './library-filter';

const PAGE = 40;
const NO_CLIPS: readonly Attempt[] = [];
const NOTHING: LibraryExtent = { count: 0, angles: [] };

type Read = { query: AttemptQuery; clips: readonly Attempt[]; hasMore: boolean };

/**
 * The videos of one climb, of one session, or all of them, a page at a time. A change to the library reads again what
 * is on the screen and swaps it in one go, so the list never blinks and stays where it is.
 */
export function useLibrary(
  archive: Archive,
  project: AttemptProject | null,
  filter: LibraryFilter,
  session?: ReviewSession,
) {
  const revision = useArchiveRevision();
  const [retries, setRetries] = useState(0);
  const query = useMemo(() => filterQuery(project, filter, session), [project, filter, session]);
  const [read, setRead] = useState<Read>();
  const [failed, setFailed] = useState<AttemptQuery>();
  const [extent, setExtent] = useState<LibraryExtent>(NOTHING);
  /** `wanted`: how many videos the list asked for. `turn`: only the last read counts. */
  const paging = useRef({ query, wanted: PAGE, turn: 0, isBusy: false });

  const load = useCallback(
    async (from: Read | null) => {
      const page = paging.current;
      const turn = ++page.turn;
      page.isBusy = true;
      const isLast = () => paging.current === page && page.turn === turn;
      try {
        const clips = [...(from?.clips ?? [])];
        let hasMore = true;
        while (hasMore && clips.length < page.wanted) {
          const limit = Math.min(page.wanted - clips.length, LIST_AT_MOST);
          const found = await archive.list({ ...query, limit, offset: clips.length });
          if (!isLast()) {
            return;
          }
          clips.push(...found);
          hasMore = found.length === limit;
        }
        if (archive.current()) {
          setRead({ query, clips, hasMore });
          setFailed(undefined);
        }
      } catch {
        if (isLast()) {
          setFailed(query);
        }
      } finally {
        if (isLast()) {
          page.isBusy = false;
        }
      }
    },
    [archive, query],
  );

  useEffect(() => {
    if (paging.current.query !== query) {
      paging.current = { query, wanted: PAGE, turn: 0, isBusy: false };
    }
    void load(null);
    return () => {
      // Whatever is on its way is about a list that is not there any more.
      paging.current.turn++;
    };
  }, [load, query, revision, retries]);

  useEffect(() => {
    let isHere = true;
    void archive.extent(scopeOf(project, session)).then(
      (found) => {
        if (isHere && archive.current()) {
          setExtent(found);
        }
      },
      () => {},
    );
    return () => {
      isHere = false;
    };
  }, [archive, project, session, revision, retries]);

  const isSettled = read?.query === query;
  const next = useCallback(() => {
    const page = paging.current;
    if (!isSettled || !read?.hasMore || page.isBusy || page.query !== query) {
      return undefined;
    }
    page.wanted = read.clips.length + PAGE;
    return load(read);
  }, [isSettled, read, load, query]);
  const reload = useCallback(() => setRetries((count) => count + 1), []);
  const hasFailed = failed === query;
  return {
    /** Until a new filter has its answer these are still the ones of the filter before it. */
    clips: read?.clips ?? NO_CLIPS,
    isSettled,
    hasMore: isSettled && read.hasMore,
    isLoading: !hasFailed && (!isSettled || read.hasMore),
    hasFailed,
    extent,
    query,
    next,
    reload,
  };
}
