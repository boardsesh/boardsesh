import type { ReactNode, Ref, RefObject } from 'react';
import type { BottomSheet } from '../sheet-presentation';
import { View, StyleSheet, type TextInputInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import type { useComments } from '../../lib/graphql/hooks';
import { ReplyingTo } from '../comments/ReplyingTo';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { Sheet } from '../Sheet';
import { ActivityIndicator } from '../ActivityIndicator';
import { InlineSheetError } from '../InlineSheetError';
import { spacing, borderRadius } from '../../theme/tokens';
import type { PresenterGroup } from '../../providers/sheet-presentation-provider';
import { useTheme } from '../../providers/theme-provider';
import { LONGEST_COMMENT } from '../../lib/comments/longest-comment';
import { LARGE_SNAP_POINTS, MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
/** How wide `renderAvatar` makes it. */
export const AVATAR = 32;
export type CommentSheetComment = NonNullable<ReturnType<typeof useComments>['data']>['comments'][number];
export type CommentSheetViewProps = {
  sheetRef?: RefObject<BottomSheet | null>;
  /** Controlled open state, for a caller that does not drive the ref. */
  visible?: boolean;
  /** A top bar with the way out. It names the sheet, so the title in the body goes. */
  header?: ReactNode;
  /** What the thread is about, above the first comment and scrolling with it. */
  lead?: ReactNode;
  /** Stands in for "No comments yet". */
  emptyText?: string;
  /** Stands in for "Add a comment". */
  placeholder?: string;
  /** Stands in for "Sign in to leave a comment." */
  signInPrompt?: string;
  /** Makes the sign-in line a way to sign in. Left out, it is only words. */
  onSignIn?: () => void;
  presenterGroup?: PresenterGroup;
  parentSheetId?: string;
  onFullyDismissed?: () => void;
  comments: readonly CommentSheetComment[];
  /** Stands in for `comments`: a thread with replies, which has its own ways to be empty or loading. */
  thread?: ReactNode;
  loading: boolean;
  canComment: boolean;
  inputRef?: Ref<TextInputInstance>;
  draft: string;
  /** Whose comment they answer, in words. */
  replyingTo?: string | null;
  onStopReplying?: () => void;
  isPending: boolean;
  submitError: string | null;
  errorVisible: boolean;
  errorScope: string;
  audiencePicker?: ReactNode;
  renderAvatar: (comment: CommentSheetComment) => ReactNode;
  renderAudienceControl: (comment: CommentSheetComment) => ReactNode;
  /** The ⋯ at the end of a comment. */
  renderOptions?: (comment: CommentSheetComment) => ReactNode;
  formatTime: (createdAt: string) => string;
  onChangeDraft: (draft: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  onPresented?: () => void;
  /** Sheets on top of this one. */
  children?: ReactNode;
};
export function CommentSheetView({
  sheetRef,
  visible,
  header,
  lead,
  emptyText,
  placeholder,
  signInPrompt,
  onSignIn,
  presenterGroup,
  parentSheetId,
  onFullyDismissed,
  comments,
  thread,
  loading,
  canComment,
  inputRef,
  draft,
  replyingTo = null,
  onStopReplying = () => {},
  isPending,
  submitError,
  errorVisible,
  errorScope,
  audiencePicker,
  renderAvatar,
  renderAudienceControl,
  renderOptions,
  formatTime,
  onChangeDraft,
  onSubmit,
  onClose,
  onPresented,
  children,
}: CommentSheetViewProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const renderSignInPrompt = () => {
    const prompt = signInPrompt ?? tCommon('comment.signInPrompt');
    if (!onSignIn) {
      return (
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.signInPrompt}>
          {prompt}
        </Text>
      );
    }
    return (
      <PressableSurface
        onPress={onSignIn}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={prompt}
        style={styles.signInButton}
      >
        <Text emphasized variant="subheadline" color={systemColors.accent}>
          {prompt}
        </Text>
      </PressableSurface>
    );
  };
  const renderCommentList = () => {
    if (loading) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator />
        </View>
      );
    }
    if (comments.length === 0) {
      return (
        <Text variant="subheadline" style={styles.empty}>
          {emptyText ?? t('mobile.comments.empty')}
        </Text>
      );
    }
    return comments.map((comment) =>
      comment.isDeleted ? (
        // The replies under it are still there, for whoever can see those.
        <Text key={comment.uuid} variant="subheadline" color={systemColors.secondaryLabel} style={styles.deleted}>
          {tCommon('comment.deleted')}
        </Text>
      ) : (
        <View key={comment.uuid} style={styles.commentRow}>
          {renderAvatar(comment)}
          <View style={styles.commentBody}>
            <View style={styles.commentMeta}>
              <Text variant="subheadline" style={styles.commentName}>
                {comment.userDisplayName ?? t('mobile.unknownName')}
              </Text>
              <Text variant="caption2" color={systemColors.secondaryLabel}>
                {formatTime(comment.createdAt)}
              </Text>
            </View>
            <Text variant="subheadline">{comment.body}</Text>
            {renderAudienceControl(comment)}
          </View>
          {renderOptions?.(comment)}
        </View>
      ),
    );
  };
  return (
    <Sheet
      ref={sheetRef}
      visible={visible}
      header={header}
      presenterGroup={presenterGroup}
      parentSheetId={parentSheetId}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      // What the thread is about takes the room the first reply needs at half height.
      snapPoints={lead ? LARGE_SNAP_POINTS : MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      onClose={onClose}
      footer={
        canComment ? (
          <View>
            {audiencePicker}
            {replyingTo ? <ReplyingTo words={replyingTo} onStop={onStopReplying} /> : null}
            <View style={styles.composer}>
              <BottomSheetTextInput
                ref={inputRef}
                style={[styles.input, { backgroundColor: systemColors.fill, color: systemColors.label }]}
                placeholder={
                  replyingTo ? tCommon('comment.replyPlaceholder') : (placeholder ?? t('mobile.comments.placeholder'))
                }
                placeholderTextColor={systemColors.tertiaryLabel}
                value={draft}
                onChangeText={onChangeDraft}
                maxLength={LONGEST_COMMENT}
                multiline
              />
              <PressableSurface
                onPress={onSubmit}
                disabled={draft.trim().length === 0 || isPending}
                style={styles.send}
                accessibilityRole="button"
                accessibilityLabel={tCommon('comment.submit')}
              >
                <Icon
                  name="send.fill"
                  size={22}
                  color={draft.trim().length > 0 ? brandColors.primary : systemColors.tertiaryLabel}
                />
              </PressableSurface>
            </View>
            <InlineSheetError message={submitError} visible={errorVisible} scope={errorScope} />
          </View>
        ) : (
          renderSignInPrompt()
        )
      }
    >
      {header ? null : (
        <Text variant="title3" style={styles.title}>
          {t('mobile.comments.title')}
        </Text>
      )}
      {lead}
      {/* Nobody reads what people wrote in a recording of the app. The field has its own mask. */}
      <PostHogMaskView>{thread ?? renderCommentList()}</PostHogMaskView>
      {children}
    </Sheet>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    title: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[3] },
    centered: { paddingVertical: spacing[10], alignItems: 'center' },
    empty: { paddingHorizontal: spacing[4], paddingVertical: spacing[6], opacity: 0.6 },
    commentRow: {
      flexDirection: 'row',
      gap: spacing[3],
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[2],
    },
    /** Without a face, but in line with the names. */
    deleted: { paddingLeft: spacing[4] + AVATAR + spacing[3], paddingRight: spacing[4], paddingVertical: spacing[2] },
    commentBody: { flex: 1, gap: 2 },
    commentMeta: { flexDirection: 'row', alignItems: 'baseline', gap: spacing[2] },
    commentName: { fontWeight: '600' },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2] },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 120,
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[2],
      fontSize: textStyles.subheadline.fontSize,
    },
    send: { paddingBottom: spacing[2] },
    signInPrompt: { paddingVertical: spacing[2], textAlign: 'center' },
    signInButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  });
