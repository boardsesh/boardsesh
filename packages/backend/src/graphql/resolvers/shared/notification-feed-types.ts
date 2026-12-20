/**
 * Notification types the feed's default visibility rule (the last branch of
 * `notificationPrivacyCondition`) never matches. The first four have their
 * own rule above it. `logbook_import_arrived` and `year_recap_ready` have none,
 * so they never show: their rows exist only for a push's deliveries
 * (services/logbook-import/arrival-sweep.ts, services/year-recap-push/sweep.ts).
 * Their missing entity type already fails the default rule; listing them here
 * keeps them out if that rule changes, and out of the unread count.
 */
export const NOTIFICATION_TYPES_OUTSIDE_DEFAULT_RULE = [
  'follow_request',
  'app_feedback_reply',
  'board_access_requested',
  'board_access_approved',
  'logbook_import_arrived',
  'year_recap_ready',
] as const;
