import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from './analytics';

/**
 * The host's half of the invite funnel (#6004): the sheet was opened, and the
 * link left the app. The invitee's half is `Session Invite Page Viewed` on www
 * and `Session Joined` / `Session Join Outcome` in the app.
 */

/** How the link left the app. */
export type SessionInviteShareMethod = 'copy_link' | 'system_share';

export function trackSessionInviteSheetOpened(sessionId: string): void {
  track(SHARED_EVENTS.SessionInviteSheetOpened, { sessionId });
}

/**
 * iOS identifies the selected app. Android reports success as soon as the
 * chooser opens. The common share helper filters cancellations on all platforms.
 */
export function trackSessionInviteShared(
  sessionId: string,
  method: 'copied' | 'shared',
  activityType?: string | null,
): void {
  const shareMethod: SessionInviteShareMethod = method === 'copied' ? 'copy_link' : 'system_share';
  track(SHARED_EVENTS.SessionInviteShared, {
    sessionId,
    method: shareMethod,
    ...(method === 'shared' && activityType ? { shareTarget: activityType } : {}),
  });
}
