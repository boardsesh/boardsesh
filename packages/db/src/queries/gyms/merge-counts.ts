/**
 * Counts of what a single canonical merge re-pointed. One object per merged
 * duplicate (or the sum across a cluster). Written to the merge audit and
 * surfaced in the admin confirm dialog.
 */
export type MergeCounts = {
  boardRowsMoved: number;
  sourceAliasesMoved: number;
  followsInserted: number;
  followsDeleted: number;
  membersInsertedOrUpdated: number;
  membersDeleted: number;
  claimsMoved: number;
  // Pending claims already superseded on a duplicate, or duplicated on the
  // canonical (or extra twins): instead of being deleted, they are re-pointed to the
  // canonical and flipped to `expired` so no content is lost. Any live claim
  // already on the canonical remains unchanged.
  claimsExpired: number;
  kiosksMoved: number;
  commentsMoved: number;
  feedItemsMoved: number;
  notificationsMoved: number;
  votesUpserted: number;
  votesDeleted: number;
  duplicateGymsSoftDeleted: number;
};

export function emptyMergeCounts(): MergeCounts {
  return {
    boardRowsMoved: 0,
    sourceAliasesMoved: 0,
    followsInserted: 0,
    followsDeleted: 0,
    membersInsertedOrUpdated: 0,
    membersDeleted: 0,
    claimsMoved: 0,
    claimsExpired: 0,
    kiosksMoved: 0,
    commentsMoved: 0,
    feedItemsMoved: 0,
    notificationsMoved: 0,
    votesUpserted: 0,
    votesDeleted: 0,
    duplicateGymsSoftDeleted: 0,
  };
}

export function addMergeCounts(firstCounts: MergeCounts, secondCounts: MergeCounts): MergeCounts {
  return {
    boardRowsMoved: firstCounts.boardRowsMoved + secondCounts.boardRowsMoved,
    sourceAliasesMoved: firstCounts.sourceAliasesMoved + secondCounts.sourceAliasesMoved,
    followsInserted: firstCounts.followsInserted + secondCounts.followsInserted,
    followsDeleted: firstCounts.followsDeleted + secondCounts.followsDeleted,
    membersInsertedOrUpdated: firstCounts.membersInsertedOrUpdated + secondCounts.membersInsertedOrUpdated,
    membersDeleted: firstCounts.membersDeleted + secondCounts.membersDeleted,
    claimsMoved: firstCounts.claimsMoved + secondCounts.claimsMoved,
    claimsExpired: firstCounts.claimsExpired + secondCounts.claimsExpired,
    kiosksMoved: firstCounts.kiosksMoved + secondCounts.kiosksMoved,
    commentsMoved: firstCounts.commentsMoved + secondCounts.commentsMoved,
    feedItemsMoved: firstCounts.feedItemsMoved + secondCounts.feedItemsMoved,
    notificationsMoved: firstCounts.notificationsMoved + secondCounts.notificationsMoved,
    votesUpserted: firstCounts.votesUpserted + secondCounts.votesUpserted,
    votesDeleted: firstCounts.votesDeleted + secondCounts.votesDeleted,
    duplicateGymsSoftDeleted: firstCounts.duplicateGymsSoftDeleted + secondCounts.duplicateGymsSoftDeleted,
  };
}
