import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import { app } from './fake-app';

const untouched = () => ({
  /** Undefined until the page is there. */
  data: undefined as { videos?: ClimbVideo[] } | undefined,
  isError: false,
  isRefetching: false,
});
/** The page of the session that the player was opened from. */
export const sessionPage = untouched();
export const resetSession = () => Object.assign(sessionPage, untouched());

export const useSessionPage = (sessionId: string) => ({
  ...sessionPage,
  refetch: () => app.done.push(`the videos of ${sessionId} again`),
});
