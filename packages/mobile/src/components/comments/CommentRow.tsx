import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { PressableAvatar } from '../PressableAvatar';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { commentActions, type CommentAction, type OwnPlace } from './comment-actions';
import { CommentOptions } from './CommentOptions';
import { CommentText } from './CommentText';

const AVATAR = 32;
const REPLY_AVATAR = 24;

export type CommentRowProps = {
  comment: Comment;
  isReply: boolean;
  viewerId: string | undefined;
  /** It is under a video of theirs, or a log. */
  owns: OwnPlace | null;
  videoSeconds: number | null;
  /** All of them have to stay the same, or every comment is drawn again. */
  onGoTo: (seconds: number) => void;
  /** Left out for a reader who can't answer. */
  onReply?: (comment: Comment) => void;
  onAct: (action: CommentAction, comment: Comment) => void;
  /** Left out, the avatar pushes the route itself. */
  onOpenProfile?: (userId: string) => void;
  /** Who can see one of their own, for where that can be changed. */
  renderAudience?: (comment: Comment) => ReactNode;
};

/** One comment under a video or a log, or a reply to one. */
export const CommentRow = memo(function CommentRow({
  comment,
  isReply,
  viewerId,
  owns,
  videoSeconds,
  onGoTo,
  onReply,
  onAct,
  onOpenProfile,
  renderAudience,
}: CommentRowProps) {
  const { t } = useTranslation('common');
  const { t: you } = useTranslation('you');
  const { systemColors } = useTheme();
  const { userId, userDisplayName, userAvatarUrl, body, createdAt, isDeleted } = comment;
  if (isDeleted) {
    return (
      <View style={[styles.row, styles.reply]}>
        <Text variant="subheadline" tone="secondary">
          {t('comment.deleted')}
        </Text>
      </View>
    );
  }
  const name = userDisplayName ?? you('mobile.unknownName');
  const actions = commentActions(comment, { userId: viewerId, owns });
  return (
    <View style={[styles.row, isReply ? styles.reply : null]}>
      <PressableAvatar
        userId={userId}
        uri={userAvatarUrl}
        name={userDisplayName}
        size={isReply ? REPLY_AVATAR : AVATAR}
        onOpenProfile={onOpenProfile}
      />
      <View style={styles.words}>
        <View style={styles.who} accessible>
          <Text variant="footnote" emphasized>
            {name}
          </Text>
          <Text variant="caption1" tone="secondary">
            {formatRelativeTime(createdAt)}
          </Text>
        </View>
        <CommentText body={body ?? ''} videoSeconds={videoSeconds} onGoTo={onGoTo} />
        {renderAudience?.(comment)}
        {onReply ? (
          <PressableSurface
            onPress={() => onReply(comment)}
            feedback="opacity"
            accessibilityLabel={`${t('comment.reply')}, ${name}`}
            hitSlop={REPLY_SLOP}
            style={styles.answer}
          >
            <Text variant="footnote" emphasized color={systemColors.secondaryLabel}>
              {t('comment.reply')}
            </Text>
          </PressableSurface>
        ) : null}
      </View>
      {actions.length > 0 ? <CommentOptions comment={comment} actions={actions} owns={owns} onAct={onAct} /> : null}
    </View>
  );
});

/** Down and to the sides, where there is nothing else to tap. With its own height that makes 44. */
const REPLY_SLOP = { bottom: 12, left: 12, right: 24 };

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  /** Under the words of the comment it answers. An empty place has no face, and starts there as well. */
  reply: { paddingLeft: spacing[4] + AVATAR + spacing[3] },
  words: { flex: 1, gap: 2 },
  who: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[2] },
  answer: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
});
