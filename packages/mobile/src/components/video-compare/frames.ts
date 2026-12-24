/** One frame of most phone videos. */
export const FRAME_SECONDS = 1 / 30;

/** The last moment to stop a video on. Seeking to the very end shows nothing on some phones. */
export const lastFrameOf = (seconds: number) => Math.max(0, seconds - FRAME_SECONDS);
