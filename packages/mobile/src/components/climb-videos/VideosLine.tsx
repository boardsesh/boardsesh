import { useEffect, useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { announceQueued } from '../../lib/announce-queued';
import { hapticSelection } from '../../lib/haptics';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import type { BetaVideos } from './use-beta-videos';
import { useVideoWords } from './use-video-words';

/** From here on the words need more than one line, and a cut sentence says less than cards that move. */
const WRAP_FROM_SCALE = 1.5;
/** As tall as the button, so the cards stay where they are when there is one. */
const LINE_HEIGHT = 20;

/** Says where their own video is when that changes, and only on the screen in front. */
function useVideoNews({ items, inTheLine }: Pick<BetaVideos, 'items' | 'inTheLine'>, spoken: string | null) {
  const { t } = useTranslation('video');
  const isFocused = useIsFocused();
  const last = useRef({ id: inTheLine?.id, spoken });
  useEffect(() => {
    const before = last.current;
    last.current = { id: inTheLine?.id, spoken };
    if (!isFocused || spoken === before.spoken) {
      return;
    }
    const wentLive = items.some(
      (item) => item.kind === 'video' && item.video.id === before.id && item.video.stage.kind === 'live',
    );
    const news = spoken ?? (wentLive ? t('sent.live') : null);
    if (news) {
      announceQueued(news);
    }
  }, [items, inTheLine, spoken, isFocused, t]);
}

type VideosLineProps = Pick<BetaVideos, 'items' | 'inTheLine' | 'isKnown' | 'isError' | 'refetch'> & {
  onOpen: (video: ShownVideo) => void;
};

/**
 * One line above a climb's cards: how many videos there are, or how the climber's own is doing. The words
 * replace the count, so the cards under it never move.
 */
export function VideosLine({ items, inTheLine, isKnown, isError, refetch, onOpen }: VideosLineProps) {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const { systemColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const wraps = fontScale >= WRAP_FROM_SCALE;
  const wordsFor = useVideoWords();
  const words = inTheLine && wordsFor(inTheLine);
  useVideoNews({ items, inTheLine }, words?.spoken ?? null);

  const resolveAction = (): { label: string; onPress: () => void } | null => {
    if (!inTheLine || !words) {
      return isError ? { label: t('mobile.betaVideos.retry'), onPress: refetch } : null;
    }
    const { id } = inTheLine;
    switch (words.action) {
      case 'try-again':
        return { label: video('sent.tryAgain'), onPress: () => videoPostActions.tryAgain(id) };
      case 'post-now':
        return { label: video('sent.postNow'), onPress: () => videoPostActions.allowMobileData(id) };
      case 'see-why':
        return { label: video('card.seeWhy'), onPress: () => onOpen(inTheLine) };
      case null:
        return null;
    }
  };
  const action = resolveAction();
  // Blank rather than a number that is about to change. The line keeps its height.
  const count = isKnown ? t('mobile.betaVideos.videoCount', { count: items.length }) : ' ';
  const failed = isError ? t('mobile.betaVideos.errorTitle') : null;
  const hasHosted = items.some(({ kind }) => kind === 'video');
  return (
    <View style={[styles.row, wraps && styles.wraps, hasHosted && { minHeight: LINE_HEIGHT * fontScale }]}>
      <View style={styles.words}>
        <Text
          variant="footnote"
          numeric
          color={systemColors.secondaryLabel}
          numberOfLines={wraps ? undefined : 1}
          accessibilityLabel={words?.spoken}
        >
          {words?.line ?? failed ?? count}
        </Text>
      </View>
      {action ? (
        <TextAction
          label={action.label}
          onPress={() => {
            hapticSelection();
            action.onPress();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', columnGap: spacing[2], marginBottom: spacing[2] },
  wraps: { flexWrap: 'wrap' },
  words: { flexShrink: 1 },
});
