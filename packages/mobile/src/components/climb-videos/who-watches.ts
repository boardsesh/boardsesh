import type { LogAudience } from '../video-post/audience';

const OPENNESS: Record<LogAudience, number> = { only_me: 0, followers: 1, public: 2, unknown: 3 };

/**
 * Who a video opens up to when it goes to another log, or null when nobody new gets to watch. `unknown` also
 * needs a question: a log we know nothing of can be open to everyone. An open log is open to everyone on a
 * private account too.
 */
export function opensUpTo(from: LogAudience, to: LogAudience): Exclude<LogAudience, 'only_me'> | null {
  if (to === 'only_me') {
    return null;
  }
  return to === 'unknown' || from === 'unknown' || OPENNESS[to] > OPENNESS[from] ? to : null;
}
