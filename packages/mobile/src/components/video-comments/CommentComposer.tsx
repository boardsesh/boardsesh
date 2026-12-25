import type { Ref } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LONGEST_COMMENT } from '../../lib/comments/longest-comment';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { AccessibleTextInput } from '../AccessibleTextInput';
import { ChromeIconButton } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type CommentComposerProps = {
  ref?: Ref<TextInputInstance>;
  draft: string;
  /** Whose comment they answer, in words. Null for a comment of its own. */
  replyingTo: string | null;
  /** Where the video stands, "0:07". Null while it runs. */
  time: string | null;
  /** What went wrong with the last one. */
  trouble: string | null;
  isSending: boolean;
  onChange: (draft: string) => void;
  onStopReplying: () => void;
  onAddTime: () => void;
  onSend: () => void;
  onFocus: () => void;
  onBlur: () => void;
};

/** Where a comment is written. What they typed stays here until it is up. */
export function CommentComposer({
  ref,
  draft,
  replyingTo,
  time,
  trouble,
  isSending,
  onChange,
  onStopReplying,
  onAddTime,
  onSend,
  onFocus,
  onBlur,
}: CommentComposerProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { t: you } = useTranslation('you');
  const { systemColors, brandColors } = useTheme();
  const canSend = draft.trim().length > 0 && !isSending;
  return (
    <View style={styles.composer}>
      <InlineSheetError message={trouble} visible scope="comment" />
      {replyingTo ? (
        <View style={styles.above}>
          <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.replyingTo}>
            {replyingTo}
          </Text>
          <ChromeIconButton
            icon="close"
            appearance="bare"
            onPress={onStopReplying}
            accessibilityLabel={common('comment.stopReplying')}
          />
        </View>
      ) : null}
      {time ? (
        <PressableSurface
          onPress={onAddTime}
          feedback="opacity"
          hitSlop={TIME_SLOP}
          style={[styles.time, { backgroundColor: systemColors.fill }]}
        >
          <Text variant="footnote" emphasized numeric color={systemColors.accent}>
            {t('comments.addTime', { time })}
          </Text>
        </PressableSurface>
      ) : null}
      <View style={styles.line}>
        <AccessibleTextInput
          ref={ref}
          style={[styles.input, { backgroundColor: systemColors.fill, color: systemColors.label }]}
          placeholder={replyingTo ? common('comment.replyPlaceholder') : you('mobile.comments.placeholder')}
          placeholderTextColor={systemColors.tertiaryLabel}
          value={draft}
          onChangeText={onChange}
          onFocus={onFocus}
          onBlur={onBlur}
          maxLength={LONGEST_COMMENT}
          keyboardAppearance="dark"
          multiline
        />
        <PressableSurface
          onPress={onSend}
          disabled={!canSend}
          style={styles.send}
          accessibilityLabel={common('comment.submit')}
          accessibilityState={{ busy: isSending }}
        >
          <Icon name="send.fill" size={22} color={canSend ? brandColors.primary : systemColors.tertiaryLabel} />
        </PressableSurface>
      </View>
    </View>
  );
}

/** Not down, where the field is. */
const TIME_SLOP = { top: 12, left: 8, right: 8 };

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    composer: { gap: spacing[2], paddingHorizontal: spacing[4], paddingTop: spacing[2] },
    above: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
    replyingTo: { flex: 1 },
    time: {
      alignSelf: 'flex-start',
      minHeight: 32,
      justifyContent: 'center',
      paddingHorizontal: spacing[3],
      borderRadius: borderRadius.full,
    },
    line: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[1] },
    input: {
      flex: 1,
      minHeight: 44,
      maxHeight: 120,
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      fontSize: textStyles.subheadline.fontSize,
    },
    send: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  });
