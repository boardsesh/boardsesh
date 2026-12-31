import type { SocialEntityType } from '@boardsesh/shared-schema';
import { hapticLight } from '../../lib/haptics';
import { FeedSocialRowView } from './FeedSocialRowView';
import { useOptimisticVote } from './use-optimistic-vote';

type FeedSocialRowProps = {
  /** The voted/commented entity (a session or a tick). */
  entityId: string;
  /** Defaults to `'session'` so existing session cards stay unchanged. */
  entityType?: SocialEntityType;
  /** Server upvote count (from the bulk vote summary, else the feed item). */
  upvotes: number;
  /** Server vote for the viewer: 1 = upvoted, else not. */
  userVote: number | null;
  commentCount: number;
  /** Left out where the comments are already on screen: the row is the vote alone. */
  onOpenComments?: (entityId: string) => void;
  /** Signed out, a tap on the heart goes here instead of to a vote the server would refuse. */
  onSignIn?: () => void;
  /** Compact spacing for inline (per-tick) placement. */
  compact?: boolean;
  /** See `FeedSocialRowView`. */
  isLabelled?: boolean;
};

/** Vote + comment row for a feed entity (session card or tick row). */
export function FeedSocialRow({
  entityId,
  entityType = 'session',
  upvotes,
  userVote,
  commentCount,
  onOpenComments,
  onSignIn,
  compact = false,
  isLabelled,
}: FeedSocialRowProps) {
  const { voted, count, toggle, isPending } = useOptimisticVote(entityId, upvotes, userVote, entityType);
  const onVote = () => {
    if (onSignIn) {
      onSignIn();
      return;
    }
    if (isPending) {
      return;
    }
    hapticLight();
    toggle();
  };
  return (
    <FeedSocialRowView
      voted={voted}
      count={count}
      isPending={isPending}
      commentCount={commentCount}
      onVote={onVote}
      onOpenComments={onOpenComments ? () => onOpenComments(entityId) : undefined}
      compact={compact}
      isLabelled={isLabelled}
    />
  );
}
