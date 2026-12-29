import * as Notifications from 'expo-notifications';
import { sprayImportRoute } from '../lib/spray/spray-import-progress';
import { isWallDisplayOpen } from '../lib/wall-display-presence';
import type { ImportStep } from '../components/attempts/open-review';
import { endedTaskTapOf } from './ended-task-tap';
import { importNoticeStep } from './import-done-notice';
import { videoCommentPushOf, type VideoCommentPush } from './video-comment-push';

type RouterLike = { push: (href: never) => void; dismissTo?: (href: never) => void };
export type NotificationRoute = { path: string; params?: Record<string, string> };
export type NotificationHandlerOptions = {
  canNavigate?: boolean;
  onSprayCompletion?: () => void;
  onBugReportReply?: (reportId: string) => void;
  onRequestNotification?: () => void;
  /** A comment on a video has no route of its own: the server is asked first whether they can watch it. */
  onVideoComment?: (push: VideoCommentPush) => void;
  /** This phone's own message about an import. Its screen can't open by its path alone (`open-review.ts`). */
  onVideoImport?: (step: ImportStep) => void;
  /** A long task that ended, by its id. True when it opened a screen of its own, which no path leads to. */
  onEndedTask?: (taskId: string) => boolean;
  /**
   * The `directory-reports` flag, once the flag bag is final; undefined while
   * it is not. False sends a report push to the board's plain detail sheet.
   */
  directoryReportsEnabled?: boolean;
  /**
   * The `profile-summary` flag, once the flag bag is final; undefined while it
   * is not. False sends the year recap push to the Profile tab.
   */
  profileSummaryEnabled?: boolean;
};
export type NotificationRouteOptions = Pick<
  NotificationHandlerOptions,
  'directoryReportsEnabled' | 'profileSummaryEnabled'
>;
// Keep process-lifetime tap IDs across auth/provider remounts so the OS response cannot navigate twice.
const consumedResponses = new Set<string>();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Your 2026 on the wall is ready": the year's recap story. The push rides the
 * legacy `follow` carrier with an empty userId, so a bundle older than this
 * opens the Profile tab; this one reads `notificationType` first
 * (docs/product/year-recap-push.md). It waits for the flag (null leaves the tap
 * unconsumed until it resolves), and with the flag off opens the Profile tab.
 */
function yearRecapRoute(payload: Record<string, unknown>, options: NotificationRouteOptions): NotificationRoute | null {
  if (typeof payload.recapYear !== 'string' || !/^\d{4}$/.test(payload.recapYear)) {
    return null;
  }
  if (options.profileSummaryEnabled === undefined) {
    return null;
  }
  return options.profileSummaryEnabled
    ? { path: '/profile-recap', params: { year: payload.recapYear, source: 'push' } }
    : { path: '/(tabs)/profile' };
}

export function resolveNotificationRoute(
  notification: Notifications.Notification,
  options: NotificationRouteOptions = {},
): NotificationRoute | null {
  const endedTask = endedTaskTapOf(notification);
  if (endedTask) {
    return endedTask.home;
  }
  const payload = notification.request.content.data;
  if (payload?.notificationType === 'referral_milestone') {
    return { path: '/referrals' };
  }
  if (payload?.notificationType === 'year_recap_ready') {
    return yearRecapRoute(payload, options);
  }
  switch (payload?.type) {
    case 'follow_request':
    case 'board_access_requested':
      return typeof payload.notificationUuid === 'string' && UUID_PATTERN.test(payload.notificationUuid)
        ? { path: '/(tabs)/home/notifications', params: { request: payload.notificationUuid } }
        : null;
    case 'app_feedback_reply':
      return typeof payload.reportId === 'string' && /^\d+$/.test(payload.reportId)
        ? { path: '/bug-reports/[id]', params: { id: payload.reportId } }
        : null;
    case 'spray_wall_detection_completed': {
      const resetOfWallUuid: unknown = payload.resetOfWallUuid ?? null;
      if (
        typeof payload.wallUuid !== 'string' ||
        !UUID_PATTERN.test(payload.wallUuid) ||
        typeof payload.versionId !== 'string' ||
        !/^\d+$/.test(payload.versionId) ||
        (resetOfWallUuid !== null && (typeof resetOfWallUuid !== 'string' || !UUID_PATTERN.test(resetOfWallUuid)))
      ) {
        return null;
      }
      const route = sprayImportRoute({
        wallUuid: payload.wallUuid,
        versionId: payload.versionId,
        resetOfWallUuid,
      });
      return { path: route.pathname, params: route.params };
    }
    // A report on the climber's board (or at their gym) opened: the review
    // sheet. With the flag known to be off, the board's plain detail sheet. An
    // unresolved flag leaves it to the picker, which waits for the flag before
    // it opens either.
    case 'board_report_opened':
      if (typeof payload.boardUuid !== 'string' || !UUID_PATTERN.test(payload.boardUuid)) {
        return null;
      }
      return options.directoryReportsEnabled === false
        ? { path: '/boards', params: { board: payload.boardUuid, details: '1' } }
        : { path: '/boards', params: { board: payload.boardUuid, review: '1' } };
    // A climber's suggested setup changed a board: its detail sheet, as the
    // inbox row opens it; Undo lives on that row. The push goes to the board's
    // creator and the gym's owner and admins, carrying { type,
    // notificationUuid, boardUuid, setupChangeEventId }; only the board is read.
    case 'board_setup_changed_by_climber':
      if (typeof payload.boardUuid !== 'string' || !UUID_PATTERN.test(payload.boardUuid)) {
        return null;
      }
      return { path: '/boards', params: { board: payload.boardUuid, details: '1' } };
    // "Your Kilter logbook is in": the replay of what arrived. The push carries
    // { type, notificationUuid, boardType, url }; the route checks the brand
    // and the flag itself (docs/product/logbook-import-onboarding.md).
    case 'logbook_import_arrived':
      return typeof payload.boardType === 'string' && /^[a-z]{2,20}$/.test(payload.boardType)
        ? { path: '/logbook-arrival', params: { board: payload.boardType, source: 'push' } }
        : null;
    // This phone's own message that the last video it was posting is up, or that one didn't go up
    // (`posted-video-notice.ts`). Your videos has the row with all of them on top.
    case 'video_post_done':
      return { path: '/my-attempts' };
    // This phone's own message that it has checked the videos in a review (`scan-done-notice.ts`). The tap
    // opens the app where it was: often that is the review, and going anywhere would cover it. The check also goes on
    // with the review closed, but that screen can't open by its path alone (`open-review.ts`).
    case 'video_scan_done':
      return null;
    // This phone's own message that a board is available offline (`download-done-notice.ts`).
    case 'board_download_done':
      return { path: '/boards/manage' };
    case 'session_invite':
      return typeof payload.sessionId === 'string'
        ? { path: '/(tabs)/queue', params: { sessionId: payload.sessionId } }
        : null;
    case 'climb_comment':
      return typeof payload.climbUuid === 'string'
        ? { path: '/(tabs)/climbs', params: { climbUuid: payload.climbUuid } }
        : null;
    case 'follow':
      return typeof payload.userId === 'string'
        ? { path: '/(tabs)/profile', params: { userId: payload.userId } }
        : null;
    case 'gym_claim_approved': {
      // The in-app row already opens the gym page; a push carrying the gym's
      // uuid opens the same page. Accepts `gymUuid` or, matching the feed row,
      // `entityId`. The backend sends no push for this type yet.
      const gymUuid: unknown = payload.gymUuid ?? payload.entityId;
      return typeof gymUuid === 'string' && UUID_PATTERN.test(gymUuid)
        ? { path: '/gyms/[gym]', params: { gym: gymUuid } }
        : null;
    }
    case 'gym_claim_denied': {
      // The same page on the claimant's denial card, as the in-app row opens it.
      const gymUuid: unknown = payload.gymUuid ?? payload.entityId;
      return typeof gymUuid === 'string' && UUID_PATTERN.test(gymUuid)
        ? { path: '/gyms/[gym]', params: { gym: gymUuid, claim: 'denied' } }
        : null;
    }
    default:
      return null;
  }
}

export function setupNotificationHandlers(router: RouterLike, options: NotificationHandlerOptions = {}): () => void {
  const consume = (response: Notifications.NotificationResponse) => {
    if (options.canNavigate === false) {
      return;
    }
    const endedTask = endedTaskTapOf(response.notification);
    // A later message about the same task has the same identifier, and its tap counts too.
    const { date, request } = response.notification;
    const identifier = endedTask ? `${request.identifier}@${date}` : request.identifier;
    if (consumedResponses.has(identifier)) {
      return;
    }
    const videoComment = videoCommentPushOf(response.notification);
    if (videoComment) {
      consumedResponses.add(identifier);
      options.onVideoComment?.(videoComment);
      return;
    }
    const importStep = importNoticeStep(response.notification);
    if (importStep) {
      consumedResponses.add(identifier);
      options.onVideoImport?.(importStep);
      return;
    }
    if (endedTask?.taskId && options.onEndedTask?.(endedTask.taskId)) {
      consumedResponses.add(identifier);
      return;
    }
    const route = resolveNotificationRoute(response.notification, options);
    if (!route) {
      return;
    }
    consumedResponses.add(identifier);
    if (response.notification.request.content.data?.type === 'spray_wall_detection_completed') {
      options.onSprayCompletion?.();
    }
    if (route.path === '/bug-reports/[id]' && route.params?.id) {
      options.onBugReportReply?.(route.params.id);
    }
    if (route.path === '/(tabs)/home/notifications') {
      options.onRequestNotification?.();
    }
    const href = (route.params ? { pathname: route.path, params: route.params } : route.path) as never;
    // Over the full-screen Wall display, a push to a tab would stack the tabs on
    // top of the kiosk. Close back down to the tabs instead. Root modals (the
    // spray import) still present over it, and nothing changes elsewhere.
    if (route.path.startsWith('/(tabs)/') && isWallDisplayOpen() && router.dismissTo) {
      router.dismissTo(href);
    } else {
      router.push(href);
    }
  };
  const responseSubscription = Notifications.addNotificationResponseReceivedListener(consume);
  const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
    if (options.canNavigate !== false && notification.request.content.data?.type === 'spray_wall_detection_completed') {
      options.onSprayCompletion?.();
    }
    if (options.canNavigate !== false && notification.request.content.data?.type === 'app_feedback_reply') {
      const route = resolveNotificationRoute(notification);
      if (route?.params?.id) {
        options.onBugReportReply?.(route.params.id);
      }
    }
    if (
      options.canNavigate !== false &&
      resolveNotificationRoute(notification)?.path === '/(tabs)/home/notifications'
    ) {
      options.onRequestNotification?.();
    }
  });
  // Preserve the OS response for the existing launch gate; consume once after auth resolves.
  const lastResponse = Notifications.getLastNotificationResponse();
  if (lastResponse) {
    consume(lastResponse);
  }
  return () => {
    responseSubscription.remove();
    receivedSubscription.remove();
  };
}
