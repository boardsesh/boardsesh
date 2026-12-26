import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { CommentRow, type CommentRowProps } from '../comments/CommentRow';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { RepliesRow } from '../video-comments/RepliesRow';
import type { useCommentThread } from '../video-comments/use-comment-thread';

export type CommentThreadProps = {
  thread: Pick<
    ReturnType<typeof useCommentThread>,
    'rows' | 'status' | 'hasMore' | 'isLoadingMore' | 'loadMore' | 'tryAgain' | 'toggleReplies'
  >;
  /** What every comment needs, the same for all of them. */
  row: Omit<CommentRowProps, 'comment' | 'isReply'>;
  emptyText?: string;
};

/**
 * The comments on a log in the app's comment sheet, with the replies under theirs: the same rows as under a video.
 * They come 20 at a time and only when asked for, so there are never many to draw in the sheet's own scroll view.
 */
export function CommentThread({ thread, row, emptyText }: CommentThreadProps) {
  const { t } = useTranslation('common');
  const { rows, status, hasMore, isLoadingMore, loadMore, tryAgain, toggleReplies } = thread;
  if (rows.length === 0) {
    const words = {
      loading: null,
      offline: t('mobile.connectivity.needsConnection'),
      failed: t('comment.loadFailed'),
      ready: emptyText ?? t('comment.empty'),
    }[status];
    return (
      <View style={styles.says}>
        {words === null ? (
          <ActivityIndicator accessibilityLabel={t('actions.loading')} />
        ) : (
          <Text variant="subheadline" tone="secondary">
            {words}
          </Text>
        )}
        {status === 'failed' ? <TextAction label={t('actions.retry')} onPress={tryAgain} /> : null}
      </View>
    );
  }
  return (
    <>
      {rows.map((each) =>
        each.kind === 'comment' ? (
          <CommentRow key={each.key} {...row} comment={each.comment} isReply={each.isReply} />
        ) : (
          <RepliesRow key={each.key} of={each.of} count={each.count} state={each.state} onToggle={toggleReplies} />
        ),
      )}
      {hasMore ? (
        <View style={styles.more}>
          {isLoadingMore ? <ActivityIndicator /> : <TextAction label={t('comment.showMore')} onPress={loadMore} />}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  says: { alignItems: 'flex-start', gap: spacing[2], paddingHorizontal: spacing[4], paddingVertical: spacing[6] },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
