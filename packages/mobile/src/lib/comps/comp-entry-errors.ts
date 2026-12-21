import type { Comp, MyCompEntry } from '@boardsesh/graphql/operations';
import { extractGraphqlCode } from '../graphql/extract-error-message';

// What went wrong when a climber joins, leaves or claims a comp entry (epic
// #8916, slice 7), read from the GraphQL error code, never its message. The
// server answers CONFLICT for several cases; the climber's own entries and the
// public comp tell them apart.

export type CompEntryFailure =
  /** The claim code is past its 15 minutes, altered or forged. */
  | 'expired'
  /** The entry the code is for already belongs to another account. */
  | 'already_claimed'
  /** The climber already has an entry in that category. */
  | 'already_entered'
  /** CONFLICT on a claim the phone can't place: one of the two above. */
  | 'taken'
  /** The comp or category no longer takes entries, or the category started (leave). */
  | 'closed'
  /** The comp is gone, or hidden from this climber. */
  | 'not_found'
  /** Signed out. */
  | 'signed_out'
  /** The server's `gym-comps` flag is off, or claim codes are down. */
  | 'unavailable'
  | 'invalid_name'
  /** No answer: offline, or the server is unreachable. */
  | 'unknown';

function codeOf(error: unknown): string | null {
  if (error && typeof error === 'object') {
    const lifted = (error as { extensions?: { code?: unknown } | null }).extensions?.code;
    if (typeof lifted === 'string') {
      return lifted;
    }
  }
  return extractGraphqlCode(error);
}

function baseFailure(code: string | null): CompEntryFailure | null {
  switch (code) {
    case 'NOT_FOUND':
      return 'not_found';
    case 'UNAUTHENTICATED':
      return 'signed_out';
    case 'FEATURE_DISABLED':
    case 'SERVICE_UNAVAILABLE':
      return 'unavailable';
    default:
      return null;
  }
}

/** A failed join. CONFLICT is `already_entered` when the climber's entries show it, else `closed`. */
export function joinFailure(
  error: unknown,
  context: { categoryUuid: string; myEntries: readonly MyCompEntry[] },
): CompEntryFailure {
  const code = codeOf(error);
  if (code === 'CONFLICT') {
    return context.myEntries.some((entry) => entry.categoryUuid === context.categoryUuid)
      ? 'already_entered'
      : 'closed';
  }
  if (code === 'BAD_USER_INPUT' || code === 'VALIDATION_FAILED') {
    return 'invalid_name';
  }
  return baseFailure(code) ?? 'unknown';
}

/** A failed leave: CONFLICT means the category has started. */
export function leaveFailure(error: unknown): CompEntryFailure {
  const code = codeOf(error);
  return code === 'CONFLICT' ? 'closed' : (baseFailure(code) ?? 'unknown');
}

/**
 * A failed claim. With the comp (from the link's `comp` parameter) and the
 * climber's entries in it, CONFLICT splits into `already_entered` (they have an
 * entry in the code's category) and `already_claimed`; without them it is
 * `taken`.
 */
export function claimFailure(
  error: unknown,
  context: { entrantUuid: string | null; comp: Comp | null; myEntries: readonly MyCompEntry[] | null },
): CompEntryFailure {
  const code = codeOf(error);
  if (code === 'BAD_USER_INPUT' || code === 'VALIDATION_FAILED') {
    return 'expired';
  }
  if (code !== 'CONFLICT') {
    return baseFailure(code) ?? 'unknown';
  }
  const { entrantUuid, comp, myEntries } = context;
  if (!entrantUuid || !comp || !myEntries) {
    return 'taken';
  }
  const category = comp.categories.find((candidate) =>
    candidate.entrants.some((entrant) => entrant.uuid === entrantUuid),
  );
  if (!category) {
    return 'taken';
  }
  return myEntries.some((entry) => entry.categoryUuid === category.uuid) ? 'already_entered' : 'already_claimed';
}
