// The invite taper in force now (#8409 PR 8), for the copy that names its
// numbers: the referrals footnote and the "How points work" Invites line.
// The prices live in @boardsesh/contribution-points, so the words follow a
// retune without a catalog change.

import { referralTaperCopy, versionAt, type ReferralTaperCopy } from '@boardsesh/contribution-points';

export function currentReferralTaper(now: Date = new Date()): ReferralTaperCopy {
  return referralTaperCopy(versionAt(now).config);
}
