import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { selectionNow, toggleSelection, withNewLinks } from '../attempts/attempt-view';
import { fitsFilter, type LibraryFilter } from './library-filter';

type Options = {
  archive: Archive;
  clips: readonly Attempt[];
  filter: LibraryFilter;
  /** Nothing goes in or out while something is done with what is selected. */
  working: { readonly current: boolean };
};

const NONE: Attempt[] = [];

/** What is selected, or null while nothing is being selected. */
export function useSelection({ archive, clips, filter, working }: Options) {
  const [ticked, setTicked] = useState<Attempt[] | null>(null);
  const listed = useRef(clips);
  listed.current = clips;
  const selected = useMemo(() => ticked && withNewLinks(ticked, clips), [ticked, clips]);
  const ids = useMemo(() => selected && new Set(selected.map(({ id }) => id)), [selected]);

  const start = useCallback(() => setTicked(NONE), []);
  const stop = useCallback(() => setTicked(null), []);
  /** The list shows other videos from here on, so what was selected may not be in it. */
  const empty = useCallback(() => setTicked((before) => before && NONE), []);
  const toggle = useCallback(
    (id: string) => {
      const clip = listed.current.find((candidate) => candidate.id === id);
      if (clip && !working.current) {
        setTicked((before) => toggleSelection(before ?? NONE, clip));
      }
    },
    [working],
  );

  // In the player or on the Post screen they can have edited, posted or deleted what is selected here.
  const isFocused = useIsFocused();
  const isBack = useRef(true);
  const picked = useRef(ticked);
  picked.current = ticked;
  useEffect(() => {
    const wasAway = !isBack.current;
    isBack.current = isFocused;
    const before = picked.current ?? NONE;
    if (!isFocused || !wasAway || before.length === 0) {
      return;
    }
    const asked = before.map(({ id }) => id);
    void archive
      .run(() => archive.catalog.byIds(asked))
      .then((found) => {
        if (!archive.current()) {
          return;
        }
        const waiting = new Set(before.flatMap(({ id, postId }) => (postId ? [] : [id])));
        if (found.some(({ id, postId }) => postId && waiting.has(id))) {
          // They posted them, which is what they were selected for.
          setTicked(null);
          return;
        }
        setTicked((now) => now && selectionNow(now, asked, found, (clip) => fitsFilter(filter, clip)));
      })
      .catch(() => {});
  }, [isFocused, archive, filter]);

  return { selected, ids, isBack, start, stop, empty, toggle };
}
