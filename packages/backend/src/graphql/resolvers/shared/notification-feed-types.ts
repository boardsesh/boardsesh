/**
 * Notification types the feed's default visibility rule (the last branch of
 * `notificationPrivacyCondition`) never matches. The first four have their
 * own rule above it. `logbook_import_arrived` has none, so it never shows: its
 * row exists only for the arrival push's deliveries
 * (services/logbook-import/arrival-sweep.ts). Its missing entity type already
 * fails the default rule; listing it here keeps it out if that rule changes.
 */
export const NOTIFICATION_TYPES_OUTSIDE_DEFAULT_RULE = [
  'follow_request',
  'app_feedback_reply',
  'board_access_requested',
  'board_access_approved',
  'logbook_import_arrived',
] as const;
