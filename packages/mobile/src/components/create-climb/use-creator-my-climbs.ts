import { useCallback, useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { deriveMyClimbsShelf, type MyClimbsShelf, type MyClimbsShelfEntry } from '@boardsesh/create-climb-react';
import { useMyDraftClimbs } from '../../lib/graphql/hooks';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { setSectionExpanded, useSectionExpanded } from '../../lib/section-expand-store';
import type { PhoneOnlyDraft } from '../../lib/create-climb-draft-store';

/** The expand-state key in the shared section store, so the shelf stays as the climber left it. */
export const CREATE_MY_CLIMBS_SECTION_KEY = 'createMyClimbs';

export type CreatorMyClimbsEntry = MyClimbsShelfEntry<Climb, PhoneOnlyDraft>;

export type CreatorMyClimbs = MyClimbsShelf<Climb, PhoneOnlyDraft> & {
  /** Open, as the climber last left it (collapsed until they open it once). */
  expanded: boolean;
  /** Open or close it, and remember that. */
  toggle: () => void;
};

type UseCreatorMyClimbsArgs = {
  signedIn: boolean;
  /** This board's working copies only the phone holds (`useCreateClimbDrafts`). */
  phoneDrafts: readonly PhoneOnlyDraft[];
  /** Re-read the phone's slots: they are read once when the editor opens. */
  refreshPhoneDrafts: () => void;
  /** The climb open in the editor, never offered back to itself. */
  currentClimbUuids: readonly (string | null | undefined)[];
  /** The phone slot the editor is writing, or null for an edit or a remix. */
  currentSlotKey: string | null;
};

/**
 * "My climbs" under the creator's tools: the climber's drafts from every board
 * (the same owner-only query as My climbs › Drafts, so the two share a cache),
 * this board's phone-only copies, and whether the shelf is open.
 *
 * The drafts are read on open even while the shelf is closed: the collapsed
 * row carries the count. Offline the cached answer stays (`myDraftClimbs` is
 * not persisted, so that is this session's), otherwise the shelf says why.
 */
export function useCreatorMyClimbs({
  signedIn,
  phoneDrafts,
  refreshPhoneDrafts,
  currentClimbUuids,
  currentSlotKey,
}: UseCreatorMyClimbsArgs): CreatorMyClimbs {
  const { userId } = useStoredUserId(signedIn);
  const query = useMyDraftClimbs(signedIn ? userId : undefined, signedIn);
  const offline = useOfflineQueryState(query);
  const pages = query.data?.pages;
  const accountDrafts = useMemo(() => pages?.flatMap((page) => page.climbs), [pages]);
  const accountTotal = pages?.[0]?.totalCount;
  const [firstCurrent, secondCurrent] = currentClimbUuids;

  const shelf = useMemo(
    () =>
      deriveMyClimbsShelf<Climb, PhoneOnlyDraft>({
        signedIn,
        accountDrafts,
        accountTotal,
        phoneDrafts,
        currentClimbUuids: [firstCurrent, secondCurrent],
        currentSlotKey,
        blockedReason: offline.reason,
      }),
    [signedIn, accountDrafts, accountTotal, phoneDrafts, firstCurrent, secondCurrent, currentSlotKey, offline.reason],
  );

  const { expanded: storedExpanded } = useSectionExpanded(CREATE_MY_CLIMBS_SECTION_KEY);
  const expanded = storedExpanded ?? false;
  const { refetch } = query;
  const canRefetch = signedIn && !offline.isOffline;
  const toggle = useCallback(() => {
    const next = !expanded;
    setSectionExpanded(CREATE_MY_CLIMBS_SECTION_KEY, next);
    if (next) {
      // Opening is when the climber looks: catch up with a draft saved since.
      refreshPhoneDrafts();
      if (canRefetch) void refetch();
    }
  }, [expanded, refreshPhoneDrafts, canRefetch, refetch]);

  return useMemo(() => ({ ...shelf, expanded, toggle }), [shelf, expanded, toggle]);
}
