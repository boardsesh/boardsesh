import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { Text } from '../Text';

/** One level deep: an answer to a reply goes under the comment that one answers. */
export const parentFor = ({ uuid, parentCommentUuid }: Comment): string => parentCommentUuid ?? uuid;

/** "Replying to Robin", for `ReplyingTo`. Null when they answer nobody. */
export function useReplyingTo(comment: Comment | null): string | null {
  const { t } = useTranslation('common');
  if (!comment) {
    return null;
  }
  const name = comment.userDisplayName?.trim();
  return name ? t('comment.replyingTo', { name }) : t('comment.replyingToUnknown');
}

/** Over the field that a reply is written in, with the way out of it. */
export function ReplyingTo({ words, onStop }: { words: string; onStop: () => void }) {
  const { t } = useTranslation('common');
  return (
    <View style={styles.row}>
      <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.words}>
        {words}
      </Text>
      <ChromeIconButton
        icon="close"
        appearance="bare"
        onPress={onStop}
        accessibilityLabel={t('comment.stopReplying')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  words: { flex: 1 },
});
