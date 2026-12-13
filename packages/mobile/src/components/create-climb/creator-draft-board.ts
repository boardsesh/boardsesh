import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { resolveClimbRenderBoard } from '../../lib/boards/climb-render-board';
import { draftEditBoard } from '../../lib/my-climbs/my-climbs-drafts';

type DraftBoardClimb = Pick<
  Climb,
  'boardType' | 'layoutId' | 'angle' | 'frames' | 'compatibleSizeIds' | 'missingHoldCount' | 'renderBoard'
>;

/**
 * The board a draft's row is drawn on in the creator's My climbs shelf: the
 * board open in the editor when the draft fits it, else the draft's own.
 */
export function creatorDraftRowBoard(climb: DraftBoardClimb, editorBoard: BoardConfig): BoardConfig {
  return resolveClimbRenderBoard(climb, editorBoard)?.boardConfig ?? editorBoard;
}

/**
 * The board the editor reopens on for a draft picked from that shelf, chosen the
 * way My climbs › Drafts chooses it (`draftEditBoard`, then the same render
 * check `openEdit` runs): the climber's own board for the draft's layout when
 * they have one, else the row's board, always at the draft's angle. A draft
 * from another board or angle therefore opens on that board.
 */
export function creatorDraftEditBoard(climb: DraftBoardClimb, editorBoard: BoardConfig): BoardConfig {
  const editBoard = draftEditBoard(climb, creatorDraftRowBoard(climb, editorBoard));
  return resolveClimbRenderBoard(climb, editBoard)?.boardConfig ?? editBoard;
}
