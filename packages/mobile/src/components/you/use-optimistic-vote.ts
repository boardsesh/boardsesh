import { useCallback, useRef, useState } from 'react';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { useVote } from '../../lib/graphql/hooks';

export type OptimisticVote = {
  /** Whether the viewer has upvoted (optimistic while a tap is in flight). */
  voted: boolean;
  /** Upvote count (optimistic while a tap is in flight). */
  count: number;
  /** Toggle the viewer's vote. No-ops while a previous tap is still in flight. */
  toggle: () => void;
  /** True while the vote mutation is in flight. */
  isPending: boolean;
};

type VoteOverride = {
  /** The entity it belongs to: rows are recycled, and an answer can land late. */
  entityId: string;
  count: number;
  voted: boolean;
  /** What the server said when the climber tapped. */
  basisUpvotes: number;
  basisUserVote: number | null;
  /** The server has answered the tap. */
  settled: boolean;
};

/**
 * Optimistic upvote state for a feed entity (sessions or ticks). Layers a local
 * override over the server count / `userVote` so the UI flips instantly,
 * reconciles to the server summary on success, and rolls back on error.
 *
 * The override only lives as long as it knows more than the props do. It is
 * dropped when the row is recycled onto a different entity (FlashList reuses
 * component instances, so one card's vote would bleed onto another), and once
 * the vote has settled and newer server state arrives: the same log can be liked
 * from the card, the list and its thread, and the last one touched has to win.
 *
 * `entityType` defaults to `'session'` so existing session call sites stay
 * unchanged; tick rows pass `'tick'` to reuse the same vote pipeline.
 */
export function useOptimisticVote(
  entityId: string,
  serverUpvotes: number,
  serverUserVote: number | null,
  entityType: SocialEntityType = 'session',
): OptimisticVote {
  // Destructure the stable `mutate` + the `isPending` flag rather than depend on
  // the whole useMutation result — that object is a fresh reference every render,
  // so depending on it would needlessly recreate `toggle` (defeating any memo on
  // consumers). `mutate` is reference-stable; only `isPending` legitimately moves.
  const { mutate: voteMutate, isPending: voteIsPending } = useVote();
  const [override, setOverride] = useState<VoteOverride | null>(null);
  // `isPending` only moves on the next render, so two taps in one frame both
  // read it as false. The second would take back the like the first one gave.
  const inFlightRef = useRef(false);

  const outlived =
    override !== null &&
    (override.entityId !== entityId ||
      (override.settled &&
        (override.basisUpvotes !== serverUpvotes || (override.basisUserVote ?? 0) !== (serverUserVote ?? 0))));
  if (outlived) {
    setOverride(null);
  }
  const current = outlived ? null : override;

  const voted = current ? current.voted : serverUserVote === 1;
  const count = current ? current.count : serverUpvotes;

  const toggle = useCallback(() => {
    if (voteIsPending || inFlightRef.current) {
      return;
    } // guard double-tap
    inFlightRef.current = true;
    const nextVoted = !voted;
    const tapped = { entityId, basisUpvotes: serverUpvotes, basisUserVote: serverUserVote };
    setOverride({ ...tapped, count: Math.max(0, count + (nextVoted ? 1 : -1)), voted: nextVoted, settled: false });
    // The backend's vote mutation only accepts +1/-1 (no 0/null "clear vote"
    // value) — un-voting is done by resending the SAME value already on
    // record, which the resolver detects and deletes. Mobile only ever
    // represents an upvote, so the wire value is always 1; `wantVoted` tells
    // `useVote` which way the tap meant it, so a stale heart cannot turn a like
    // into an unlike.
    voteMutate(
      {
        entityType,
        entityId,
        value: 1,
        wantVoted: nextVoted,
        // A log has the same likes as the videos on it, and those follow from this.
        ...(entityType === 'tick' ? { from: { liked: voted, count } } : {}),
      },
      {
        onSuccess: (summary) => {
          inFlightRef.current = false;
          setOverride({ ...tapped, count: summary.upvotes, voted: summary.userVote === 1, settled: true });
        },
        onError: () => {
          inFlightRef.current = false;
          setOverride(null);
        },
      },
    );
  }, [voteMutate, voteIsPending, voted, count, entityId, entityType, serverUpvotes, serverUserVote]);

  return { voted, count, toggle, isPending: voteIsPending };
}
