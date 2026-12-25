import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import { PostHogMaskView } from 'posthog-react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ChromeIconButton } from '../ChromeIconButton';
import { CommentRow, type CommentRowProps } from '../comments/CommentRow';
import { PressableSurface } from '../PressableSurface';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { CommentComposer, type CommentComposerProps } from './CommentComposer';
import type { CommentsLayout } from './comments-layout';
import { RepliesRow } from './RepliesRow';
import type { ThreadRow } from './thread-rows';
import type { ThreadStatus } from './use-comment-thread';
import type { usePanelHeight } from './use-panel-height';

/** Frames that a list gets to be ready to scroll. */
const TRIES = 10;

export type CommentsPanelViewProps = {
  layout: CommentsLayout;
  shown: SharedValue<number>;
  height: ReturnType<typeof usePanelHeight>;
  /** How much of the page the keyboard covers. */
  keyboard: number;
  titleRef?: Ref<ViewInstance>;
  rows: readonly ThreadRow[];
  /** The comment they came for, which is in `rows` by then. */
  goTo?: string | null;
  /** A finger moved the list. */
  onScrolled?: () => void;
  status: ThreadStatus;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onTryAgain: () => void;
  onToggleReplies: (of: string, hasFailed: boolean) => void;
  /** What every comment needs, the same for all of them. */
  row: Omit<CommentRowProps, 'comment' | 'isReply'>;
  composer: CommentComposerProps;
};

const keyOf = ({ key }: ThreadRow) => key;
const kindOf = ({ kind }: ThreadRow) => kind;
const HEIGHT_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }];

/**
 * The comments on a video, over the page it is on. A panel and not the app's own sheet, because the video has
 * to stay bright and has to know how high this is while a finger moves it.
 */
export function CommentsPanelView({
  layout,
  shown,
  height,
  keyboard,
  titleRef,
  rows,
  goTo = null,
  onScrolled,
  status,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onTryAgain,
  onToggleReplies,
  row,
  composer,
}: CommentsPanelViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { systemColors } = theme;
  const { isBeside, left, width, most } = layout;
  const { settled, isTall, setTall, close, gesture } = height;

  // It is always as high as it gets, and stands partly below the screen. So nothing in it is laid out again while
  // it moves, and only what is written at stays on the screen.
  const panelStyle = useAnimatedStyle(() => {
    const away = most - shown.value;
    return { transform: isBeside ? [{ translateX: (away / most) * width }] : [{ translateY: away }] };
  }, [isBeside, most, width]);
  const composerStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: isBeside ? 0 : shown.value - most }] }),
    [isBeside, most],
  );
  const [composerHeight, setComposerHeight] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    setComposerHeight(nativeEvent.layout.height);
  }, []);

  const list = useRef<FlashListRef<ThreadRow>>(null);
  const latestRows = useRef(rows);
  latestRows.current = rows;
  useEffect(() => {
    if (goTo === null) {
      return;
    }
    let frame = 0;
    const goThere = (triesLeft: number) => {
      frame = requestAnimationFrame(() => {
        const index = latestRows.current.findIndex(({ key }) => key === goTo);
        if (index > 0) {
          // Not at the very top, so that what it answers shows too. The lower half can be below the screen.
          list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.2 }).catch(() => {
            // It refuses until it has measured itself.
            if (triesLeft > 0) {
              goThere(triesLeft - 1);
            }
          });
        }
      });
    };
    goThere(TRIES);
    return () => cancelAnimationFrame(frame);
  }, [goTo]);
  const mark = useMemo(() => ({ backgroundColor: systemColors.tertiaryFill }), [systemColors.tertiaryFill]);
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ThreadRow>) =>
      item.kind === 'comment' ? (
        <View style={item.key === goTo ? mark : null}>
          <CommentRow {...row} comment={item.comment} isReply={item.isReply} />
        </View>
      ) : (
        <RepliesRow of={item.of} count={item.count} state={item.state} onToggle={onToggleReplies} />
      ),
    [row, goTo, mark, onToggleReplies],
  );
  const says = (words: string, action: ReactNode = null) => (
    <View style={styles.says}>
      <Text variant="subheadline" tone="secondary" style={styles.centered}>
        {words}
      </Text>
      {action}
    </View>
  );
  const empty = () => {
    switch (status) {
      case 'loading':
        return (
          <View style={styles.says}>
            <ActivityIndicator accessibilityLabel={t('compare.loadingOne')} />
          </View>
        );
      case 'offline':
        return says(common('mobile.connectivity.needsConnection'));
      case 'failed':
        return says(common('comment.loadFailed'), <TextAction label={t('sent.tryAgain')} onPress={onTryAgain} />);
      default:
        return says(common('comment.empty'));
    }
  };
  const more = () => {
    if (!hasMore || rows.length === 0) {
      return null;
    }
    return (
      <View style={styles.more}>
        {isLoadingMore ? <ActivityIndicator /> : <TextAction label={common('comment.showMore')} onPress={onLoadMore} />}
      </View>
    );
  };

  const changeHeight = ({ nativeEvent: { actionName } }: AccessibilityActionEvent) =>
    setTall(actionName === 'activate' ? !isTall : actionName === 'increment');
  const below = most - settled + composerHeight;
  return (
    <Animated.View
      style={[
        styles.panel,
        isBeside ? { paddingTop: insets.top } : (theme.sheet.corners ?? styles.corners),
        { left, width, height: most, backgroundColor: systemColors.secondaryBackground },
        panelStyle,
      ]}
      onAccessibilityEscape={close}
      testID="comments-panel"
    >
      <GestureDetector gesture={gesture}>
        <View>
          {isBeside ? null : (
            <PressableSurface
              onPress={() => setTall(!isTall)}
              feedback="none"
              accessibilityRole="adjustable"
              accessibilityLabel={t('comments.height')}
              accessibilityValue={{ text: isTall ? t('comments.most') : t('comments.half') }}
              accessibilityActions={HEIGHT_ACTIONS}
              onAccessibilityAction={changeHeight}
              style={styles.handleHit}
              testID="comments-handle"
            >
              <View style={theme.sheet.handleStyle} />
            </PressableSurface>
          )}
          <View style={styles.bar}>
            <ChromeIconButton icon="close" onPress={close} accessibilityLabel={common('actions.close')} />
            <View ref={titleRef} style={styles.title} accessible accessibilityRole="header">
              <Text variant="headline" numberOfLines={1} maxFontSizeMultiplier={1.6}>
                {t('comments.title')}
              </Text>
            </View>
            <View style={styles.side} />
          </View>
        </View>
      </GestureDetector>
      {/* Nobody reads what people wrote in a recording of the app. The field has its own mask. */}
      <PostHogMaskView style={styles.list}>
        <FlashList
          ref={list}
          data={rows}
          renderItem={renderItem}
          keyExtractor={keyOf}
          getItemType={kindOf}
          ListEmptyComponent={empty()}
          ListFooterComponent={more()}
          contentContainerStyle={{ paddingBottom: below }}
          scrollIndicatorInsets={{ bottom: below }}
          onScrollBeginDrag={onScrolled}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        />
      </PostHogMaskView>
      <Animated.View
        onLayout={measure}
        style={[
          styles.foot,
          {
            paddingBottom: Math.max(insets.bottom, keyboard) + spacing[2],
            backgroundColor: systemColors.secondaryBackground,
            borderTopColor: systemColors.separator,
          },
          composerStyle,
        ]}
      >
        <CommentComposer {...composer} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', bottom: 0, zIndex: 2, overflow: 'hidden' },
  corners: { borderTopLeftRadius: borderRadius.xl, borderTopRightRadius: borderRadius.xl },
  /** 44 high, half of it behind the title, which lets a finger through. */
  handleHit: {
    alignSelf: 'center',
    width: 88,
    height: 44,
    marginBottom: -spacing[6],
    alignItems: 'center',
    paddingTop: spacing[2],
  },
  bar: {
    minHeight: SHEET_TOP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    pointerEvents: 'box-none',
  },
  title: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  side: { width: 44, pointerEvents: 'none' },
  list: { flex: 1 },
  says: { alignItems: 'center', gap: spacing[4], paddingHorizontal: spacing[4], paddingVertical: spacing[8] },
  centered: { textAlign: 'center' },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  foot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
