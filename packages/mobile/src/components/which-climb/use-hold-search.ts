import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { videoHoldSearchUsed } from '@boardsesh/analytics';
import { countFilteredHolds } from '@boardsesh/climb-filters';
import type { AttemptProject } from '../../lib/attempts/types';
import { trackVideoImport } from '../../lib/track-video-import';
import type { MarkedHolds } from '../../lib/which-climb/marked-holds';
import { boardsAsBuilt, type SearchedBoard } from '../../lib/which-climb/searched-boards';
import type { KnownClimbs } from './use-which-climb';
import { useSearchedBoards } from './use-searched-boards';

/** What the screen that finds a climb by its holds gets to work with. */
export type HoldSteps = {
  boards: readonly SearchedBoard[];
  /** What is marked so far. It stays when they go back to the list without a search. */
  draft: MarkedHolds;
  onDraft: (draft: MarkedHolds) => void;
  onBack: () => void;
  /** Shows the climbs with these holds. `count` is how many there are, when that is known. */
  onShow: (marked: MarkedHolds, count: number | null) => void;
};

const likeliest = ({ current, match }: KnownClimbs): AttemptProject | undefined =>
  current ?? (match?.suggested ?? match?.candidates[0] ?? match?.next ?? match?.nearest)?.project;

/** The holds that are marked in a video, and whether they are being marked right now. */
export function useHoldSearch(known: KnownClimbs, isOffline: boolean) {
  const { walls } = useSearchedBoards(isOffline);
  const boards = useMemo(() => boardsAsBuilt(walls), [walls]);
  const [given, setDraft] = useState<MarkedHolds | null>(null);
  const [marked, setMarked] = useState<MarkedHolds | null>(null);
  const [isOpen, setOpen] = useState(false);

  const climb = likeliest(known);
  // The board the video is most likely of, and else the one they are on.
  const guess =
    boards.find(({ config }) => config.boardName === climb?.boardName && config.layoutId === climb.layoutId) ??
    boards.at(0);
  const guessed = useMemo(() => (guess ? { board: guess, holds: {} } : null), [guess]);
  const draft = given ?? guessed;

  /** The search that is on the screen, until it is counted. */
  const search = useRef<{ holds: number; results: number } | null>(null);
  const finish = useCallback((isPicked: boolean) => {
    if (search.current) {
      trackVideoImport(videoHoldSearchUsed({ ...search.current, isPicked }));
      search.current = null;
    }
  }, []);
  useEffect(() => () => finish(false), [finish]);

  const open = useCallback(() => {
    // Boards that come in later, or a better guess, don't change what they are working on.
    setDraft(draft);
    setOpen(true);
  }, [draft]);
  const close = useCallback(() => setOpen(false), []);
  const show = useCallback(
    (next: MarkedHolds, count: number | null) => {
      finish(false);
      search.current = { holds: countFilteredHolds(next.holds), results: count ?? 0 };
      setMarked(next);
      setOpen(false);
    },
    [finish],
  );
  const clear = useCallback(() => {
    finish(false);
    setMarked(null);
    setDraft(null);
  }, [finish]);
  return {
    marked,
    /** Nothing to do while they have no board. */
    open: draft ? open : null,
    clear,
    close,
    finish,
    steps: isOpen && draft ? { boards, draft, onDraft: setDraft, onBack: close, onShow: show } : null,
  };
}
