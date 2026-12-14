/**
 * "My climbs" under the creator's tools: a collapsed row with the climber's
 * draft count that expands in place into their most recent drafts, so one tap
 * picks a previous draft back up. This is the view model only; the app reads
 * the drafts, persists the expanded state and draws the rows.
 */

/** How many drafts the expanded shelf lists before "See all in My climbs". */
export const MY_CLIMBS_SHELF_LIMIT = 5;

/** Why the account's drafts can't be read right now (the app's offline ladder). */
export type MyClimbsShelfBlockedReason = 'offline' | 'offline_mode' | 'backend_unreachable' | 'error';

/** One row: a draft in the account, or a working copy only this phone holds. */
export type MyClimbsShelfEntry<AccountDraft, PhoneDraft> =
  | { kind: 'account'; key: string; climb: AccountDraft }
  | { kind: 'phone'; key: string; draft: PhoneDraft };

/**
 * The line the expanded shelf shows under its rows, above "See all in My
 * climbs". `rows` means the rows say it all; `loading` and `blocked` can sit
 * under this phone's own copies, which are readable without the account.
 */
export type MyClimbsShelfBody =
  | { kind: 'rows' }
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'blocked'; reason: MyClimbsShelfBlockedReason };

export type MyClimbsShelfInput<AccountDraft extends { uuid: string }, PhoneDraft extends { boardKey: string }> = {
  signedIn: boolean;
  /** The first page of the account's drafts, last edited first. Undefined until it loads. */
  accountDrafts: readonly AccountDraft[] | undefined;
  /** Every draft the account holds, from the same answer. */
  accountTotal: number | undefined;
  /** Working copies on this phone the account has not got yet, every board, newest first. */
  phoneDrafts: readonly PhoneDraft[];
  /** The climb open in the editor: its uuid (an edit, or the row autosave made). Never listed. */
  currentClimbUuids: readonly (string | null | undefined)[];
  /** The phone slot the editor is writing. Never listed. */
  currentSlotKey: string | null;
  /** Set when the account's drafts could not be read and there is nothing cached. */
  blockedReason: MyClimbsShelfBlockedReason | null;
};

export type MyClimbsShelf<AccountDraft, PhoneDraft> = {
  /** Signed out there is no My climbs, so no row. */
  visible: boolean;
  /**
   * The number in "My climbs · 3 drafts", or null for the plain "My climbs"
   * (none yet, or not known). Until the account answers the number is not
   * known, even when this phone holds copies: a count of just those would
   * read as the whole of My climbs.
   */
  draftCount: number | null;
  /** At most `MY_CLIMBS_SHELF_LIMIT` rows: this phone's first, then the account's. */
  entries: MyClimbsShelfEntry<AccountDraft, PhoneDraft>[];
  body: MyClimbsShelfBody;
};

/**
 * The shelf for one render. The draft open in the editor is left out of the
 * rows and, when the account's page holds it, out of the count, so "1 draft"
 * never expands to an empty list.
 */
export function deriveMyClimbsShelf<AccountDraft extends { uuid: string }, PhoneDraft extends { boardKey: string }>(
  input: MyClimbsShelfInput<AccountDraft, PhoneDraft>,
): MyClimbsShelf<AccountDraft, PhoneDraft> {
  if (!input.signedIn) {
    return { visible: false, draftCount: null, entries: [], body: { kind: 'empty' } };
  }

  const current = new Set(input.currentClimbUuids.filter((uuid): uuid is string => typeof uuid === 'string'));
  const accountDrafts = input.accountDrafts ?? [];
  const otherAccountDrafts = accountDrafts.filter((climb) => !current.has(climb.uuid));
  const otherPhoneDrafts = input.phoneDrafts.filter((draft) => draft.boardKey !== input.currentSlotKey);

  const entries: MyClimbsShelfEntry<AccountDraft, PhoneDraft>[] = [
    ...otherPhoneDrafts.map((draft) => ({ kind: 'phone' as const, key: `phone:${draft.boardKey}`, draft })),
    ...otherAccountDrafts.map((climb) => ({ kind: 'account' as const, key: `account:${climb.uuid}`, climb })),
  ].slice(0, MY_CLIMBS_SHELF_LIMIT);

  const accountCount =
    input.accountTotal === undefined
      ? null
      : Math.max(0, input.accountTotal - (accountDrafts.length - otherAccountDrafts.length));
  const total = accountCount === null ? 0 : accountCount + otherPhoneDrafts.length;
  const draftCount = total > 0 ? total : null;

  let body: MyClimbsShelfBody;
  if (input.accountDrafts === undefined) {
    body = input.blockedReason ? { kind: 'blocked', reason: input.blockedReason } : { kind: 'loading' };
  } else {
    body = entries.length > 0 ? { kind: 'rows' } : { kind: 'empty' };
  }

  return { visible: true, draftCount, entries, body };
}
