import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { hapticLight } from '../../../lib/haptics';
import { useTheme } from '../../../providers/theme-provider';
import { useOptimisticVote } from '../../you/use-optimistic-vote';
import { HEAD_PILL_GAP, HeadPill } from './HeadPill';

type LikesProps = {
  isLiked: boolean;
  likes: number;
  isBusy?: boolean;
  comments: number;
  onLike: () => void;
  onOpenComments: () => void;
};

const countWords = (count: number) => (count > 0 ? String(count) : null);

/** Like and comment, as plain props. */
export function SessionSocialPills({ isLiked, likes, isBusy, comments, onLike, onOpenComments }: LikesProps) {
  const { t } = useTranslation('feed');
  const { brandColors } = useTheme();
  return (
    <View style={styles.pair}>
      <HeadPill
        icon={isLiked ? 'favorite.fill' : 'favorite'}
        iconColor={isLiked ? brandColors.error : undefined}
        words={countWords(likes)}
        accessibilityLabel={
          isLiked
            ? t('socialActions.removeUpvoteWithCount', { count: likes })
            : t('socialActions.upvoteWithCount', { count: likes })
        }
        isSelected={isLiked}
        isDisabled={isBusy}
        onPress={onLike}
      />
      <HeadPill
        icon="comment"
        words={countWords(comments)}
        accessibilityLabel={t('socialActions.openCommentsWithCount', { count: comments })}
        onPress={onOpenComments}
      />
    </View>
  );
}

type SessionSocialProps = {
  sessionId: string;
  upvotes: number;
  userVote: number | null;
  commentCount: number;
  onOpenComments: () => void;
};

/** The same, for a session on the server. */
export const SessionSocial = memo(function SessionSocial({
  sessionId,
  upvotes,
  userVote,
  commentCount,
  onOpenComments,
}: SessionSocialProps) {
  const { voted, count, toggle, isPending } = useOptimisticVote(sessionId, upvotes, userVote);
  const like = () => {
    hapticLight();
    toggle();
  };
  return (
    <SessionSocialPills
      isLiked={voted}
      likes={count}
      isBusy={isPending}
      comments={commentCount}
      onLike={like}
      onOpenComments={onOpenComments}
    />
  );
});

/** What only whoever climbed or ran the session can do. */
export function SessionOwnPills({ onImport, onEdit }: { onImport: (() => void) | null; onEdit: (() => void) | null }) {
  const { t } = useTranslation('session');
  const { t: tVideo } = useTranslation('video');
  if (!onImport && !onEdit) {
    return null;
  }
  return (
    <View style={styles.own}>
      {onImport ? (
        <HeadPill
          icon="video"
          words={tVideo('attempts.import')}
          accessibilityLabel={tVideo('attempts.import')}
          onPress={onImport}
        />
      ) : null}
      {onEdit ? <HeadPill icon="edit" accessibilityLabel={t('detail.editSession')} onPress={onEdit} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Two that belong together also go to the next line together.
  pair: { flexDirection: 'row', alignItems: 'center', gap: HEAD_PILL_GAP },
  own: { flexDirection: 'row', alignItems: 'center', gap: HEAD_PILL_GAP, marginStart: 'auto' },
});
