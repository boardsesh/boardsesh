import type { PrivacyAudience, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import { isSprayBoard } from '../create-climb/spray-climb-rules';
import type { VideoPostTarget } from './video-post-target';

/** Who can see the log that the video goes on. `unknown` while nobody has told this phone. */
export type LogAudience = PrivacyAudience | 'unknown';

/**
 * The composer explains that videos are public on public climbs. These labels
 * describe exceptions for the climb and show any restrictions on the linked log.
 * `owner` is an unpublished climb. `only-you` is a private log on a climb.
 */
export type Audience = 'everyone' | 'followers' | 'wall' | 'owner' | 'only-you' | 'like-log' | 'unknown';

type Account = Pick<PrivacySettings, 'enabled'> | undefined;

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
  if (log === 'followers') {
    return 'followers';
  }
  if (isSprayBoard(climb.boardName)) {
    return 'wall';
  }
  return isHidden === null ? 'unknown' : 'everyone';
}
