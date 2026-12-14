import { useCallback, useMemo, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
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
  /** Working copies only the phone holds, every board (`useCreateClimbDrafts`). */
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
 * this phone's own copies, and whether the shelf is open.
 *
 * The drafts are read on open even while the shelf is closed: the collapsed
 * row carries the count. The editor's background autosave only marks them
 * stale, so they are asked for again when the shelf opens or the editor comes
 * back into focus. Offline the cached answer stays (`myDraftClimbs` is not
 * persisted, so that is this session's), otherwise the shelf says why.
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

  const derived = useMemo(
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
  const entries = useStableEntries(derived.entries);
  const shelf = useMemo(() => ({ ...derived, entries }), [derived, entries]);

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
      if (canRefetch) {
        void refetch();
      }
    }
  }, [expanded, refreshPhoneDrafts, canRefetch, refetch]);

  // Back in focus (from sign-in, a sheet or the app switcher): catch up, as an
  // open does. The first focus is the open, which the query already covers.
  const catchUpRef = useRef({ refreshPhoneDrafts, refetch, canRefetch });
  catchUpRef.current = { refreshPhoneDrafts, refetch, canRefetch };
  const hasFocusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        return;
      }
      const latest = catchUpRef.current;
      latest.refreshPhoneDrafts();
      if (latest.canRefetch) {
        void latest.refetch();
      }
    }, []),
  );

  return useMemo(() => ({ ...shelf, expanded, toggle }), [shelf, expanded, toggle]);
}

/**
 * The same row object for a draft that has not changed, so a memoised row
 * skips its render when something else on the shelf moves (a phone copy
 * re-read, the current draft's row arriving). React Query keeps an unchanged
 * climb's object across refetches; a phone slot is re-read from storage, so it
 * matches on its last edit instead.
 */
function useStableEntries(entries: CreatorMyClimbsEntry[]): CreatorMyClimbsEntry[] {
  const previousRef = useRef(new Map<string, CreatorMyClimbsEntry>());
  return useMemo(() => {
    const previous = previousRef.current;
    const next = new Map<string, CreatorMyClimbsEntry>();
    const stable = entries.map((entry) => {
      const before = previous.get(entry.key);
      const kept = before && sameDraft(before, entry) ? before : entry;
      next.set(entry.key, kept);
      return kept;
    });
    previousRef.current = next;
    return stable;
  }, [entries]);
}

function sameDraft(before: CreatorMyClimbsEntry, after: CreatorMyClimbsEntry): boolean {
  if (before.kind === 'account' && after.kind === 'account') {
    return before.climb === after.climb;
  }
  if (before.kind === 'phone' && after.kind === 'phone') {
    return (
      before.draft.boardKey === after.draft.boardKey &&
      before.draft.draft.updatedAtMs === after.draft.draft.updatedAtMs &&
      before.draft.draft.name === after.draft.draft.name
    );
  }
  return false;
}
