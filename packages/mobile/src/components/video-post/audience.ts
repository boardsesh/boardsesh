import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import { isSprayBoard } from '../create-climb/spray-climb-rules';
import type { VideoPostTarget } from './video-post-target';

/** Who can see the log that the video goes on. `unknown` while nobody has told this phone. */
export type LogAudience = PrivacyAudience | 'unknown';

/**
 * Who gets to see a video on this climb. A video and its log have one audience, so the log decides, within what
 * the account and the climb allow. `owner` is a climb that is a draft or was hidden, and `only-you` a log that
 * only its climber sees. `like-log` is a log and `unknown` a climb that we couldn't ask about: then nothing here
 * says "everyone".
 */
export type Audience = 'everyone' | 'followers' | 'wall' | 'owner' | 'only-you' | 'like-log' | 'unknown';

type Account = Pick<PrivacySettings, 'enabled' | 'isPrivate'> | undefined;

export function audienceOf(
  { climb, isHidden }: Pick<VideoPostTarget, 'climb' | 'isHidden'>,
  account: Account,
  log: LogAudience,
): Audience {
  if (isHidden) {
    return 'owner';
  }
  if (log === 'only_me') {
    return 'only-you';
  }
  if (!account || log === 'unknown') {
    return 'like-log';
  }
  // Off for a server from before private accounts, where every account is public.
  if (log === 'followers' || (account.enabled && account.isPrivate)) {
    return 'followers';
  }
  if (isSprayBoard(climb.boardName)) {
    return 'wall';
  }
  return isHidden === null ? 'unknown' : 'everyone';
}
