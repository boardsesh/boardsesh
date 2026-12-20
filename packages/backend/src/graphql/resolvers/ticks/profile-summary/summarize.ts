import { buildProfileSummary, type ProfileSummary, type ProfileTickFact } from '@boardsesh/profile-stats';
import type { z } from 'zod';
import type { ProfileSummaryInputSchema } from '../../../../validation/schemas';

/** A `ProfileSummaryInput` that passed `ProfileSummaryInputSchema`. */
export type ValidatedProfileSummaryInput = z.infer<typeof ProfileSummaryInputSchema>;

/**
 * The one `buildProfileSummary` call. The `profileSummary` resolver and the
 * monthly recap share card (`/og/profile-recap`) both build through here, from
 * `selectProfileTickFacts` rows, so the image can never read the same ticks
 * differently from the app.
 */
export function summarizeProfileFacts(
  facts: readonly ProfileTickFact[],
  scope: ValidatedProfileSummaryInput,
  isOwner: boolean,
  now: number = Date.now(),
): ProfileSummary {
  return buildProfileSummary({
    facts,
    scope,
    timeZone: scope.timeZone,
    now,
    perspective: isOwner ? 'self' : 'other',
  });
}
