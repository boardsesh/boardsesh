import { useCallback, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/queue';
import { useClimbLaterHeldCount, useClimbLaterSaves, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { formatRenderBoardLabel } from '../../lib/boards/climb-render-board';
import { useClimbLaterClearState } from '../../lib/climb-later/climb-later-clear-state';
import { putOnClimbLater, takeOffClimbLater, type ClimbLaterFailure } from '../../lib/climb-later/climb-later-session';
import { asSavedClimb, saveOfListedClimb } from '../../lib/climb-later/saved-climb-view';
import type { PlaylistRenderBoard } from '../../lib/playlists/use-playlist-render-board';
import { useToast } from '../../providers/toast-provider';
import type { PlaylistDetailEmptyState, PlaylistEntryRows } from '../playlist/playlist-detail-types';
import { ClimbLaterListMenu } from './ClimbLaterListMenu';
import { ClimbLaterClearingNote, ClimbLaterNotOnPhoneNote, useClimbLaterEmptyState } from './climb-later-notes';
import { useClearClimbLater } from './use-clear-climb-later';

export type ClimbLaterList = {
  /** The server has no Climb later yet. */
  unsupported: boolean;
  /** The rows as they were saved: direction and angle. */
  asSaved: (climbs: Climb[]) => Climb[];
  entryRows: PlaylistEntryRows;
  /** The header's ⋯, while there is something to clear. */
  actions: () => ReactNode;
  /** Above the rows: the list is being cleared, or saved climbs this phone has no copy of. */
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
  const { t } = useTranslation(['playlists', 'common']);
  const { t: tBoards } = useTranslation('boards');
  const { showToast } = useToast();
  const status = useClimbLaterStatus();
  const saves = useClimbLaterSaves();
  const heldCount = useClimbLaterHeldCount();
  const clearState = useClimbLaterClearState();
  const onClear = useClearClimbLater();

  const asSaved = useCallback(
    // `saves` is what the store read depends on.
    (climbs: Climb[]) => (saves.length > 0 ? climbs.map((climb) => asSavedClimb(climb, renderBoard)) : climbs),
    [saves, renderBoard],
  );

  const onFailure = useCallback(
    (reason: ClimbLaterFailure) => {
      const message = reason === 'full' ? t('common:climbLater.errors.full') : t('common:climbLater.errors.failed');
      showToast(message, 'error');
    },
    [showToast, t],
  );
  const onRemove = useCallback(
    (climb: Climb) => {
      if (!climb.boardType) {
        return;
      }
      const target = {
        boardType: climb.boardType,
        climbUuid: climb.uuid,
        angle: climb.angle,
        isMirror: climb.mirrored,
      };
      const taken = takeOffClimbLater(target, 'list', onFailure);
      if (taken) {
        showToast(t('common:climbLater.removedFrom'), 'success', undefined, {
          label: t('common:climbLater.undo'),
          onPress: () => putOnClimbLater(taken.removed, 'list', onFailure),
        });
      }
    },
    [onFailure, showToast, t],
  );
  const hasActiveBoard = renderBoard !== null;
  const detailText = useCallback<PlaylistEntryRows['detailText']>(
    (climb, { board, fits }) => {
      const onActiveBoard = fits && hasActiveBoard;
      const savedAngle = saveOfListedClimb(climb)?.angle ?? null;
      const parts = onActiveBoard ? [] : [formatRenderBoardLabel(board, tBoards('mobile.boardDetail.spray.kind'))];
      if (savedAngle !== null && !(onActiveBoard && savedAngle === board.angle)) {
        parts.push(t('library.smart.climbLater.savedAt', { angle: savedAngle }));
      }
      return parts.length > 0 ? parts.join(' · ') : undefined;
    },
    // `saves`: a climb saved again keeps its row but can change its angle.
    [saves, hasActiveBoard, t, tBoards],
  );
  const entryRows = useMemo<PlaylistEntryRows>(() => ({ detailText, onRemove }), [detailText, onRemove]);

  // Offered on a list that looks empty too: the climbs sent since are held, and
  // count towards the limit. Null is "this phone cannot say", not zero.
  // Nor does an empty phone mean an empty list after a clear that did not finish.
  const canClear = clearState === 'unfinished' || (clearState !== 'running' && heldCount !== 0);
  const actions = useCallback(() => (canClear ? <ClimbLaterListMenu onClear={onClear} /> : null), [canClear, onClear]);

  const notice = useMemo(() => {
    if (clearState === 'running') {
      return <ClimbLaterClearingNote />;
    }
    return notOnPhoneCount > 0 ? <ClimbLaterNotOnPhoneNote count={notOnPhoneCount} /> : null;
  }, [clearState, notOnPhoneCount]);
  const holdsSentClimbs = heldCount !== null && heldCount > 0 && saves.length === 0;
  const emptyState = useClimbLaterEmptyState({ notOnPhoneCount, holdsSentClimbs, clearState });

  const unsupported = status === 'unsupported';
  return useMemo(
    () => (enabled ? { unsupported, asSaved, entryRows, actions, notice, emptyState } : null),
    [enabled, unsupported, asSaved, entryRows, actions, notice, emptyState],
  );
}
