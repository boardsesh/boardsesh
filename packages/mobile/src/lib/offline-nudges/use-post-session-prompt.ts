// One decision for the whole post-session screen: does the user get the App
// Store review prompt, the Strava offer, the offline-download prompt, or
// nothing?
//
// Resolving `shouldRequestSessionStoreReview` ONCE and branching on the answer
// is the point. Gating the offline prompt on `isSessionStoreReviewEligible`
// instead would be wrong in the worst direction: that predicate is only
// "totalSends >= 3", while an actual review prompt needs the 90-day cooldown,
// the per-session dedup and `StoreReview.hasAction()` on top — so the offline
// prompt would go quiet on every good session, which is its entire audience,
// and fire mainly after weak ones.
//
// Priority: review > strava > offline. The review is the rarest (OS-limited,
// 90 days); Strava next because its athlete spots run out; the offline prompt
// last because it is always there. The shared 72 h prompt cooldown then hands
// the next session to whichever prompt is still waiting.

import { useEffect, useState } from 'react';
import type { SessionSummary } from '@boardsesh/shared-schema';
import { SESSION_STORE_REVIEW_CANDIDATE_PARAM, shouldRequestSessionStoreReview } from '../store-review';

export type PostSessionPrompt = 'pending' | 'review' | 'strava' | 'offline' | 'none';

export type ReviewDecision = 'pending' | 'review' | 'no_review' | 'none';

/**
 * `'pending'` until both the review decision and Strava eligibility resolve,
 * so no prompt renders on a guess. `'offline'` means neither the review nor
 * Strava takes the slot; whether the offline nudge itself is eligible is
 * `useOfflineNudge`'s call.
 *
 * The answer is latched per session once it leaves `'pending'`: the Strava
 * offer's own impression starts the cross-prompt cooldown, and a connect makes
 * the climber `connected`, and either would otherwise flip the slot to the
 * offline prompt while the climber is still looking at the Strava card.
 */
export function usePostSessionPrompt(
  summary: Pick<SessionSummary, 'sessionId' | 'totalSends'> | null | undefined,
  reviewCandidateParam: string | undefined,
  stravaEligible: boolean | 'pending' = false,
): PostSessionPrompt {
  const [review, setReview] = useState<{ sessionId: string | null; decision: ReviewDecision }>({
    sessionId: null,
    decision: 'pending',
  });
  const [latched, setLatched] = useState<{ sessionId: string | null; prompt: PostSessionPrompt } | null>(null);
  const sessionId = summary?.sessionId ?? null;
  const totalSends = summary?.totalSends ?? 0;

  useEffect(() => {
    if (sessionId === null) {
      setReview({ sessionId, decision: 'none' });
      return undefined;
    }
    // Not a review candidate at all (arrived from history rather than from
    // ending a session): the review can never fire.
    if (reviewCandidateParam !== SESSION_STORE_REVIEW_CANDIDATE_PARAM) {
      setReview({ sessionId, decision: 'no_review' });
      return undefined;
    }
    let cancelled = false;
    void shouldRequestSessionStoreReview({ sessionId, totalSends }).then((willPrompt) => {
      if (!cancelled) {
        setReview({ sessionId, decision: willPrompt ? 'review' : 'no_review' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, totalSends, reviewCandidateParam]);

  // A decision made for another session is no decision for this one.
  const reviewDecision = review.sessionId === sessionId ? review.decision : 'pending';
  const live = combinePostSessionPrompt(reviewDecision, stravaEligible);
  const latchedPrompt = latched?.sessionId === sessionId ? latched.prompt : null;

  useEffect(() => {
    if (latchedPrompt === null && live !== 'pending') {
      setLatched({ sessionId, prompt: live });
    }
  }, [latchedPrompt, live, sessionId]);

  return latchedPrompt ?? live;
}

/** The priority table on its own: review > strava > offline. */
export function combinePostSessionPrompt(
  review: ReviewDecision,
  stravaEligible: boolean | 'pending',
): PostSessionPrompt {
  if (review === 'none') {
    return 'none';
  }
  if (review === 'pending') {
    return 'pending';
  }
  if (review === 'review') {
    return 'review';
  }
  if (stravaEligible === 'pending') {
    return 'pending';
  }
  return stravaEligible ? 'strava' : 'offline';
}
