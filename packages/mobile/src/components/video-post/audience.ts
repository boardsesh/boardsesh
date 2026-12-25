import type { PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import { isSprayBoard } from '../create-climb/spray-climb-rules';
import type { VideoPostTarget } from './video-post-target';

/**
 * Who gets to see a video on this climb. `owner` is a climb that is a draft or was hidden. `unknown`
 * is an account or a climb we couldn't ask about: then nothing here says "everyone".
 */
export type Audience = 'everyone' | 'followers' | 'wall' | 'owner' | 'unknown';

type Account = Pick<PrivacySettings, 'enabled' | 'isPrivate'> | undefined;

export function audienceOf(
  { climb, isHidden }: Pick<VideoPostTarget, 'climb' | 'isHidden'>,
  account: Account,
): Audience {
  if (isHidden) {
    return 'owner';
  }
  if (!account) {
    return 'unknown';
  }
  // Off for a server from before private accounts, where every account is public.
  if (account.enabled && account.isPrivate) {
    return 'followers';
  }
  if (isSprayBoard(climb.boardName)) {
    return 'wall';
  }
  return isHidden === null ? 'unknown' : 'everyone';
}
