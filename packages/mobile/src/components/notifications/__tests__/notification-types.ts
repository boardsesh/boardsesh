import { typeDefs, type NotificationType } from '@boardsesh/shared-schema';

/**
 * Every member of the schema's `NotificationType` enum, read off the SDL the
 * backend actually serves rather than retyped here. A hand-written list can only
 * ever agree with itself: the previous version of this file asserted one literal
 * array equalled another, so a type added to the union sailed past both.
 */
const NOTIFICATION_TYPE_SDL = typeDefs.find((document) => document.includes('enum NotificationType')) ?? '';

export const ALL_TYPES = (/enum NotificationType \{([^}]*)\}/.exec(NOTIFICATION_TYPE_SDL)?.[1] ?? '')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('#')) as NotificationType[];
