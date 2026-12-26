import { useCallback, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/queue';
import { useClimbLaterSaves, useClimbLaterSentCount, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useClimbLaterTaps } from '../../hooks/use-climb-later-taps';
import { formatRenderBoardLabel } from '../../lib/boards/climb-render-board';
import { useIsClimbLaterClearing, useIsClimbLaterCounting } from '../../lib/climb-later/climb-later-clear-state';
import { asSavedClimb, saveOfListedClimb } from '../../lib/climb-later/saved-climb-view';
import type { PlaylistRenderBoard } from '../../lib/playlists/use-playlist-render-board';
import type { PlaylistDetailEmptyState, PlaylistEntryRows } from '../playlist/playlist-detail-types';
import { ClimbLaterListBusy } from './ClimbLaterListBusy';
import { ClimbLaterListMenu } from './ClimbLaterListMenu';
import {
  ClimbLaterClearingNote,
  ClimbLaterCountingNote,
  ClimbLaterNotOnPhoneNote,
  useClimbLaterEmptyState,
} from './climb-later-notes';
import { useClearClimbLater } from './use-clear-climb-later';

export type ClimbLaterList = {
  /** The server has no Climb later yet. */
  unsupported: boolean;
  /** The rows at the angle they were saved at. */
  asSaved: (climbs: Climb[]) => Climb[];
  entryRows: PlaylistEntryRows;
  /** The header's ⋯ while there is something to take off, or a spinner while that runs. */
  actions: () => ReactNode;
  /** Above the rows: climbs are being counted or taken off, or saved climbs this phone has no copy of. */
  notice: ReactNode;
  /** What an empty list says, when nothing filtered it empty. */
  emptyState: PlaylistDetailEmptyState;
};

/**
 * What the Climb later list adds to the smart list screen. Null on any other
 * list, where the store is still read but nothing is drawn from it.
 */
export function useClimbLaterList({
  enabled,
  renderBoard,
  notOnPhoneCount,
}: {
  enabled: boolean;
  /** The board the climber is on. */
  renderBoard: PlaylistRenderBoard | null;
  /** From the offline read: saved climbs the phone has no copy of. */
  notOnPhoneCount: number;
}): ClimbLaterList | null {
  const { t } = useTranslation('playlists');
  const { t: tBoards } = useTranslation('boards');
  const status = useClimbLaterStatus();
  const saves = useClimbLaterSaves();
  const sentCount = useClimbLaterSentCount();
  const isCounting = useIsClimbLaterCounting();
  const isClearing = useIsClimbLaterClearing();
  const onClear = useClearClimbLater();

  const asSaved = useCallback(
    // `saves` is what the store read depends on.
    (climbs: Climb[]) => (saves.length > 0 ? climbs.map((climb) => asSavedClimb(climb, renderBoard)) : climbs),
    [saves, renderBoard],
  );

  const { takeOff } = useClimbLaterTaps();
  const onRemove = useCallback(
    (climb: Climb) => {
      if (climb.boardType) {
        takeOff({ boardType: climb.boardType, climbUuid: climb.uuid, angle: climb.angle }, 'list', climb.name);
      }
    },
    [takeOff],
  );
  const hasActiveBoard = renderBoard !== null;
  const detailText = useCallback<PlaylistEntryRows['detailText']>(
    (climb, { board, fits }) => {
      const onActiveBoard = fits && hasActiveBoard;
      const save = saveOfListedClimb(climb);
      const savedAngle = save?.angle ?? null;
      // The board's name goes last: it is the longest, and a long line loses its end.
      const parts = save?.isSent ? [t('library.smart.climbLater.sent')] : [];
      if (savedAngle !== null && !(onActiveBoard && savedAngle === board.angle)) {
        parts.push(t('library.smart.climbLater.savedAt', { angle: savedAngle }));
      }
      if (!onActiveBoard) {
        parts.push(formatRenderBoardLabel(board, tBoards('mobile.boardDetail.spray.kind')));
      }
      return parts.length > 0 ? parts.join(' · ') : undefined;
    },
    // `saves`: a climb keeps its row when it is sent, or saved again at another angle.
    [saves, hasActiveBoard, t, tBoards],
  );
  const entryRows = useMemo<PlaylistEntryRows>(() => ({ detailText, onRemove }), [detailText, onRemove]);

  // From the store and not the page: a filter can hide every row, or every sent one.
  const canClear = saves.length > 0;
  const isBusy = isCounting || isClearing;
  const hasSent = sentCount > 0;
  const actions = useCallback(() => {
    if (isBusy) {
      return <ClimbLaterListBusy isClearing={isClearing} />;
    }
    return canClear ? <ClimbLaterListMenu hasSent={hasSent} onClear={onClear} /> : null;
  }, [isBusy, isClearing, canClear, hasSent, onClear]);

  const notice = useMemo(() => {
    if (isClearing) {
      return <ClimbLaterClearingNote />;
    }
    if (isCounting) {
      return <ClimbLaterCountingNote />;
    }
    return notOnPhoneCount > 0 ? <ClimbLaterNotOnPhoneNote count={notOnPhoneCount} /> : null;
  }, [isClearing, isCounting, notOnPhoneCount]);
  const emptyState = useClimbLaterEmptyState({ notOnPhoneCount, isClearing });

  const unsupported = status === 'unsupported';
  return useMemo(
    () => (enabled ? { unsupported, asSaved, entryRows, actions, notice, emptyState } : null),
    [enabled, unsupported, asSaved, entryRows, actions, notice, emptyState],
  );
}
