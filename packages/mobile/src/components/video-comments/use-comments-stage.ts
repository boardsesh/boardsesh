import { useEffect, useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Playback } from '../video-compare/use-deck';
import type { PageLayout } from '../video-player/page-layout';
import { commentsLayout, moveVideo, type CommentsLayout } from './comments-layout';

/** What the comments get from the page they are on. */
export type CommentsStage = { layout: CommentsLayout; shown: SharedValue<number>; playback: Playback };

/** The comments that are open on a page. */
export type OpenComments = (stage: CommentsStage) => ReactNode;

/** Puts the comments on a page, and moves its video out of their way. */
export function useCommentsStage(comments: OpenComments | null, page: PageLayout, playback: Playback) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = useMemo(() => commentsLayout({ width, height }, insets, page), [width, height, insets, page]);
  const shown = useSharedValue(0);
  const isOpen = comments !== null;
  useEffect(() => {
    // They can also go without closing, when the video does.
    if (!isOpen) {
      shown.value = 0;
    }
  }, [isOpen, shown]);
  const frameStyle = useAnimatedStyle(() => {
    const { x, y, scale, opacity } = moveVideo(shown.value, layout);
    return { opacity, transform: [{ translateX: x }, { translateY: y }, { scale }] };
  }, [layout]);
  return { frameStyle, panel: comments?.({ layout, shown, playback }) ?? null };
}
