import type { LocalCalendar } from '@boardsesh/profile-stats';
import type { LogbookPreviewEntry } from '../../components/profile/LogbookPreviewCard';
import type { SessionPreviewEntry } from '../../components/profile/SessionsPreviewCard';

// The Profile's Logbook and Sessions cards, from the first page of the feeds
// the full Logbook and Sessions screens already read. Structural inputs, so a
// feed item from either query fits and the mapping is tested without one.

/** Rows on the Profile's Logbook card. */
export const LOGBOOK_PREVIEW_ROWS = 3;
/** Rows on the Profile's Sessions card, and the size of the one sessions page it asks for. */
export const SESSIONS_PREVIEW_ROWS = 3;

export type LogbookFeedItem = {
  uuid: string;
  climbName: string | null;
  boardType: string;
  status: string;
  attemptCount: number;
  difficulty?: number | null;
  consensusDifficulty?: number | null;
  climbedAt: string;
};

export type SessionFeedPreviewItem = {
  sessionId: string;
  totalSends: number;
  firstTickAt: string;
  hardestSend?: { difficulty?: number | null; boardType: string } | null;
};

function statusOf(status: string): LogbookPreviewEntry['status'] {
  return status === 'flash' || status === 'send' ? status : 'attempt';
}

/** A feed instant as the viewer's local day; a malformed one keeps the date it was written with. */
function localDateOf(instant: string, calendar: LocalCalendar): string {
  const epochMs = Date.parse(instant);
  return Number.isNaN(epochMs) ? instant.slice(0, 10) : calendar.dateOf(epochMs);
}

/** The three newest ticks, newest first, as the feed returns them. */
export function toLogbookPreview(items: readonly LogbookFeedItem[], calendar: LocalCalendar): LogbookPreviewEntry[] {
  return items.slice(0, LOGBOOK_PREVIEW_ROWS).map((item) => ({
    key: item.uuid,
    climbName: item.climbName || null,
    difficulty: item.difficulty ?? item.consensusDifficulty ?? null,
    boardType: item.boardType,
    status: statusOf(item.status),
    attemptCount: item.attemptCount,
    date: localDateOf(item.climbedAt, calendar),
  }));
}

/** The three newest sessions, keyed by session id so a row opens that session. */
export function toSessionsPreview(
  items: readonly SessionFeedPreviewItem[],
  calendar: LocalCalendar,
): SessionPreviewEntry[] {
  return items.slice(0, SESSIONS_PREVIEW_ROWS).map((item) => {
    const hardest = item.hardestSend;
    return {
      key: item.sessionId,
      date: localDateOf(item.firstTickAt, calendar),
      sends: item.totalSends,
      hardest:
        hardest && hardest.difficulty !== null && hardest.difficulty !== undefined
          ? { difficulty: hardest.difficulty, boardType: hardest.boardType }
          : null,
    };
  });
}
