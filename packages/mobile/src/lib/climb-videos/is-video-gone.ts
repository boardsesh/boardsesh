import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';

/** The server's one answer for a video that was deleted, taken down, or is no longer for this climber to see. */
export const isVideoGone = (error: unknown): boolean => hasGraphqlErrorCode(error, 'CLIMB_VIDEO_UNAVAILABLE');
