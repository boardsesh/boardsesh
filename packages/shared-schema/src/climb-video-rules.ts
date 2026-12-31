/**
 * The version of the rules for videos on a climb that is on www now, under
 * `CLIMB_VIDEO_RULES_PATH`. Raise it when a climber has to agree to something new:
 * the next video or comment they post asks them again. Leave it for a better word.
 * Version 2 covers comments on videos. Version 3 lets other climbers share a video next to one of their own.
 * Version 4 makes publishing beta independent of the profile and log audience.
 */
export const CLIMB_VIDEO_RULES_VERSION = 4;
export const CLIMB_VIDEO_RULES_PATH = '/video-rules';
