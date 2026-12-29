import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { SIDES } from '@boardsesh/video-compare';
import type { Comparison } from '../../lib/video-compare/comparison';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { STAGE_GAP } from './stage-layout';
import type { TryStills } from './try-stills';

type TriesHeroProps = { stills: TryStills; videos: Comparison['videos'] };

const percent = (share: number) => `${share * 100}%` as const;

/** Both tries next to each other, standing still. Also for a ghost: one over the other says little without moving. */
export const TriesHero = memo(function TriesHero({ stills, videos }: TriesHeroProps) {
  return (
    <PostHogMaskView
      style={styles.tries}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="tries-hero"
    >
      {SIDES.map((side) => {
        const { crop, flipped } = videos[side];
        const still = stills[side];
        return (
          <View key={side} style={[styles.half, flipped ? styles.flipped : null]}>
            {still ? (
              <Image
                source={still}
                // It is the climber's own.
                cachePolicy="none"
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                // A crop counts from the left of the video as it is watched.
                contentPosition={{ left: percent(flipped ? 1 - crop.x : crop.x), top: percent(crop.y) }}
              />
            ) : (
              <Icon name="video" size={22} color={storyColors.secondaryLabel} />
            )}
          </View>
        );
      })}
    </PostHogMaskView>
  );
});

const styles = StyleSheet.create({
  tries: { ...StyleSheet.absoluteFill, flexDirection: 'row', gap: STAGE_GAP },
  half: { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  flipped: { transform: [{ scaleX: -1 }] },
});
