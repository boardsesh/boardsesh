import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { useSearchClimbs, useDeleteDraftClimb } from '../../lib/graphql/hooks';
import {
  createClimbDraftBoardPrefix,
  createClimbDraftKey,
  listPhoneOnlyDrafts,
  type PhoneOnlyDraft,
} from '../../lib/create-climb-draft-store';
import type { CreateClimbBoard } from './use-create-climb-screen';

export type CreateClimbDrafts = {
  /** Working copies only this phone holds for this board, any angle: the My climbs shelf lists them. */
  phoneDrafts: PhoneOnlyDraft[];
  /**
   * How many drafts the account holds here, or null while unknown (signed out,
   * offline, still loading or failed). For `Create Climb Opened` and "Draft N".
   */
  ownDraftCount: number | null;
  /** True once the account answered (or will not be asked). */
  settled: boolean;
  /** Re-read the phone's slots (the list is read once on open). */
  refreshPhoneDrafts: () => void;
  /** Delete an account draft by uuid: for a draft the editor itself discarded. */
  deleteServerDraftByUuid: (uuid: string) => void;
};

/**
 * What the editor knows about the climber's drafts here: how many the account
 * holds for this board and angle (for `Create Climb Opened` and "Draft N"), and
 * the phone's own copies, which My climbs cannot list because it reads the
 * server. The My climbs shelf reads every board's drafts itself.
 */
export function useCreateClimbDrafts(board: CreateClimbBoard, signedIn: boolean): CreateClimbDrafts {
  const deleteDraft = useDeleteDraftClimb();
  const searchInput = useMemo<ClimbSearchInput>(
    () => ({
      boardName: board.boardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
      angle: board.angle,
      page: 0,
      pageSize: 50,
      onlyDrafts: true,
      draftScope: 'OWN',
      sortBy: 'creation',
      sortOrder: 'desc',
    }),
    [board.boardName, board.layoutId, board.sizeId, board.setIds, board.angle],
  );
  const { data, isSuccess, isError } = useSearchClimbs(searchInput, signedIn);

  const boardPrefix = useMemo(
    () => createClimbDraftBoardPrefix(createClimbDraftKey(board)),
    // createClimbDraftKey reads the board fields only.
    [board],
  );
  const [phoneDrafts, setPhoneDrafts] = useState<PhoneOnlyDraft[]>([]);
  const [phoneEpoch, setPhoneEpoch] = useState(0);
  useEffect(() => {
    let cancelled = false;
    listPhoneOnlyDrafts(boardPrefix)
      .then((found) => {
        if (!cancelled) setPhoneDrafts(found);
      })
      .catch(() => {
        if (!cancelled) setPhoneDrafts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [boardPrefix, phoneEpoch]);
  const refreshPhoneDrafts = useCallback(() => setPhoneEpoch((epoch) => epoch + 1), []);

  const { mutate: mutateDelete } = deleteDraft;
  const deleteServerDraftByUuid = useCallback(
    (uuid: string) => mutateDelete({ uuid, boardType: board.boardName }),
    [mutateDelete, board.boardName],
  );

  const settled = !signedIn || isSuccess || isError;
  const ownDraftCount = signedIn && isSuccess ? (data?.climbs ?? []).length : null;

  return {
    phoneDrafts,
    ownDraftCount,
    settled,
    refreshPhoneDrafts,
    deleteServerDraftByUuid,
  };
}
