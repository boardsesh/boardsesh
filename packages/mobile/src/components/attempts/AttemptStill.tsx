import type { VideoLayout } from '@boardsesh/video-edit';
import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { memo } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { Archive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { Icon } from '../Icon';
import { useAttemptPicture, type Pictured } from './use-attempt-picture';

type Props = {
  archive: Archive;
  attempt: Pictured;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Something else is drawn over it, so an empty one stays empty. */
  isPlain?: boolean;
  /** The part that is posted of a video in another shape. Without one it is the middle. */
  focus?: Pick<VideoLayout, 'focusX' | 'focusY'>;
  /** In pixels, for one that is larger than in a list. A linked video has its picture in one size. */
  longestSide?: number;
};

export const AttemptStill = memo(function AttemptStill({
  archive,
  attempt,
  compact,
  style,
  isPlain,
  focus,
  longestSide,
}: Props) {
  const { systemColors } = useTheme();
  const { key, source: picture } = useAttemptPicture(archive, attempt, true, longestSide);
  const placeholder = isPlain ? null : <Icon name="video" size={22} color={systemColors.secondaryLabel} />;
  return (
    <PostHogMaskView style={[styles.frame, compact && styles.compact, { backgroundColor: systemColors.fill }, style]}>
      {picture ? (
        <Image
          source={picture}
          recyclingKey={key}
          cachePolicy="none"
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition={focus && { left: `${focus.focusX * 100}%`, top: `${focus.focusY * 100}%` }}
        />
      ) : (
        placeholder
      )}
    </PostHogMaskView>
  );
});

const styles = StyleSheet.create({
  frame: {
    width: 72,
    height: 88,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  compact: { width: 44, height: 44 },
});
