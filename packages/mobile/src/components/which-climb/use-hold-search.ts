import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { videoHoldSearchUsed } from '@boardsesh/analytics';
import { countFilteredHolds } from '@boardsesh/climb-filters';
import type { AttemptProject } from '../../lib/attempts/types';
import { trackVideoImport } from '../../lib/track-video-import';
import { sameWall, sharedBoardConfig } from '../../lib/boards/shared-climb';
import { litHistory, loggedBoardId, loggedLayout } from '../../lib/which-climb/lit-history';
import type { LineUp } from '../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../lib/which-climb/lit-targets';
import type { VideoGridFrame } from '../../lib/which-climb/video-grid-frame';
import type { LightSource } from './light-video';
import type { MarkedHolds } from '../../lib/which-climb/marked-holds';
import { boardsAsBuilt, type SearchedBoard } from '../../lib/which-climb/searched-boards';
import type { KnownClimbs } from './use-which-climb';
import { useSearchedBoards } from './use-searched-boards';

/** What the screen that finds a climb by its holds gets to work with. */
export type HoldSteps = {
  boards: readonly SearchedBoard[];
  /** Available on a single video with a downloaded catalogue. Null alignment opens the bare hold map. */
  lights?: {
    target: LitHoldTarget;
    source?: LightSource;
    active?: boolean;
    allowPair?: boolean;
    accepted?: LineUp;
    acceptedAt?: RefObject<number>;
    onAccept?: (lineUp: LineUp | null, atSeconds?: number) => void;
    onScan: (lineUp: LineUp | null, atSeconds: number, aligned?: VideoGridFrame) => void;
  };
  /** What is marked so far. It stays when they go back to the list without a search. */
  draft: MarkedHolds;
  onDraft: (draft: MarkedHolds) => void;
  onBack: () => void;
  /** Shows the climbs with these holds. `count` is how many there are, when that is known. */
  onShow: (marked: MarkedHolds, count: number | null) => void;
};

const likeliest = ({ current, match }: KnownClimbs): AttemptProject | undefined =>
  current ??
  (match?.suggested ?? match?.candidates[0] ?? match?.next)?.project ??
  loggedLayout(match) ??
  match?.nearest?.project;

/** The holds that are marked in a video, and whether they are being marked right now. */
export function useHoldSearch(known: KnownClimbs, isOffline: boolean, downloads: readonly LitHoldTarget[]) {
  const { walls, knownWalls } = useSearchedBoards(isOffline);
  const boards = useMemo(() => {
    const available = boardsAsBuilt(walls);
    // Downloads can outlive the list of recent board cards. Don't merge different kits on one layout.
    for (const { board, label } of downloads) {
      if (!available.some(({ config }) => sameWall(config, board.config))) {
        available.push({ ...board, name: label });
      }
    }
    return available;
  }, [walls, downloads]);
  const [given, setDraft] = useState<MarkedHolds | null>(null);
  const [marked, setMarked] = useState<MarkedHolds | null>(null);
  const [isOpen, setOpen] = useState(false);

  const climb = likeliest(known);
  const wallUuid = known.match?.wallUuid;
  const filmed = walls.find((wall) => wall.uuid === wallUuid);
  const boardId = loggedBoardId(known.match);
  const logged = boardId ? walls.find((wall) => wall.boardId === boardId) : undefined;
  const preferDisplay = known.match?.suggested?.tickAt === null;
  const identified = (preferDisplay ? [filmed, logged] : [logged, filmed]).find(
    (wall) => wall && wall.boardType === climb?.boardName && wall.layoutId === climb.layoutId,
  );
  // The board the video is most likely of, and else the one they are on.
  const guess =
    (identified && boards.find(({ config }) => sameWall(config, sharedBoardConfig(identified)))) ??
    boards.find(({ config }) => config.boardName === climb?.boardName && config.layoutId === climb.layoutId) ??
    boards.at(0);
  const guessed = useMemo(() => (guess ? { board: guess, holds: {} } : null), [guess]);
  const draft = given ?? guessed;
  // The same layout can be installed on several different sizes or sets.
  // Drop history tied to another kit when the climber switches walls.
  const confirmedWall =
    filmed && given && sameWall(given.board.config, sharedBoardConfig(filmed)) ? filmed.uuid : undefined;
  const history = useMemo(() => {
    if (!given || known.isMatching || !known.match) {
      return undefined;
    }
    const otherKits = new Set(
      knownWalls.flatMap((wall) =>
        wall.boardId && !sameWall(given.board.config, sharedBoardConfig(wall)) ? [wall.boardId] : [],
      ),
    );
    const hints = litHistory(known.match, given.board, confirmedWall, otherKits);
    return hints.size ? hints : undefined;
  }, [given, known.match, known.isMatching, confirmedWall, knownWalls]);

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
  // A downloaded wall can vanish with the editor closed. Suppress it immediately, before cleanup runs.
  const missing = [given, marked].some(
    (choice) => choice && !boards.some(({ config }) => sameWall(config, choice.board.config)),
  );
  return {
    scope: { draft: given?.board, applied: marked?.board, missing },
    history,
    marked: missing ? null : marked,
    /** Nothing to do while they have no board. */
    open: draft && !missing ? open : null,
    clear,
    close,
    finish,
    steps: isOpen && !missing && draft ? { boards, draft, onDraft: setDraft, onBack: close, onShow: show } : null,
  };
}
