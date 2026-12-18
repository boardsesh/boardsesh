/**
 * One climber's part of a session, sent beside a page of `userAscentsFeed` /
 * `userGroupedAscentsFeed` (`sessions[]`). Whole-session numbers over only
 * this climber's ticks the viewer may read. Mirrors the GraphQL
 * `LogbookSession`; see docs/product/logbook-sessions.md.
 */
export type LogbookSession = {
  sessionId: string;
  origin: 'explicit' | 'inferred';
  isLive: boolean;
  /** True when the viewer created the session, so Rename and Edit are theirs to use. */
  viewerCanEdit: boolean;
  viewerCanShareArtwork?: boolean;
  name: string | null;
  firstTickAt: string;
  lastTickAt: string;
  durationMinutes: number | null;
  boardTypes: string[];
  wallLabels: string[];
  participantCount: number;
  climbCount: number;
  tickCount: number;
  totalSends: number;
  totalFlashes: number;
  hardestGrade: string | null;
  hardestDifficulty: number | null;
  upvotes: number;
  commentCount: number;
};
