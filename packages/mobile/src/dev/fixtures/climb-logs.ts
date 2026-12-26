import type { LogbookEntry } from '@boardsesh/board-react';
import { nowMs } from '../../lib/clock';

const HOUR_MS = 60 * 60_000;

/** One log of a climb, as this phone keeps it: a send in four, two hours ago. */
export const climbLog = (uuid: string, hoursAgo = 2, changes: Partial<LogbookEntry> = {}): LogbookEntry => ({
  uuid,
  climb_uuid: 'story',
  angle: 40,
  is_mirror: false,
  tries: 4,
  quality: null,
  difficulty: null,
  comment: '',
  climbed_at: new Date(nowMs() - hoursAgo * HOUR_MS).toISOString(),
  is_ascent: true,
  status: 'send',
  upvotes: 0,
  downvotes: 0,
  commentCount: 0,
  ...changes,
});

const TRY: Partial<LogbookEntry> = { is_ascent: false, status: 'attempt', tries: 6 };

/** A project: the send, the day before, and a flash at another angle a while ago. */
export const CLIMB_LOGS: readonly LogbookEntry[] = [
  climbLog('story-send'),
  climbLog('story-try', 26, TRY),
  climbLog('story-steeper', 24 * 40, { angle: 45, status: 'flash', tries: 1 }),
];

/** More than the sheet shows at once. */
export const MANY_CLIMB_LOGS: readonly LogbookEntry[] = [
  climbLog('story-send'),
  ...Array.from({ length: 24 }, (_, index) => climbLog(`story-day-${index}`, 48 * (index + 1), TRY)),
];
