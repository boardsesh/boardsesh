import { useCallback } from 'react';
import { useNavigation, useRouter } from 'expo-router';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { track } from '../../lib/analytics';
import { nowMs } from '../../lib/clock';
import { draftAgeDays, isCrossBoardDraft } from '../../lib/my-climbs/my-climbs-drafts';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { creatorDraftEditBoard } from './creator-draft-board';
import { routeBelowIsMyClimbs } from './route-below-is-my-climbs';
import type { CreateClimbCloseSummary } from './use-create-climb-screen';
import type { CreatorMyClimbsEntry } from './use-creator-my-climbs';

/** Makes each draft picked from My climbs a distinct editor key, even twice in one millisecond. */
let draftOpenCounter = 0;

/**
 * The route params for the editor on `board`: an edit of `editClimbUuid`, or a
 * blank climb. Every remix param is cleared, so a remix can't leak into the
 * next climb.
 */
export function editorParams(board: BoardConfig, editClimbUuid?: string) {
  return {
    boardName: board.boardName,
    layoutId: String(board.layoutId),
    sizeId: String(board.sizeId),
    setIds: board.setIds,
    angle: String(board.angle),
    editClimbUuid,
    forkFrames: undefined,
    forkName: undefined,
    forkDescription: undefined,
    forkCharacteristics: undefined,
    forkParentUuid: undefined,
  };
}

type UseCreatorDraftSwitchArgs = {
  /** The board open in the editor. */
  board: BoardConfig;
  activeBoard: UserBoard | null | undefined;
  /** Settles the climb on screen, as the X does, and says how it was kept. */
  prepareClose: () => CreateClimbCloseSummary;
  /** Sends `Create Climb Closed` for the climb being left. */
  trackClosed: (summary: Pick<CreateClimbCloseSummary, 'outcome' | 'holdCount'>) => void;
  leaveEditor: () => void;
  /** Opens My climbs on its Drafts side. */
  openMyDrafts: () => void;
  showCloseNotice: (notice: CreateClimbCloseSummary['notice'], climbUuid: string | null) => void;
  /** Back to step 1, where the picked draft opens. */
  onStepToBoard: () => void;
};

/**
 * Where the creator's My climbs shelf goes: a draft tap swaps the editor onto
 * that draft in place, and "See all in My climbs" leaves for the full list.
 * Both settle the climb on screen first, so nothing is lost by switching.
 */
export function useCreatorDraftSwitch({
  board,
  activeBoard,
  prepareClose,
  trackClosed,
  leaveEditor,
  openMyDrafts,
  showCloseNotice,
  onStepToBoard,
}: UseCreatorDraftSwitchArgs) {
  const router = useRouter();
  const navigation = useNavigation();

  const handleOpenDraft = useCallback(
    (entry: CreatorMyClimbsEntry) => {
      // Settle the climb on screen first, exactly as a close does: a background
      // save still waiting on its timer goes now, and the phone slot is written
      // as the editor unmounts. Nothing is lost by switching. The climb being
      // left closes the way the X closes it, outcome and all.
      trackClosed(prepareClose());
      // Re-enter the editor on the picked draft so the controller re-seeds
      // holds/name/description cleanly. The route keys the editor on these
      // params, so it remounts with a fresh editing session and undo history.
      // An account draft opens as an edit of its row, on its own board and
      // angle the way My climbs › Drafts opens it; a phone-only one opens the
      // board and angle it was painted at, whose slot restores it.
      // `draftOpen` is a fresh token in the editor's key: an angle change alone
      // keeps the editor mounted (session sync moves the angle), so without it a
      // phone draft at another angle would never restore, and the blank editor
      // would autosave over that draft's slot.
      onStepToBoard();
      draftOpenCounter += 1;
      const draftOpen = `${Date.now().toString(36)}-${draftOpenCounter}`;
      if (entry.kind === 'account') {
        const { climb } = entry;
        track(SHARED_EVENTS.ClimbDraftOpened, {
          source: 'creator_my_climbs',
          boardType: climb.boardType ?? board.boardName,
          draftAgeDays: draftAgeDays(climb.updated_at, nowMs()),
          crossBoard: isCrossBoardDraft(climb, activeBoard),
        });
        router.setParams({
          ...editorParams(creatorDraftEditBoard(climb, board), climb.uuid),
          source: 'draft',
          draftOpen,
        });
      } else {
        const { board: draftBoard, draft } = entry.draft;
        const editedAt = draft.updatedAtMs;
        track(SHARED_EVENTS.ClimbDraftOpened, {
          source: 'creator_my_climbs',
          boardType: draftBoard.boardName,
          draftAgeDays: draftAgeDays(editedAt ? new Date(editedAt).toISOString() : null, nowMs()),
          crossBoard: isCrossBoardDraft(
            { boardType: draftBoard.boardName, layoutId: draftBoard.layoutId },
            activeBoard,
          ),
        });
        router.setParams({
          ...editorParams(draftBoard, undefined),
          source: 'draft',
          draftOpen,
        });
      }
    },
    [prepareClose, trackClosed, onStepToBoard, router, board, activeBoard],
  );

  // "See all in My climbs" leaves the editor the way the X does (the climb is
  // settled and kept), then opens My climbs on Drafts. The "saved to your
  // drafts" toast would only point at the page that is opening, so it is left
  // out; a climb kept on this phone still says so, since My climbs can't list it.
  // Opened from My climbs itself, leaving is the whole trip: a second copy of
  // the page would stack on the first.
  const handleSeeAllDrafts = useCallback(() => {
    const backToMyClimbs = routeBelowIsMyClimbs(navigation.getState());
    const summary = prepareClose();
    trackClosed(summary);
    leaveEditor();
    if (!backToMyClimbs) {
      openMyDrafts();
    }
    if (summary.notice === 'phone') {
      showCloseNotice('phone', summary.climbUuid);
    }
  }, [navigation, prepareClose, trackClosed, leaveEditor, openMyDrafts, showCloseNotice]);

  return { handleOpenDraft, handleSeeAllDrafts };
}
