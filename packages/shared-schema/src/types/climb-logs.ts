export type ClimbLogsInput = {
  boardType: string;
  climbUuid: string;
  /** Only logs at this angle. Left out means every angle. */
  angle?: number | null;
  withNotes?: boolean | null;
  sendsOnly?: boolean | null;
  /** Signed-in callers only: drops their own logs and logs by people they follow. */
  excludeFollowed?: boolean | null;
  /** One row per other climber: their newest log that passes the other filters. */
  latestPerClimber?: boolean | null;
  /** Signed-in callers only: climbers who share at least 50 sends with them, most first. No paging. */
  likeMe?: boolean | null;
  limit?: number | null;
  cursor?: string | null;
};

export type ClimbLogItem = {
  uuid: string;
  userId: string;
  userDisplayName?: string | null;
  userAvatarUrl?: string | null;
  climbUuid: string;
  boardType: string;
  angle: number;
  isMirror: boolean;
  status: string;
  attemptCount: number;
  quality?: number | null;
  effectiveQuality?: number | null;
  difficulty?: number | null;
  comment: string;
  climbedAt: string;
  // `boardsesh_ticks.climb_revision` and the climb's `revision_number` now. A
  // log on a lower revision than the current one was made on an earlier version
  // of the climb. Null/undefined means unknown.
  climbRevision?: number | null;
  climbCurrentRevision?: number | null;
  /** Likes on this log. */
  upvotes: number;
  /** 1 when the caller liked it, else 0. */
  userVote: number;
  /** Replies the caller may read. */
  commentCount: number;
  /** Climbs both climbers have sent on this board. Only set with `likeMe`. */
  sharedSends?: number | null;
};

export type ClimbLogsResult = {
  items: ClimbLogItem[];
  cursor?: string | null;
  hasMore: boolean;
  /** Climbers with a log that passes the filters. Null past page one and with `likeMe`. */
  climberCount?: number | null;
};
