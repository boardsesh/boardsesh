import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import type { TransportSound } from '../video-compare/CompareTransport';
import { formatClock } from '../video-compare/format-clock';
import { FRAME_SECONDS } from '../video-compare/frames';
import { TransportButton } from '../video-compare/TransportButton';
import { SpeedBar } from './SpeedBar';

type PageBarProps = {
  isPaused: boolean;
  rate: number;
  looping: boolean;
  elapsed: number;
  total: number;
  disabled: boolean;
  /** Null for a video with nothing to hear. */
  sound: TransportSound | null;
  onToggle: () => void;
  onNudge: (seconds: number) => void;
  onLoop: () => void;
  onRate: (rate: number) => void;
};

/**
 * Under the video. Speed never moves. Next to it are the sound and the time while it plays at 1×, and what
 * a climber needs to take a move apart as soon as it is paused or slow.
 */
export function PageBar({
  isPaused,
  rate,
  looping,
  elapsed,
  total,
  disabled,
  sound,
  onToggle,
  onNudge,
  onLoop,
  onRate,
}: PageBarProps) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.bar}>
      <View style={styles.leading}>
        {isPaused || rate < 1 ? (
          <>
            <TransportButton
              icon={isPaused ? 'play.fill' : 'pause.fill'}
              size={24}
              label={isPaused ? t('compare.play') : t('compare.pause')}
              disabled={disabled}
              onPress={onToggle}
            />
            <TransportButton
              icon="frame.back"
              label={t('compare.frameBack')}
              disabled={disabled}
              onPress={() => onNudge(-FRAME_SECONDS)}
            />
            <TransportButton
              icon="frame.forward"
              label={t('compare.frameForward')}
              disabled={disabled}
              onPress={() => onNudge(FRAME_SECONDS)}
            />
            <TransportButton
              icon="repeat"
              label={t('compare.loop')}
              selected={looping}
              disabled={disabled}
              onPress={() => {
                hapticSelection();
                onLoop();
              }}
            />
          </>
        ) : (
          <>
            {sound ? (
              <TransportButton
                icon={sound.isOn ? 'sound.on' : 'sound.off'}
                label={sound.isOn ? t('player.soundOff') : t('player.soundOn')}
                disabled={disabled}
                onPress={() => {
                  hapticSelection();
                  sound.onToggle();
                }}
              />
            ) : null}
            {/* The line above says the same to a screen reader. */}
            <View style={styles.time} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <CompareText variant="footnote" numeric color={storyColors.secondaryLabel} numberOfLines={1}>
                {`${formatClock(elapsed)} / ${formatClock(total)}`}
              </CompareText>
            </View>
          </>
        )}
      </View>
      <SpeedBar rate={rate} disabled={disabled} onRate={onRate} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing[1],
    paddingRight: spacing[3],
  },
  // Room for the four buttons at all times. The speeds shrink to fit beside it, and have to do so equally
  // in both states, or they would move under the thumb that just picked one.
  leading: { minWidth: 4 * 44, flexDirection: 'row', alignItems: 'center' },
  time: { paddingHorizontal: spacing[2] },
});
