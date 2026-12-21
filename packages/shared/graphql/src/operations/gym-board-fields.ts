// The board fields the gym documents select, shared by gyms.ts and gym-picks.ts.

// gymBoards. `boardId` is the numeric board-presence channel id (null unless the
// board is public or the viewer can edit it) — it feeds boardNowPlaying(boardId).
// `canDelete` and `canRemoveFromGym` are the server's word on the staff actions,
// so no client rebuilds the permission rule. Both read false for an anonymous
// viewer, so they are safe in the leaderboard embed. `ownerDisplayName` is not:
// see GET_GYM_BOARDS_FOR_MANAGE.
export const GYM_BOARD_FIELDS = `
  uuid
  slug
  ownerId
  name
  boardType
  layoutId
  sizeId
  setIds
  angle
  isAngleAdjustable
  hasLeds
  litByWallDevice
  isPublic
  isUnlisted
  locationName
  gymId
  gymUuid
  boardId
  canEdit
  canDelete
  canRemoveFromGym
`;

/**
 * One row of `GET_GYM_BOARDS_FOR_SWITCHER` (`GymBoardForSwitcher`): everything a
 * board needs to be activated and persisted. A gym pick's board selects the same
 * fields, so a tap on a pick binds it the way a tap on a gym board row does.
 */
export const GYM_SWITCHER_BOARD_FIELDS = `
  ${GYM_BOARD_FIELDS}
  openReportCount
  viewerHasOpenReport
  hideLocation
  isOwned
  createdAt
  totalAscents
  uniqueClimbers
  followerCount
  commentCount
  isFollowedByMe
  isPinnedByMe
  gymName
  serialNumber
  timerName
`;
