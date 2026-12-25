import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { Attempt } from '../../lib/attempts/types';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { PostVideo, VideoPicture } from '../video-post/PostVideo';
import { usePostPreview } from '../video-post/use-post-preview';

export type Viewing = { attempt: Attempt; uri: string };

export function WatchAttempt({ attempt, uri, onClose }: Viewing & { onClose: () => void }) {
  const { t } = useTranslation('video');
  const read = useCallback(
    () => ({
      version: 1 as const,
      trim: { startMs: attempt.startMs, endMs: attempt.endMs },
      coverAtMs: attempt.coverMs,
      muted: true,
      layers: [],
    }),
    [attempt],
  );
  const preview = usePostPreview(uri, attempt.durationMs, read, true);
  const { player, isReady, isPlaying, hasFailed, toggle } = preview;
  return (
    <AlwaysDark>
      <View style={styles.stage}>
        <SheetTopBar title={attempt.climbName} leading={{ kind: 'back', onPress: onClose }} />
        <PostVideo aspect={attempt.width / attempt.height} canPlay={isReady} onToggle={toggle}>
          <VideoPicture player={player} isReady={isReady} hasFailed={hasFailed} />
        </PostVideo>
        <Button title={isPlaying ? t('compare.pause') : t('compare.play')} onPress={toggle} disabled={!isReady} />
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, gap: spacing[3], padding: spacing[3], backgroundColor: storyColors.ground },
});
