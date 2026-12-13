import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Climb, ClimbSearchInput } from '@boardsesh/shared-schema';
import { useSearchClimbs, useDeleteDraftClimb } from '../../lib/graphql/hooks';
import {
  clearDraft,
  createClimbDraftBoardPrefix,
  createClimbDraftKey,
  listPhoneOnlyDrafts,
  type PhoneOnlyDraft,
} from '../../lib/create-climb-draft-store';
import type { CreateClimbBoard } from './use-create-climb-screen';

export type CreateClimbDrafts = {
  /** The climber's drafts in the account for this board and angle, newest first. */
  serverDrafts: Climb[];
  /** Working copies only this phone holds for this board, any angle. */
  phoneDrafts: PhoneOnlyDraft[];
  /** Both lists together: the "Continue a draft · N" number. */
  count: number;
  /**
   * How many drafts the account holds here, or null while unknown (signed out,
   * offline, still loading or failed). For `Create Climb Opened` and "Draft N".
   */
  ownDraftCount: number | null;
  /** True once the account answered (or will not be asked). */
  settled: boolean;
  /** Re-read the phone's slots (the list is read once on open). */
  refreshPhoneDrafts: () => void;
  deleteServerDraft: (climb: Climb) => void;
  /** The same, by uuid: for a draft the editor itself discarded. */
  deleteServerDraftByUuid: (uuid: string) => void;
  deletePhoneDraft: (draft: PhoneOnlyDraft) => void;
};

/**
 * The drafts the editor can pick up: the account's (the same query the old Open
 * drafts table ran, now fetched when the editor opens so step 1 can show a
 * count) and the phone's own, which My climbs cannot list because smart lists
 * read the server.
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
  const serverDrafts = useMemo(() => data?.climbs ?? [], [data]);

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
  const deleteServerDraft = useCallback(
    (climb: Climb) => deleteServerDraftByUuid(climb.uuid),
    [deleteServerDraftByUuid],
  );
  const deletePhoneDraft = useCallback((draft: PhoneOnlyDraft) => {
    setPhoneDrafts((previous) => previous.filter((entry) => entry.boardKey !== draft.boardKey));
    void clearDraft(draft.boardKey).catch(() => {
      // The slot is still there: read it back so the row returns.
      setPhoneEpoch((epoch) => epoch + 1);
    });
  }, []);

  const settled = !signedIn || isSuccess || isError;
  const ownDraftCount = signedIn && isSuccess ? serverDrafts.length : null;

  return {
    serverDrafts,
    phoneDrafts,
    count: serverDrafts.length + phoneDrafts.length,
    ownDraftCount,
    settled,
    refreshPhoneDrafts,
    deleteServerDraft,
    deleteServerDraftByUuid,
    deletePhoneDraft,
  };
}
