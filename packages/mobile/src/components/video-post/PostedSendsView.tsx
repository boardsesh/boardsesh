import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { borderRadius, spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { PostPage } from './PostPage';

type PostedSendsViewProps = {
  stage: 'choosing' | 'asking' | 'posting';
  /** Still here, whether or not it can go up as it is. */
  remaining: number;
  /** What Post is about. */
  number: number;
  failed: string | null;
  onStop: () => void;
  onClose: () => void;
  onPost: () => void;
  /** A `SendRow` for each of them. */
  children: ReactNode;
};

/** Several sends as a list, with Post for the ones that are left. */
export function PostedSendsView({
  stage,
  remaining,
  number,
  failed,
  onStop,
  onClose,
  onPost,
  children,
}: PostedSendsViewProps) {
  const { t } = useTranslation('video');
  const isPosting = stage === 'posting';
  return (
    <PostPage
      bar={{
        title: isPosting || remaining === 0 ? t('sent.title') : t('sendBatch.left', { count: remaining }),
        leading: isPosting
          ? { kind: 'cancel', label: t('sendBatch.stop'), onPress: onStop }
          : { kind: 'close', onPress: onClose },
        trailing:
          !isPosting && number > 0
            ? {
                kind: 'send',
                prominent: true,
                label: number > 1 ? t('yours.post', { number }) : t('post.post'),
                loading: stage === 'asking',
                onPress: onPost,
              }
            : undefined,
      }}
      status={<InlineSheetError message={failed} visible scope="post" />}
    >
      <InsetGroupedList separatorInset="gutter">{children}</InsetGroupedList>
      {isPosting ? (
        <Text variant="footnote" color={storyColors.secondaryLabel}>
          {t('sendBatch.keepOpen')}
        </Text>
      ) : null}
    </PostPage>
  );
}

type SendRowProps = {
  name: string;
  /** Who can watch, and which board it names. */
  about: string;
  line: string;
  isWrong: boolean;
  /** It is of the video in their photos, so without one when that is another by now. */
  still: ReactNode;
  onPress: (() => void) | null;
};

/** One video of several, as a row: what it goes on, and where it is. */
export function SendRow({ name, about, line, isWrong, still, onPress }: SendRowProps) {
  const content = (
    <>
      {still && <View style={styles.still}>{still}</View>}
      <View style={styles.words}>
        <Text variant="headline" color={storyColors.label}>
          {name}
        </Text>
        {about ? (
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {about}
          </Text>
        ) : null}
        <Text variant="subheadline" color={isWrong ? storyColors.error : storyColors.secondaryLabel}>
          {line}
        </Text>
      </View>
    </>
  );
  return onPress ? (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[name, about, line].filter(Boolean).join(', ')}
      style={styles.row}
    >
      {content}
    </PressableSurface>
  ) : (
    <View style={styles.row} accessible>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 84,
  },
  still: { width: 48, height: 68, borderRadius: borderRadius.md, overflow: 'hidden' },
  words: { flex: 1, minWidth: 0, gap: 2 },
});
