import type { PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { LogAudience } from '../video-post/audience';

const OPENNESS: Record<LogAudience, number> = { only_me: 0, followers: 1, public: 2, unknown: 3 };

type Account = Pick<PrivacySettings, 'enabled' | 'isPrivate'> | undefined;

/** A private account's followers are the most that anything of theirs is open to. */
const within = (account: Account, audience: LogAudience): LogAudience =>
  account?.enabled && account.isPrivate && audience === 'public' ? 'followers' : audience;

/**
 * Who a video opens up to when it goes to another log, or null when nobody new gets to watch. `unknown` also
 * needs a question: a log we know nothing of can be open to everyone.
 */
export function opensUpTo(
  account: Account,
  from: LogAudience,
  to: LogAudience,
): Exclude<LogAudience, 'only_me'> | null {
  const next = within(account, to);
  if (next === 'only_me') {
    return null;
  }
  const now = within(account, from);
  return next === 'unknown' || now === 'unknown' || OPENNESS[next] > OPENNESS[now] ? next : null;
}
